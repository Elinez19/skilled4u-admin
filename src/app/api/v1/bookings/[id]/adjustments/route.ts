import crypto from "node:crypto";
import { NextRequest, NextResponse, connection } from "next/server";
import { and, desc, eq, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db, withTransaction } from "@/db";
import { artisans, bookingAdjustments, bookings } from "@/db/schema";
import { protectMutationApi } from "@/lib/arcjet";
import { normalizeUserRole, requireAuth } from "@/lib/auth-guard";
import {
  calculateCommissionSplit,
  getPlatformCommissionPercent,
} from "@/lib/booking-pricing";
import { externalizeIfDataUri } from "@/lib/kyc-storage";
import { createNotification, sendExpoPushToUser } from "@/lib/notifications";

const createAdjustmentSchema = z.object({
  reason: z.string().trim().min(4).max(500),
  extraLabor: z.coerce.number().int().min(0).max(5_000_000).default(0),
  extraMaterials: z.coerce.number().int().min(0).max(5_000_000).default(0),
  photoUrl: z.string().trim().max(2_000_000).optional().nullable(),
});

const respondAdjustmentSchema = z.object({
  adjustmentId: z.string().trim().min(1),
  action: z.enum(["approve", "reject"]),
});

/**
 * GET /api/v1/bookings/[id]/adjustments
 * Lists on-site scope change orders / add-on quotes for a booking.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await connection();
  } catch {
    // Ignore outside Next.js request context
  }

  try {
    const guard = await requireAuth(req);
    if (!guard.ok) return guard.response;

    const { id: bookingId } = await context.params;
    const [bk] = await db
      .select()
      .from(bookings)
      .where(eq(bookings.id, bookingId))
      .limit(1);

    if (!bk) {
      return NextResponse.json({ error: "Booking not found" }, { status: 404 });
    }

    const caller = guard.auth.user;
    const role = normalizeUserRole(caller.role);
    const isClient =
      bk.clientId === caller.id ||
      bk.clientEmail.toLowerCase() === caller.email.toLowerCase();
    let isArtisan = false;
    if (role === "artisan") {
      const [art] = await db
        .select({ id: artisans.id })
        .from(artisans)
        .where(
          or(
            eq(artisans.userId, caller.id),
            sql`lower(${artisans.email}) = ${caller.email.toLowerCase()}`
          )
        )
        .limit(1);
      isArtisan = Boolean(art && art.id === bk.artisanId);
    }

    if (role !== "admin" && !isClient && !isArtisan) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const rows = await db
      .select()
      .from(bookingAdjustments)
      .where(eq(bookingAdjustments.bookingId, bookingId))
      .orderBy(desc(bookingAdjustments.createdAt));

    return NextResponse.json({ data: rows });
  } catch (error) {
    console.error("GET /api/v1/bookings/[id]/adjustments error:", error);
    return NextResponse.json(
      { error: "Failed to load booking adjustments" },
      { status: 500 }
    );
  }
}

/**
 * POST /api/v1/bookings/[id]/adjustments
 * Assigned artisan proposes an on-site scope change order (extra labor / spare parts)
 * while the booking is in `arrived` or `in_progress`.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const guard = await requireAuth(req, ["artisan", "admin"]);
    if (!guard.ok) return guard.response;

    const { id: bookingId } = await context.params;
    const rawBody = await req.json().catch(() => ({}));
    const parsed = createAdjustmentSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid change order" },
        { status: 400 }
      );
    }

    const deltaAmount = parsed.data.extraLabor + parsed.data.extraMaterials;
    if (deltaAmount <= 0) {
      return NextResponse.json(
        { error: "Extra labor or materials must be greater than ₦0." },
        { status: 400 }
      );
    }

    const caller = guard.auth.user;
    const [bk] = await db
      .select()
      .from(bookings)
      .where(eq(bookings.id, bookingId))
      .limit(1);

    if (!bk) {
      return NextResponse.json({ error: "Booking not found" }, { status: 404 });
    }

    if (bk.status !== "arrived" && bk.status !== "in_progress") {
      return NextResponse.json(
        {
          error:
            "On-site price adjustments can only be requested once the artisan has arrived or started work.",
          code: "INVALID_BOOKING_STAGE",
        },
        { status: 409 }
      );
    }

    const [art] = await db
      .select()
      .from(artisans)
      .where(
        or(
          eq(artisans.userId, caller.id),
          sql`lower(${artisans.email}) = ${caller.email.toLowerCase()}`
        )
      )
      .limit(1);

    if (normalizeUserRole(caller.role) !== "admin" && (!art || art.id !== bk.artisanId)) {
      return NextResponse.json(
        { error: "Only the assigned artisan can propose an adjustment." },
        { status: 403 }
      );
    }

    let resolvedPhotoUrl: string | null = null;
    if (parsed.data.photoUrl) {
      const stored = await externalizeIfDataUri({
        value: parsed.data.photoUrl,
        ownerUserId: caller.id,
        documentType: "review_photo",
      });
      if (stored.ok) {
        resolvedPhotoUrl = stored.url;
      }
    }

    const [created] = await db
      .insert(bookingAdjustments)
      .values({
        id: `badj_${crypto.randomUUID().slice(0, 12)}`,
        bookingId: bk.id,
        artisanId: bk.artisanId,
        reason: parsed.data.reason,
        extraLabor: parsed.data.extraLabor,
        extraMaterials: parsed.data.extraMaterials,
        deltaAmount,
        photoUrl: resolvedPhotoUrl,
        status: "pending",
      })
      .returning();

    if (bk.clientId) {
      const title = `Scope Adjustment Request (+₦${deltaAmount.toLocaleString()})`;
      const body = `${bk.artisanName} requested an add-on for ${bk.serviceTitle}: "${parsed.data.reason}". Tap to review & approve.`;
      await Promise.allSettled([
        createNotification({
          recipientUserId: bk.clientId,
          recipientRole: "client",
          type: "booking_adjustment_requested",
          title,
          body,
          data: { bookingId: bk.id, adjustmentId: created.id, route: `/job/${bk.id}` },
        }),
        sendExpoPushToUser({
          userId: bk.clientId,
          title,
          body,
          data: { bookingId: bk.id, adjustmentId: created.id, route: `/job/${bk.id}` },
        }),
      ]);
    }

    return NextResponse.json({ data: created }, { status: 201 });
  } catch (error) {
    console.error("POST /api/v1/bookings/[id]/adjustments error:", error);
    return NextResponse.json(
      { error: "Failed to submit scope adjustment" },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/v1/bookings/[id]/adjustments
 * Customer approves or rejects a pending on-site scope adjustment.
 */
export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const guard = await requireAuth(req);
    if (!guard.ok) return guard.response;

    const { id: bookingId } = await context.params;
    const rawBody = await req.json().catch(() => ({}));
    const parsed = respondAdjustmentSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "adjustmentId and action ('approve' | 'reject') are required" },
        { status: 400 }
      );
    }

    const caller = guard.auth.user;
    const role = normalizeUserRole(caller.role);
    const commissionPercent = await getPlatformCommissionPercent();

    const result = await withTransaction(async (tx) => {
      const [bk] = await tx
        .select()
        .from(bookings)
        .where(eq(bookings.id, bookingId))
        .for("update")
        .limit(1);

      if (!bk) {
        throw Object.assign(new Error("Booking not found"), { status: 404 });
      }

      const isOwner =
        role === "admin" ||
        bk.clientId === caller.id ||
        bk.clientEmail.toLowerCase() === caller.email.toLowerCase();
      if (!isOwner) {
        throw Object.assign(
          new Error("Only the booking customer can approve or reject adjustments."),
          { status: 403 }
        );
      }

      const [adj] = await tx
        .select()
        .from(bookingAdjustments)
        .where(
          and(
            eq(bookingAdjustments.id, parsed.data.adjustmentId),
            eq(bookingAdjustments.bookingId, bk.id)
          )
        )
        .for("update")
        .limit(1);

      if (!adj || adj.status !== "pending") {
        throw Object.assign(
          new Error("Adjustment request not found or already resolved."),
          { status: 409 }
        );
      }

      const now = new Date();
      const nextStatus =
        parsed.data.action === "approve" ? "approved" : "rejected";

      const [updatedAdj] = await tx
        .update(bookingAdjustments)
        .set({ status: nextStatus, respondedAt: now, updatedAt: now })
        .where(eq(bookingAdjustments.id, adj.id))
        .returning();

      let updatedBooking = bk;
      if (nextStatus === "approved") {
        const nextTotal = bk.agreedAmount + adj.deltaAmount;
        const split = calculateCommissionSplit(nextTotal, commissionPercent);
        const existingBreakdown = bk.pricingBreakdown;

        const [bkUpd] = await tx
          .update(bookings)
          .set({
            agreedAmount: nextTotal,
            pricingBreakdown: existingBreakdown
              ? {
                  ...existingBreakdown,
                  baseLabor: existingBreakdown.baseLabor + adj.extraLabor,
                  materialsAllowance:
                    existingBreakdown.materialsAllowance + adj.extraMaterials,
                  subtotal: existingBreakdown.subtotal + adj.deltaAmount,
                  totalAmount: nextTotal,
                  platformFee: split.platformFee,
                  artisanPayout: split.artisanPayout,
                }
              : existingBreakdown,
            updatedAt: now,
            version: bk.version + 1,
          })
          .where(eq(bookings.id, bk.id))
          .returning();

        if (bkUpd) updatedBooking = bkUpd;
      }

      return { adjustment: updatedAdj, booking: updatedBooking };
    });

    return NextResponse.json({ data: result });
  } catch (error) {
    const status = (error as { status?: number })?.status;
    if (status) {
      return NextResponse.json(
        { error: (error as Error).message },
        { status }
      );
    }
    console.error("PATCH /api/v1/bookings/[id]/adjustments error:", error);
    return NextResponse.json(
      { error: "Failed to respond to scope adjustment" },
      { status: 500 }
    );
  }
}
