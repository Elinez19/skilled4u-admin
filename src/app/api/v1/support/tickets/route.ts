import crypto from "node:crypto";
import { NextRequest, NextResponse, connection } from "next/server";
import { desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { supportTickets, type SupportTicketRow } from "@/db/schema";
import { protectMutationApi } from "@/lib/arcjet";
import { recordAdminAudit } from "@/lib/audit";
import { normalizeUserRole, requireAdmin, requireAuth } from "@/lib/auth-guard";
import type {
  RequesterRole,
  SupportTicket,
  TicketPriority,
  TicketStatus,
} from "@/components/admin/support/types";

const createTicketSchema = z.object({
  requesterName: z.string().trim().min(2, "Requester name is required").max(120),
  requesterRole: z.enum(["Client", "Artisan Pro"]).optional().default("Client"),
  subject: z.string().trim().min(3, "Subject is required").max(600),
  city: z.string().trim().min(2, "City is required").max(100).optional().default("Abuja"),
  priority: z.enum(["High", "Normal"]).optional().default("Normal"),
  status: z.enum(["pending", "in_progress", "completed"]).optional().default("pending"),
});

const patchTicketSchema = z.object({
  id: z.string().trim().min(1).optional(),
  ids: z.array(z.string().trim().min(1)).optional(),
  requesterName: z.string().trim().min(2).max(120).optional(),
  requesterRole: z.enum(["Client", "Artisan Pro"]).optional(),
  subject: z.string().trim().min(3).max(600).optional(),
  city: z.string().trim().min(2).max(100).optional(),
  priority: z.enum(["High", "Normal"]).optional(),
  status: z.enum(["pending", "in_progress", "completed"]).optional(),
});

function formatTicketDate(date: Date | string | null | undefined): string {
  if (!date) return "Just now";
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return "Just now";
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "2-digit",
    year: "numeric",
  });
}

export function serializeTicketRow(row: SupportTicketRow): SupportTicket {
  const requesterRole: RequesterRole =
    row.requesterRole === "Artisan Pro" ? "Artisan Pro" : "Client";
  const priority: TicketPriority = row.priority === "High" ? "High" : "Normal";
  const status: TicketStatus =
    row.status === "in_progress" || row.status === "completed"
      ? row.status
      : "pending";

  return {
    id: row.id,
    ticketCode: row.ticketCode,
    requesterName: row.requesterName,
    requesterRole,
    subject: row.subject,
    city: row.city,
    priority,
    status,
    updatedAt: formatTicketDate(row.updatedAt),
  };
}

export async function GET(req: NextRequest) {
  try {
    await connection();
  } catch {
    // Direct invocation outside Next.js request store
  }

  try {
    const authGuard = await requireAuth(req);
    if (!authGuard.ok) return authGuard.response;

    const isAdmin = normalizeUserRole(authGuard.auth.user.role) === "admin";
    const rows = isAdmin
      ? await db
          .select()
          .from(supportTickets)
          .orderBy(desc(supportTickets.updatedAt), desc(supportTickets.createdAt))
      : await db
          .select()
          .from(supportTickets)
          .where(eq(supportTickets.requesterUserId, authGuard.auth.user.id))
          .orderBy(desc(supportTickets.updatedAt), desc(supportTickets.createdAt));

    return NextResponse.json({ data: rows.map(serializeTicketRow) });
  } catch (error) {
    console.error("GET /api/v1/support/tickets error:", error);
    return NextResponse.json(
      { error: "Failed to fetch support tickets" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const authGuard = await requireAuth(req);
    if (!authGuard.ok) return authGuard.response;

    const rawBody = await req.json().catch(() => ({}));
    const parsed = createTicketSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid support ticket payload" },
        { status: 400 }
      );
    }

    const caller = authGuard.auth.user;
    const isAdmin = normalizeUserRole(caller.role) === "admin";
    const data = parsed.data;
    const id = `tkt_${crypto.randomUUID().slice(0, 12)}`;
    const ticketCode = `SUP-${crypto.randomInt(1000, 9999)}`;
    const now = new Date();

    const [created] = await db
      .insert(supportTickets)
      .values({
        id,
        ticketCode,
        requesterUserId: isAdmin ? null : caller.id,
        requesterName: isAdmin ? data.requesterName : caller.name || data.requesterName,
        requesterRole: isAdmin
          ? data.requesterRole
          : normalizeUserRole(caller.role) === "artisan"
            ? "Artisan Pro"
            : "Client",
        subject: data.subject,
        city: data.city,
        priority: data.priority,
        status: isAdmin ? data.status : "pending",
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    if (isAdmin) {
      await recordAdminAudit({
        actorId: caller.id,
        actorEmail: caller.email,
        action: "manage_support_ticket",
        details: { operation: "create", id: created.id, ticketCode: created.ticketCode },
      });
    }

    return NextResponse.json(
      { data: serializeTicketRow(created) },
      { status: 201 }
    );
  } catch (error) {
    console.error("POST /api/v1/support/tickets error:", error);
    return NextResponse.json(
      { error: "Failed to create support ticket" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const adminGuard = await requireAdmin(req);
    if (!adminGuard.ok) return adminGuard.response;

    const rawBody = await req.json().catch(() => ({}));
    const parsed = patchTicketSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid ticket update" },
        { status: 400 }
      );
    }

    const { id, ids, requesterName, requesterRole, subject, city, priority, status } =
      parsed.data;

    if (ids && ids.length > 0) {
      if (!status) {
        return NextResponse.json(
          { error: "status is required for batch updates" },
          { status: 400 }
        );
      }
      const updated = await db
        .update(supportTickets)
        .set({ status, updatedAt: new Date() })
        .where(inArray(supportTickets.id, ids))
        .returning();

      await recordAdminAudit({
        actorId: adminGuard.auth.user.id,
        actorEmail: adminGuard.auth.user.email,
        action: "manage_support_ticket",
        details: { operation: "batch_status", ids, status },
      });

      return NextResponse.json({ data: updated.map(serializeTicketRow) });
    }

    if (!id) {
      return NextResponse.json(
        { error: "Ticket id is required" },
        { status: 400 }
      );
    }

    const updateValues: Partial<typeof supportTickets.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (requesterName !== undefined) updateValues.requesterName = requesterName;
    if (requesterRole !== undefined) updateValues.requesterRole = requesterRole;
    if (subject !== undefined) updateValues.subject = subject;
    if (city !== undefined) updateValues.city = city;
    if (priority !== undefined) updateValues.priority = priority;
    if (status !== undefined) updateValues.status = status;

    const [updated] = await db
      .update(supportTickets)
      .set(updateValues)
      .where(eq(supportTickets.id, id))
      .returning();

    if (!updated) {
      return NextResponse.json(
        { error: "Support ticket not found" },
        { status: 404 }
      );
    }

    await recordAdminAudit({
      actorId: adminGuard.auth.user.id,
      actorEmail: adminGuard.auth.user.email,
      action: "manage_support_ticket",
      details: { operation: "update", id: updated.id, status: updated.status },
    });

    return NextResponse.json({ data: serializeTicketRow(updated) });
  } catch (error) {
    console.error("PATCH /api/v1/support/tickets error:", error);
    return NextResponse.json(
      { error: "Failed to update support ticket" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const adminGuard = await requireAdmin(req);
    if (!adminGuard.ok) return adminGuard.response;

    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    const idsParam = searchParams.get("ids");
    const targetIds = idsParam
      ? idsParam
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : id
        ? [id]
        : [];

    if (targetIds.length === 0) {
      return NextResponse.json(
        { error: "Ticket id or ids is required" },
        { status: 400 }
      );
    }

    await db.delete(supportTickets).where(inArray(supportTickets.id, targetIds));

    await recordAdminAudit({
      actorId: adminGuard.auth.user.id,
      actorEmail: adminGuard.auth.user.email,
      action: "manage_support_ticket",
      details: { operation: "delete", deletedIds: targetIds },
    });

    return NextResponse.json({ success: true, deletedIds: targetIds });
  } catch (error) {
    console.error("DELETE /api/v1/support/tickets error:", error);
    return NextResponse.json(
      { error: "Failed to delete support ticket" },
      { status: 500 }
    );
  }
}
