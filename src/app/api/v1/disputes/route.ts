import crypto from "node:crypto";
import { NextRequest, NextResponse, connection } from "next/server";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db, extractPgErrorCode, withTransaction } from "@/db";
import {
  artisans,
  bookings,
  disputes,
  payments,
  type DisputeRow,
} from "@/db/schema";
import { protectMutationApi } from "@/lib/arcjet";
import { recordAdminAudit } from "@/lib/audit";
import { normalizeUserRole, requireAdmin, requireAuth } from "@/lib/auth-guard";
import { executePaymentRefund } from "@/lib/payment-settlement";
import type { DisputeItem, DisputeStatus } from "@/components/admin/disputes/types";

const createDisputeSchema = z.object({
  bookingId: z.string().trim().min(1).optional(),
  bookingCode: z.string().trim().min(2, "Booking code is required").max(80).optional(),
  clientName: z.string().trim().min(2).max(120).optional(),
  artisanName: z.string().trim().min(2).max(120).optional(),
  serviceTitle: z.string().trim().min(2).max(200).optional(),
  escrowAmount: z.coerce.number().int().min(0).max(50_000_000).optional(),
  reason: z.string().trim().min(3, "Dispute reason is required").max(1000),
  status: z.enum(["disputed", "held", "resolved"]).optional().default("disputed"),
});

const patchDisputeSchema = z.object({
  id: z.string().trim().min(1).optional(),
  ids: z.array(z.string().trim().min(1)).optional(),
  bookingCode: z.string().trim().min(2).max(80).optional(),
  clientName: z.string().trim().min(2).max(120).optional(),
  artisanName: z.string().trim().min(2).max(120).optional(),
  serviceTitle: z.string().trim().min(2).max(200).optional(),
  escrowAmount: z.coerce.number().int().min(0).max(50_000_000).optional(),
  reason: z.string().trim().min(3).max(1000).optional(),
  status: z.enum(["disputed", "held", "resolved"]).optional(),
  resolutionOutcome: z
    .enum(["refund_client", "release_artisan"])
    .optional(),
});

function formatDisputeDate(date: Date | string | null | undefined): string {
  if (!date) return "Just now";
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return "Just now";
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "2-digit",
    year: "numeric",
  });
}

export function serializeDisputeRow(row: DisputeRow): DisputeItem {
  const status: DisputeStatus =
    row.status === "held" || row.status === "resolved" ? row.status : "disputed";
  return {
    id: row.id,
    caseCode: row.caseCode,
    bookingCode: row.bookingCode,
    clientName: row.clientName,
    artisanName: row.artisanName,
    serviceTitle: row.serviceTitle,
    escrowAmount: row.escrowAmount,
    reason: row.reason,
    status,
    createdAt: formatDisputeDate(row.createdAt),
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

    const caller = authGuard.auth.user;
    const role = normalizeUserRole(caller.role);

    if (role === "admin") {
      const rows = await db
        .select()
        .from(disputes)
        .orderBy(desc(disputes.createdAt));
      return NextResponse.json({ data: rows.map(serializeDisputeRow) });
    }

    // Scope disputes to bookings owned by the authenticated customer or assigned artisan
    let userBookingIds: string[] = [];
    if (role === "artisan") {
      const [artisanProfile] = await db
        .select({ id: artisans.id })
        .from(artisans)
        .where(or(eq(artisans.userId, caller.id), eq(artisans.email, caller.email)))
        .limit(1);

      if (artisanProfile) {
        const artisanBookings = await db
          .select({ id: bookings.id })
          .from(bookings)
          .where(eq(bookings.artisanId, artisanProfile.id));
        userBookingIds = artisanBookings.map((b) => b.id);
      }
    } else {
      const clientBookings = await db
        .select({ id: bookings.id })
        .from(bookings)
        .where(
          or(eq(bookings.clientId, caller.id), eq(bookings.clientEmail, caller.email))
        );
      userBookingIds = clientBookings.map((b) => b.id);
    }

    if (userBookingIds.length === 0) {
      return NextResponse.json({ data: [] });
    }

    const rows = await db
      .select()
      .from(disputes)
      .where(inArray(disputes.bookingId, userBookingIds))
      .orderBy(desc(disputes.createdAt));

    return NextResponse.json({ data: rows.map(serializeDisputeRow) });
  } catch (error) {
    console.error("GET /api/v1/disputes error:", error);
    return NextResponse.json(
      { error: "Failed to fetch disputes" },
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

    const caller = authGuard.auth.user;
    const role = normalizeUserRole(caller.role);
    const isAdmin = role === "admin";

    const rawBody = await req.json().catch(() => ({}));
    const parsed = createDisputeSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid dispute payload" },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const [matchedBooking] = data.bookingId
      ? await db
          .select()
          .from(bookings)
          .where(eq(bookings.id, data.bookingId))
          .limit(1)
      : data.bookingCode
        ? await db
            .select()
            .from(bookings)
            .where(eq(bookings.bookingCode, data.bookingCode))
            .limit(1)
        : [];

    if (!isAdmin) {
      if (!matchedBooking) {
        return NextResponse.json(
          { error: "Referenced booking not found.", code: "NOT_FOUND" },
          { status: 404 }
        );
      }

      const isClientOwner =
        matchedBooking.clientId === caller.id ||
        matchedBooking.clientEmail.toLowerCase() === caller.email.toLowerCase();

      let isAssignedArtisan = false;
      if (role === "artisan") {
        const [artisanProfile] = await db
          .select({ id: artisans.id })
          .from(artisans)
          .where(or(eq(artisans.userId, caller.id), eq(artisans.email, caller.email)))
          .limit(1);
        isAssignedArtisan = Boolean(
          artisanProfile && matchedBooking.artisanId === artisanProfile.id
        );
      }

      if (!isClientOwner && !isAssignedArtisan) {
        return NextResponse.json(
          {
            error: "Forbidden: You can only open a dispute for your own booking.",
            code: "FORBIDDEN",
          },
          { status: 403 }
        );
      }

      if (
        ["pending", "cancelled", "expired"].includes(matchedBooking.status)
      ) {
        return NextResponse.json(
          {
            error: `Cannot open a dispute on a "${matchedBooking.status}" booking.`,
            code: "INVALID_DISPUTE_BOOKING_STATUS",
          },
          { status: 409 }
        );
      }

      if (
        matchedBooking.paymentStatus === "released" ||
        matchedBooking.paymentStatus === "refunded"
      ) {
        return NextResponse.json(
          {
            error: `Cannot open a booking dispute after funds have already been ${matchedBooking.paymentStatus}. Please contact Skilled4U Support.`,
            code: "ESCROW_ALREADY_FINALIZED",
          },
          { status: 409 }
        );
      }
    }

    if (matchedBooking) {
      const [existingOpen] = await db
        .select({ id: disputes.id })
        .from(disputes)
        .where(
          and(
            eq(disputes.bookingId, matchedBooking.id),
            inArray(disputes.status, ["disputed", "held"])
          )
        )
        .limit(1);

      if (existingOpen) {
        return NextResponse.json(
          {
            error: "An active dispute is already open for this booking.",
            code: "DISPUTE_ALREADY_OPEN",
            existingDisputeId: existingOpen.id,
          },
          { status: 409 }
        );
      }
    }

    const resolvedBookingCode =
      matchedBooking?.bookingCode || data.bookingCode || "";
    const resolvedClientName =
      matchedBooking?.clientName || data.clientName || "";
    const resolvedArtisanName =
      matchedBooking?.artisanName || data.artisanName || "";
    const resolvedServiceTitle =
      matchedBooking?.serviceTitle || data.serviceTitle || "";
    const resolvedEscrowAmount =
      matchedBooking?.agreedAmount ?? data.escrowAmount ?? 0;

    if (
      !resolvedBookingCode ||
      !resolvedClientName ||
      !resolvedArtisanName ||
      !resolvedServiceTitle
    ) {
      return NextResponse.json(
        {
          error:
            "bookingId or bookingCode (along with clientName, artisanName, serviceTitle for admin manual entry) is required.",
        },
        { status: 400 }
      );
    }

    const id = `dsp_${crypto.randomUUID().slice(0, 12)}`;
    const caseCode = `DSP-${crypto.randomInt(1000, 9999)}`;
    const now = new Date();

    let created;
    try {
      created = await withTransaction(async (tx) => {
        const [inserted] = await tx
          .insert(disputes)
          .values({
            id,
            caseCode,
            bookingId: matchedBooking?.id ?? null,
            bookingCode: resolvedBookingCode,
            clientName: resolvedClientName,
            artisanName: resolvedArtisanName,
            serviceTitle: resolvedServiceTitle,
            escrowAmount: resolvedEscrowAmount,
            reason: data.reason,
            status: isAdmin ? data.status : "disputed",
            createdAt: now,
            updatedAt: now,
          })
          .returning();

        if (matchedBooking && matchedBooking.status !== "disputed") {
          await tx
            .update(bookings)
            .set({
              status: "disputed",
              updatedAt: now,
              version: sql`${bookings.version} + 1`,
            })
            .where(eq(bookings.id, matchedBooking.id));
        }
        return inserted;
      });
    } catch (insertErr) {
      if (extractPgErrorCode(insertErr) === "23505") {
        return NextResponse.json(
          {
            error: "An active dispute is already open for this booking.",
            code: "DISPUTE_ALREADY_OPEN",
          },
          { status: 409 }
        );
      }
      throw insertErr;
    }

    if (isAdmin) {
      await recordAdminAudit({
        actorId: caller.id,
        actorEmail: caller.email,
        action: "manage_dispute",
        details: {
          operation: "create",
          id: created.id,
          caseCode: created.caseCode,
          bookingCode: created.bookingCode,
        },
      });
    }

    return NextResponse.json(
      { data: serializeDisputeRow(created) },
      { status: 201 }
    );
  } catch (error) {
    console.error("POST /api/v1/disputes error:", error);
    return NextResponse.json(
      { error: "Failed to open dispute case" },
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
    const parsed = patchDisputeSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid dispute update" },
        { status: 400 }
      );
    }

    const {
      id,
      ids,
      bookingCode,
      clientName,
      artisanName,
      serviceTitle,
      escrowAmount,
      reason,
      status,
      resolutionOutcome,
    } = parsed.data;

    if (ids && ids.length > 0) {
      if (!status) {
        return NextResponse.json(
          { error: "status is required for batch updates" },
          { status: 400 }
        );
      }
      const updated = await db
        .update(disputes)
        .set({ status, updatedAt: new Date() })
        .where(inArray(disputes.id, ids))
        .returning();

      await recordAdminAudit({
        actorId: adminGuard.auth.user.id,
        actorEmail: adminGuard.auth.user.email,
        action: "manage_dispute",
        details: { operation: "batch_status", ids, status },
      });

      return NextResponse.json({ data: updated.map(serializeDisputeRow) });
    }

    if (!id) {
      return NextResponse.json(
        { error: "Dispute id is required" },
        { status: 400 }
      );
    }

    const updateValues: Partial<typeof disputes.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (bookingCode !== undefined) {
      updateValues.bookingCode = bookingCode;
      const [matchedBooking] = await db
        .select({ id: bookings.id })
        .from(bookings)
        .where(eq(bookings.bookingCode, bookingCode))
        .limit(1);
      updateValues.bookingId = matchedBooking?.id ?? null;
    }
    if (clientName !== undefined) updateValues.clientName = clientName;
    if (artisanName !== undefined) updateValues.artisanName = artisanName;
    if (serviceTitle !== undefined) updateValues.serviceTitle = serviceTitle;
    if (escrowAmount !== undefined) updateValues.escrowAmount = escrowAmount;
    if (reason !== undefined) updateValues.reason = reason;
    if (status !== undefined) updateValues.status = status;

    const disputeTxResult = await withTransaction(async (tx) => {
      const [row] = await tx
        .update(disputes)
        .set(updateValues)
        .where(eq(disputes.id, id))
        .returning();

      if (!row) return null;

      let paymentIdToRefund: string | null = null;

      // Sync linked booking & escrow when admin resolves a dispute
      if (status === "resolved" && row.bookingId) {
        const now = new Date();
        if (resolutionOutcome === "refund_client") {
          await tx
            .update(payments)
            .set({ status: "failed" })
            .where(
              and(
                eq(payments.bookingId, row.bookingId),
                eq(payments.status, "initialized")
              )
            );
          const [heldPayment] = await tx
            .update(payments)
            .set({ status: "refund_pending", escrowStatus: "refunded" })
            .where(
              and(
                eq(payments.bookingId, row.bookingId),
                eq(payments.status, "escrowed")
              )
            )
            .returning({ id: payments.id });

          paymentIdToRefund = heldPayment?.id ?? null;

          await tx
            .update(bookings)
            .set({
              status: "cancelled",
              paymentStatus: heldPayment ? "refund_pending" : "refunded",
              cancellationReason: `Dispute ${row.caseCode} resolved in client's favor`,
              cancelledByRole: "admin",
              cancelledAt: now,
              updatedAt: now,
              version: sql`${bookings.version} + 1`,
            })
            .where(eq(bookings.id, row.bookingId));
        } else {
          // Default or release_artisan: move booking out of disputed -> completed so escrow can be released cleanly
          await tx
            .update(bookings)
            .set({
              status: "completed",
              completedAt: now,
              updatedAt: now,
              version: sql`${bookings.version} + 1`,
            })
            .where(
              and(eq(bookings.id, row.bookingId), eq(bookings.status, "disputed"))
            );
        }
      }

      return { row, paymentIdToRefund };
    });

    if (!disputeTxResult) {
      return NextResponse.json(
        { error: "Dispute case not found" },
        { status: 404 }
      );
    }

    const { row: updated, paymentIdToRefund } = disputeTxResult;

    if (paymentIdToRefund) {
      await executePaymentRefund({
        paymentId: paymentIdToRefund,
        reason: `Dispute ${updated.caseCode} resolved in client's favor`,
      }).catch((refundErr) => {
        console.error("Dispute resolution refund error:", refundErr);
      });
    }

    await recordAdminAudit({
      actorId: adminGuard.auth.user.id,
      actorEmail: adminGuard.auth.user.email,
      action: "manage_dispute",
      details: {
        operation: "update",
        id: updated.id,
        status: updated.status,
        resolutionOutcome: resolutionOutcome || null,
      },
    });

    return NextResponse.json({ data: serializeDisputeRow(updated) });
  } catch (error) {
    console.error("PATCH /api/v1/disputes error:", error);
    return NextResponse.json(
      { error: "Failed to update dispute case" },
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
        { error: "Dispute id or ids is required" },
        { status: 400 }
      );
    }

    await db.delete(disputes).where(inArray(disputes.id, targetIds));

    await recordAdminAudit({
      actorId: adminGuard.auth.user.id,
      actorEmail: adminGuard.auth.user.email,
      action: "manage_dispute",
      details: { operation: "delete", deletedIds: targetIds },
    });

    return NextResponse.json({ success: true, deletedIds: targetIds });
  } catch (error) {
    console.error("DELETE /api/v1/disputes error:", error);
    return NextResponse.json(
      { error: "Failed to delete dispute case" },
      { status: 500 }
    );
  }
}
