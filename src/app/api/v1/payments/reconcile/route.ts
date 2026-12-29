import { NextRequest, NextResponse } from "next/server";
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { db } from "@/db";
import { payments } from "@/db/schema";
import { requireAdmin } from "@/lib/auth-guard";
import { expireStaleBookingHolds } from "@/lib/booking-lifecycle";
import { cascadeExpiredBookingOffers } from "@/lib/booking-offers";
import {
  executeEscrowRelease,
  executePaymentRefund,
  syncPaymentWithBachs,
} from "@/lib/payment-settlement";

function hasValidCronSecret(req: NextRequest): boolean {
  const expected = (process.env.CRON_SECRET || "").trim();
  if (!expected) return false;
  const authHeader = req.headers.get("authorization") || "";
  if (authHeader === `Bearer ${expected}`) return true;
  if (req.headers.get("x-cron-secret") === expected) return true;
  return false;
}

/**
 * POST /api/v1/payments/reconcile
 * Scheduled maintenance & reconciliation worker (invokable via CRON_SECRET or Admin):
 * 1. Expires overdue unpaid booking holds & triggers real refunds for expired paid express offers.
 * 2. Auto-releases held escrow for completed bookings whose DISPUTE_HOLD_WINDOW (48h) elapsed.
 * 3. Reconciles in-flight `initialized` and `settling` payments directly against Bachs.io.
 */
export async function POST(req: NextRequest) {
  try {
    if (!hasValidCronSecret(req)) {
      const adminGuard = await requireAdmin(req);
      if (!adminGuard.ok) return adminGuard.response;
    }

    const now = new Date();
    const summary = {
      cascadedOffersCount: 0,
      expiredBookingsCount: 0,
      expiredRefundsTriggered: 0,
      autoReleasedCount: 0,
      autoReleaseErrors: [] as Array<{ paymentId: string; error: string }>,
      syncedPaymentsCount: 0,
    };

    // 0. Advance any overdue Uber-style dispatch offer waves before expiring stale holds
    summary.cascadedOffersCount = await cascadeExpiredBookingOffers().catch(
      () => 0
    );

    // 1. Expire stale holds & trigger real refunds for paid expired express offers
    const expiredBookings = await expireStaleBookingHolds(db);
    summary.expiredBookingsCount = expiredBookings.length;

    const paidExpiredIds = expiredBookings
      .filter((b) => b.paymentStatus === "escrowed")
      .map((b) => b.id);

    if (paidExpiredIds.length > 0) {
      const expiredPayments = await db
        .select({ id: payments.id })
        .from(payments)
        .where(inArray(payments.bookingId, paidExpiredIds));

      for (const pay of expiredPayments) {
        const res = await executePaymentRefund({
          paymentId: pay.id,
          reason: "Express booking offer expired before artisan acceptance",
        }).catch(() => null);
        if (res) summary.expiredRefundsTriggered += 1;
      }
    }

    // 2. Auto-release eligible completed bookings past DISPUTE_HOLD_WINDOW (48h)
    const dueAutoReleases = await db
      .select({ id: payments.id })
      .from(payments)
      .where(
        and(
          eq(payments.status, "escrowed"),
          eq(payments.escrowStatus, "held"),
          lte(payments.autoReleaseAt, now)
        )
      )
      .limit(25);

    for (const due of dueAutoReleases) {
      const releaseRes = await executeEscrowRelease({
        paymentId: due.id,
        actorRole: "system",
      });
      if (releaseRes.ok) {
        summary.autoReleasedCount += 1;
      } else {
        summary.autoReleaseErrors.push({
          paymentId: due.id,
          error: releaseRes.error,
        });
      }
    }

    // 3. Reconcile recent `initialized` (last 24h) and `settling` payments against Bachs.io
    const lookback = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const inflightPayments = await db
      .select()
      .from(payments)
      .where(
        and(
          inArray(payments.status, ["initialized", "settling"]),
          gte(payments.createdAt, lookback)
        )
      )
      .limit(50);

    for (const pay of inflightPayments) {
      const syncRes = await syncPaymentWithBachs(pay).catch(() => null);
      if (syncRes?.synced) {
        summary.syncedPaymentsCount += 1;
      }
    }

    return NextResponse.json({
      ok: true,
      reconciledAt: now.toISOString(),
      summary,
    });
  } catch (error) {
    console.error("POST /api/v1/payments/reconcile error:", error);
    return NextResponse.json(
      { error: "Failed to run payment reconciliation" },
      { status: 500 }
    );
  }
}
