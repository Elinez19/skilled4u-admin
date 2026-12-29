import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { artisans, bookings, disputes, payments } from "@/db/schema";
import { protectMutationApi } from "@/lib/arcjet";
import { normalizeUserRole, requireAuth } from "@/lib/auth-guard";
import {
  calculateMarketplaceSplit,
  initiateBachsArtisanPayout,
  type BachsCurrency,
} from "@/lib/bachs";
import { getPlatformCommissionPercent } from "@/lib/booking-pricing";
import { isArtisanVerified } from "@/lib/kyc-lifecycle";

const releasePaymentSchema = z.object({
  paymentId: z.string().trim().min(1, "paymentId is required"),
});

export async function POST(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const guard = await requireAuth(req);
    if (!guard.ok) return guard.response;

    const rawBody = await req.json().catch(() => ({}));
    const parsed = releasePaymentSchema.safeParse(rawBody);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "paymentId is required",
          code: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const { paymentId } = parsed.data;

    const [payment] = await db
      .select()
      .from(payments)
      .where(eq(payments.id, paymentId))
      .limit(1);

    if (!payment) {
      return NextResponse.json(
        { error: "Payment record not found" },
        { status: 404 }
      );
    }

    let linkedBooking = null;
    if (payment.bookingId) {
      const [foundBooking] = await db
        .select()
        .from(bookings)
        .where(eq(bookings.id, payment.bookingId))
        .limit(1);
      linkedBooking = foundBooking ?? null;
    }

    const caller = guard.auth.user;
    const isAdmin = normalizeUserRole(caller.role) === "admin";
    const isBookingCustomer = linkedBooking?.clientId
      ? linkedBooking.clientId === caller.id
      : caller.email.toLowerCase() === payment.clientEmail.toLowerCase();

    if (!isAdmin && !isBookingCustomer) {
      return NextResponse.json(
        {
          error:
            "Forbidden: Only an Administrator or the booking customer can authorize an escrow release.",
          code: "FORBIDDEN",
        },
        { status: 403 }
      );
    }

    if (payment.escrowStatus === "released" || payment.status === "settled") {
      return NextResponse.json(
        { error: "Escrow funds have already been released for this payment." },
        { status: 409 }
      );
    }

    if (payment.status === "settling") {
      return NextResponse.json(
        { error: "Escrow payout is already being processed for this payment." },
        { status: 409 }
      );
    }

    if (payment.status !== "escrowed" || payment.escrowStatus !== "held") {
      return NextResponse.json(
        {
          error: `Only funded escrow payments in held status can be released (current status: ${payment.status}/${payment.escrowStatus}).`,
          code: "INVALID_ESCROW_STATE",
        },
        { status: 409 }
      );
    }

    // Block release if linked booking is disputed, cancelled, expired, or not yet completed (for customers)
    if (linkedBooking) {
      if (
        linkedBooking.status === "cancelled" ||
        linkedBooking.status === "expired"
      ) {
        return NextResponse.json(
          {
            error: `Cannot release escrow for a ${linkedBooking.status} booking.`,
            code: "BOOKING_NOT_RELEASABLE",
          },
          { status: 409 }
        );
      }

      if (linkedBooking.status === "disputed") {
        return NextResponse.json(
          {
            error:
              "Escrow release is frozen while a dispute is open on this booking.",
            code: "OPEN_DISPUTE_BLOCKS_RELEASE",
          },
          { status: 409 }
        );
      }

      if (!isAdmin && linkedBooking.status !== "completed") {
        return NextResponse.json(
          {
            error:
              "Mark the booking as completed before releasing escrow funds to the artisan.",
            code: "BOOKING_NOT_COMPLETED",
          },
          { status: 409 }
        );
      }

      // Double-check open disputes table directly in case dispute status is out of sync
      const [openDispute] = await db
        .select({ id: disputes.id })
        .from(disputes)
        .where(
          and(
            eq(disputes.bookingId, linkedBooking.id),
            inArray(disputes.status, ["disputed", "held"])
          )
        )
        .limit(1);

      if (openDispute) {
        return NextResponse.json(
          {
            error:
              "Escrow release is blocked until the active dispute case is resolved.",
            code: "OPEN_DISPUTE_BLOCKS_RELEASE",
          },
          { status: 409 }
        );
      }
    }

    if (!payment.artisanId) {
      return NextResponse.json(
        {
          error:
            "Cannot release escrow: No artisan account is linked to this payment.",
          code: "MISSING_ARTISAN_PAYOUT_DETAILS",
        },
        { status: 400 }
      );
    }

    const [artisan] = await db
      .select({
        kycStatus: artisans.kycStatus,
        bankName: artisans.bankName,
        bankAccountNumber: artisans.bankAccountNumber,
        bankAccountName: artisans.bankAccountName,
        bankVerified: artisans.bankVerified,
      })
      .from(artisans)
      .where(eq(artisans.id, payment.artisanId))
      .limit(1);

    if (!artisan || !isArtisanVerified(artisan)) {
      return NextResponse.json(
        {
          error:
            "Cannot release escrow: Artisan KYC and settlement bank verification must be active before payout.",
          code: "ARTISAN_NOT_VERIFIED",
        },
        { status: 403 }
      );
    }

    const bankName = artisan.bankName?.trim();
    const accountNumber = artisan.bankAccountNumber?.trim();

    if (!bankName || !accountNumber) {
      return NextResponse.json(
        {
          error:
            "Cannot release escrow: Artisan bank payout details (bank name and account number) are incomplete.",
          code: "MISSING_ARTISAN_PAYOUT_DETAILS",
        },
        { status: 400 }
      );
    }

    const commissionPercent = await getPlatformCommissionPercent();
    const payoutAmount =
      payment.artisanPayout > 0
        ? payment.artisanPayout
        : calculateMarketplaceSplit(payment.amount, commissionPercent)
            .artisanPayout;

    if (!Number.isFinite(payoutAmount) || payoutAmount <= 0) {
      return NextResponse.json(
        { error: "Invalid payout amount for this payment." },
        { status: 400 }
      );
    }

    const [claimedPayment] = await db
      .update(payments)
      .set({ status: "settling" })
      .where(
        and(
          eq(payments.id, payment.id),
          eq(payments.status, "escrowed"),
          eq(payments.escrowStatus, "held")
        )
      )
      .returning();

    if (!claimedPayment) {
      return NextResponse.json(
        {
          error:
            "Escrow payout is already in progress or has already been settled.",
          code: "CONCURRENT_RELEASE_CONFLICT",
        },
        { status: 409 }
      );
    }

    let payoutResult;
    try {
      payoutResult = await initiateBachsArtisanPayout({
        amount: payoutAmount,
        currency: (payment.currency as BachsCurrency) || "NGN",
        recipientName: artisan.bankAccountName?.trim() || payment.artisanName,
        bankName,
        accountNumber,
        reference: `${payment.reference}-PAYOUT`,
        narration: `Skilled4U Escrow Settlement (${payment.reference})`,
      });
    } catch (payoutError) {
      await db
        .update(payments)
        .set({ status: "escrowed" })
        .where(
          and(eq(payments.id, payment.id), eq(payments.status, "settling"))
        );
      throw payoutError;
    }

    const [updatedPayment] = await db
      .update(payments)
      .set({
        status: "settled",
        escrowStatus: "released",
        releasedAt: new Date(),
      })
      .where(and(eq(payments.id, payment.id), eq(payments.status, "settling")))
      .returning();

    if (payment.bookingId) {
      await db
        .update(bookings)
        .set({
          status: "completed",
          paymentStatus: "released",
          completedAt: linkedBooking?.completedAt ?? new Date(),
          updatedAt: new Date(),
          version: sql`${bookings.version} + 1`,
        })
        .where(eq(bookings.id, payment.bookingId));
    }

    return NextResponse.json({
      data: updatedPayment || claimedPayment,
      payout: payoutResult,
    });
  } catch (error) {
    console.error("POST /api/v1/payments/release error:", error);
    return NextResponse.json(
      { error: "Failed to release escrow via Bachs.io" },
      { status: 500 }
    );
  }
}
