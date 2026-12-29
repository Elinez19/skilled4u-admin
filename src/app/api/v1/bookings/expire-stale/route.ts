import { NextRequest, NextResponse } from "next/server";
import { inArray } from "drizzle-orm";
import { db } from "@/db";
import { artisans } from "@/db/schema";
import { requireAdmin } from "@/lib/auth-guard";
import { expireStaleBookingHolds } from "@/lib/booking-lifecycle";
import { cascadeExpiredBookingOffers } from "@/lib/booking-offers";
import { notifyBookingLifecycleEvent } from "@/lib/notifications";

/**
 * POST /api/v1/bookings/expire-stale
 * Sweeps overdue unpaid pending holds & unanswered express offers globally.
 * Protected by either CRON_SECRET Bearer token (Vercel Cron / Schedules) or Admin session.
 */
export async function POST(req: NextRequest) {
  try {
    const cronSecret = process.env.CRON_SECRET?.trim();
    const authHeader = req.headers.get("authorization") || "";
    const hasValidCronSecret =
      Boolean(cronSecret) && authHeader === `Bearer ${cronSecret}`;

    if (!hasValidCronSecret) {
      const adminGuard = await requireAdmin(req);
      if (!adminGuard.ok) return adminGuard.response;
    }

    const cascadedOffersCount = await cascadeExpiredBookingOffers().catch(
      () => 0
    );
    const expiredRows = await expireStaleBookingHolds(db);

    if (expiredRows.length > 0) {
      const artisanIds = Array.from(
        new Set(expiredRows.map((r) => r.artisanId))
      );
      const artRows = await db
        .select({ id: artisans.id, userId: artisans.userId })
        .from(artisans)
        .where(inArray(artisans.id, artisanIds));
      const artUserMap = new Map(artRows.map((a) => [a.id, a.userId]));

      await Promise.allSettled(
        expiredRows.map((row) =>
          notifyBookingLifecycleEvent({
            event: "expired",
            bookingId: row.id,
            bookingCode: row.bookingCode,
            serviceTitle: row.serviceTitle,
            clientUserId: row.clientId,
            clientName: row.clientName,
            artisanUserId: artUserMap.get(row.artisanId) ?? null,
            artisanName: row.artisanName,
            amount: row.agreedAmount,
            reason: row.cancellationReason,
          })
        )
      );
    }

    return NextResponse.json({
      success: true,
      cascadedOffersCount,
      expiredCount: expiredRows.length,
      expiredIds: expiredRows.map((r) => r.id),
    });
  } catch (error) {
    console.error("POST /api/v1/bookings/expire-stale error:", error);
    return NextResponse.json(
      { error: "Failed to expire stale booking holds" },
      { status: 500 }
    );
  }
}
