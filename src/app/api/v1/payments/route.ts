import { NextRequest, NextResponse, connection } from "next/server";
import { desc, eq, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { artisans, bookings, payments } from "@/db/schema";
import { protectMutationApi } from "@/lib/arcjet";
import { recordAdminAudit } from "@/lib/audit";
import { normalizeUserRole, requireAdmin, requireAuth } from "@/lib/auth-guard";
import { calculateMarketplaceSplit } from "@/lib/bachs";
import { expireStaleBookingHolds } from "@/lib/booking-lifecycle";
import { getPlatformCommissionPercent } from "@/lib/booking-pricing";
import {
  executePaymentRefund,
  syncPaymentWithBachs,
} from "@/lib/payment-settlement";

const patchPaymentSchema = z.object({
  id: z.string().trim().min(1, "Payment id is required"),
  clientName: z.string().trim().min(1).max(120).optional(),
  clientEmail: z.string().trim().email().optional(),
  artisanName: z.string().trim().min(1).max(120).optional(),
  amount: z.coerce.number().int().positive().max(50_000_000).optional(),
  paymentMethod: z
    .enum(["card", "bank_transfer", "mobile_money", "usdt"])
    .optional(),
  escrowStatus: z.enum(["pending", "held", "refunded"]).optional(),
});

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
    const callerRole = normalizeUserRole(caller.role);

    if (callerRole === "admin") {
      const rows = await db
        .select()
        .from(payments)
        .orderBy(desc(payments.createdAt));
      return NextResponse.json({ data: rows });
    }

    if (callerRole === "artisan") {
      const [artisanProfile] = await db
        .select({ id: artisans.id })
        .from(artisans)
        .where(
          or(eq(artisans.userId, caller.id), eq(artisans.email, caller.email))
        )
        .limit(1);

      if (!artisanProfile) {
        return NextResponse.json({ data: [] });
      }

      const rows = await db
        .select()
        .from(payments)
        .where(eq(payments.artisanId, artisanProfile.id))
        .orderBy(desc(payments.createdAt));
      return NextResponse.json({ data: rows });
    }

    await expireStaleBookingHolds(db).catch(() => {});

    const rows = await db
      .select()
      .from(payments)
      .where(sql`lower(${payments.clientEmail}) = ${caller.email.toLowerCase()}`)
      .orderBy(desc(payments.createdAt));

    // Opportunistically reconcile up to 2 recent initialized checkouts so delayed webhooks self-heal
    const twoHoursAgo = Date.now() - 2 * 60 * 60 * 1000;
    const recentPending = rows
      .filter(
        (r) =>
          r.status === "initialized" &&
          new Date(r.createdAt).getTime() >= twoHoursAgo
      )
      .slice(0, 2);

    if (recentPending.length > 0) {
      const syncedMap = new Map<string, (typeof rows)[number]>();
      await Promise.all(
        recentPending.map(async (pay) => {
          const res = await syncPaymentWithBachs(pay).catch(() => null);
          if (res?.synced && res.payment) {
            syncedMap.set(res.payment.id, res.payment);
          }
        })
      );
      if (syncedMap.size > 0) {
        return NextResponse.json({
          data: rows.map((r) => syncedMap.get(r.id) ?? r),
        });
      }
    }

    return NextResponse.json({ data: rows });
  } catch (error) {
    console.error("GET /api/v1/payments error:", error);
    return NextResponse.json(
      { error: "Failed to fetch payments" },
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
    const parsed = patchPaymentSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid payment update" },
        { status: 400 }
      );
    }

    const {
      id,
      clientName,
      clientEmail,
      artisanName,
      amount,
      paymentMethod,
      escrowStatus,
    } = parsed.data;

    const [existing] = await db
      .select()
      .from(payments)
      .where(eq(payments.id, id))
      .limit(1);

    if (!existing) {
      return NextResponse.json(
        { error: "Payment record not found" },
        { status: 404 }
      );
    }

    if (
      existing.status === "settled" ||
      existing.escrowStatus === "released" ||
      existing.status === "settling"
    ) {
      return NextResponse.json(
        {
          error:
            "Settled or in-flight escrow payouts cannot be manually edited.",
          code: "IMMUTABLE_SETTLED_PAYMENT",
        },
        { status: 409 }
      );
    }

    const updateValues: Partial<typeof payments.$inferInsert> = {};
    if (clientName !== undefined) updateValues.clientName = clientName;
    if (clientEmail !== undefined)
      updateValues.clientEmail = clientEmail.toLowerCase();
    if (artisanName !== undefined) updateValues.artisanName = artisanName;
    if (paymentMethod !== undefined) updateValues.paymentMethod = paymentMethod;

    if (amount !== undefined) {
      const commissionPercent = await getPlatformCommissionPercent();
      const split = calculateMarketplaceSplit(amount, commissionPercent);
      updateValues.amount = amount;
      updateValues.platformFee = split.platformFee;
      updateValues.artisanPayout = split.artisanPayout;
    }

    if (escrowStatus === "refunded") {
      const refundOutcome = await executePaymentRefund({
        paymentId: existing.id,
        reason: `Admin refund initiated by ${adminGuard.auth.user.email}`,
      });
      await recordAdminAudit({
        actorId: adminGuard.auth.user.id,
        actorEmail: adminGuard.auth.user.email,
        action: "refund_payment",
        details: {
          id: existing.id,
          reference: existing.reference,
          refundStatus: refundOutcome.status,
          message: refundOutcome.message,
        },
      });
      return NextResponse.json({
        data: refundOutcome.payment || existing,
        refund: {
          status: refundOutcome.status,
          message: refundOutcome.message,
        },
      });
    }

    if (escrowStatus !== undefined) {
      updateValues.escrowStatus = escrowStatus;
      if (escrowStatus === "held") {
        updateValues.status = "escrowed";
        updateValues.paidAt = existing.paidAt || new Date();
      } else {
        updateValues.status = "initialized";
      }
    }

    const [updated] = await db
      .update(payments)
      .set(updateValues)
      .where(eq(payments.id, id))
      .returning();

    if (updated.bookingId && escrowStatus !== undefined) {
      const nextBookingPaymentStatus =
        escrowStatus === "held" ? "escrowed" : "unpaid";

      await db
        .update(bookings)
        .set({
          paymentStatus: nextBookingPaymentStatus,
          updatedAt: new Date(),
        })
        .where(eq(bookings.id, updated.bookingId));
    }

    await recordAdminAudit({
      actorId: adminGuard.auth.user.id,
      actorEmail: adminGuard.auth.user.email,
      action: "update_payment",
      details: {
        id: updated.id,
        reference: updated.reference,
        escrowStatus: updated.escrowStatus,
        status: updated.status,
      },
    });

    return NextResponse.json({ data: updated });
  } catch (error) {
    console.error("PATCH /api/v1/payments error:", error);
    return NextResponse.json(
      { error: "Failed to update payment record" },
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
        { error: "Payment id or ids is required" },
        { status: 400 }
      );
    }

    const rows = await db
      .select()
      .from(payments)
      .where(inArray(payments.id, targetIds));

    if (rows.length === 0) {
      return NextResponse.json(
        { error: "Payment record(s) not found" },
        { status: 404 }
      );
    }

    const protectedRows = rows.filter(
      (r) =>
        r.status === "escrowed" ||
        r.status === "settling" ||
        r.status === "settled" ||
        r.escrowStatus === "held" ||
        r.escrowStatus === "released"
    );

    if (protectedRows.length > 0) {
      return NextResponse.json(
        {
          error: `Cannot delete funded or settled escrow records (${protectedRows.map((p) => p.reference).join(", ")}). Mark as refunded or retain for audit compliance.`,
          code: "PROTECTED_FINANCIAL_RECORD",
        },
        { status: 409 }
      );
    }

    const deletableIds = rows.map((r) => r.id);
    await db.delete(payments).where(inArray(payments.id, deletableIds));

    await recordAdminAudit({
      actorId: adminGuard.auth.user.id,
      actorEmail: adminGuard.auth.user.email,
      action: "delete_payment",
      details: {
        deletedIds: deletableIds,
        references: rows.map((r) => r.reference),
      },
    });

    return NextResponse.json({ success: true, deletedIds: deletableIds });
  } catch (error) {
    console.error("DELETE /api/v1/payments error:", error);
    return NextResponse.json(
      { error: "Failed to delete payment record" },
      { status: 500 }
    );
  }
}
