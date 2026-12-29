import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db, extractPgErrorCode } from "@/db";
import { bookings, payments } from "@/db/schema";
import { protectMutationApi } from "@/lib/arcjet";
import { normalizeUserRole, requireAuth } from "@/lib/auth-guard";
import {
  formatBachsErrorMessage,
  initializeBachsPayment,
  type BachsCurrency,
  type BachsPaymentMethod,
} from "@/lib/bachs";
import { expireStaleBookingHolds } from "@/lib/booking-lifecycle";
import { getPlatformCommissionPercent } from "@/lib/booking-pricing";
import { recordEscrowFundedLedger } from "@/lib/payment-ledger";

const initializePaymentSchema = z.object({
  bookingId: z.string().trim().min(1).optional().nullable(),
  clientName: z.string().trim().min(1).max(120).optional(),
  clientEmail: z.string().trim().email().optional(),
  artisanId: z.string().trim().min(1).optional().nullable(),
  artisanName: z.string().trim().min(1).max(120).optional(),
  amount: z.coerce
    .number()
    .int("Payment amount must be a whole number")
    .positive("Payment amount must be greater than zero")
    .max(50_000_000, "Payment amount exceeds maximum allowed limit")
    .optional(),
  currency: z.enum(["NGN", "USD", "GHS", "KES", "USDT"]).optional().default("NGN"),
  paymentMethod: z
    .enum(["card", "bank_transfer", "mobile_money", "usdt"])
    .optional()
    .default("card"),
  callbackUrl: z.string().trim().max(500).optional(),
  cancelUrl: z.string().trim().max(500).optional(),
  simulateEscrowed: z.boolean().optional(),
});

const NON_PAYABLE_BOOKING_STATUSES = new Set([
  "cancelled",
  "expired",
  "completed",
  "disputed",
]);

function isSafeCallbackUrl(url: string | undefined, appUrl: string): url is string {
  if (!url) return false;
  return (
    url.startsWith("skilled4u://") ||
    url.startsWith("skilled4uapp://") ||
    url.startsWith("skilled4u-customer://") ||
    url.startsWith("exp://") ||
    url.startsWith(appUrl)
  );
}

export async function POST(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const guard = await requireAuth(req);
    if (!guard.ok) return guard.response;

    const rawBody = await req.json().catch(() => ({}));
    const parsed = initializePaymentSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ||
            "Invalid payment initialization payload",
          code: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const {
      bookingId,
      clientName,
      clientEmail,
      artisanId,
      artisanName,
      amount,
      currency,
      paymentMethod,
      callbackUrl,
      cancelUrl,
      simulateEscrowed,
    } = parsed.data;

    const caller = guard.auth.user;
    const isAdmin = normalizeUserRole(caller.role) === "admin";

    if (!isAdmin && !bookingId) {
      return NextResponse.json(
        {
          error: "bookingId is required to initialize booking payment.",
          code: "BOOKING_ID_REQUIRED",
        },
        { status: 400 }
      );
    }

    let resolvedClientName = clientName || caller.name;
    let resolvedClientEmail = (
      isAdmin && clientEmail ? clientEmail : caller.email
    )
      .trim()
      .toLowerCase();
    let resolvedClientPhone: string | null = caller.phone || null;
    let resolvedArtisanId = artisanId || null;
    let resolvedArtisanName = artisanName || "";
    let resolvedAmount = amount;

    if (bookingId) {
      await expireStaleBookingHolds(db).catch(() => {});

      const [booking] = await db
        .select()
        .from(bookings)
        .where(eq(bookings.id, bookingId))
        .limit(1);

      if (!booking) {
        return NextResponse.json(
          { error: "Referenced booking not found", code: "NOT_FOUND" },
          { status: 404 }
        );
      }

      const isBookingOwner =
        booking.clientId === caller.id ||
        (!booking.clientId &&
          booking.clientEmail.toLowerCase() === caller.email.toLowerCase());

      if (!isAdmin && !isBookingOwner) {
        return NextResponse.json(
          {
            error:
              "Forbidden: You can only initialize payment for your own booking.",
            code: "FORBIDDEN",
          },
          { status: 403 }
        );
      }

      if (NON_PAYABLE_BOOKING_STATUSES.has(booking.status)) {
        return NextResponse.json(
          {
            error: `Cannot initialize payment for a booking in "${booking.status}" status.`,
            code: "BOOKING_NOT_PAYABLE",
          },
          { status: 409 }
        );
      }

      if (
        booking.status === "pending" &&
        booking.holdExpiresAt &&
        booking.holdExpiresAt.getTime() <= Date.now()
      ) {
        await expireStaleBookingHolds(db, booking.artisanId).catch(() => {});
        return NextResponse.json(
          {
            error:
              "Your booking reservation hold has expired. Please create a new booking.",
            code: "BOOKING_HOLD_EXPIRED",
          },
          { status: 409 }
        );
      }

      if (
        booking.paymentStatus === "escrowed" ||
        booking.paymentStatus === "released"
      ) {
        return NextResponse.json(
          {
            error: "This booking has already been paid.",
            code: "ALREADY_PAID",
          },
          { status: 409 }
        );
      }

      const [existingActive] = await db
        .select()
        .from(payments)
        .where(
          and(
            eq(payments.bookingId, booking.id),
            inArray(payments.status, [
              "initialized",
              "escrowed",
              "settling",
              "settled",
            ])
          )
        )
        .limit(1);

      if (existingActive) {
        if (
          existingActive.status === "escrowed" ||
          existingActive.status === "settling" ||
          existingActive.status === "settled"
        ) {
          return NextResponse.json(
            {
              error: "Payment for this booking is already funded or settled.",
              code: "ALREADY_PAID",
            },
            { status: 409 }
          );
        }

        return NextResponse.json(
          {
            data: existingActive,
            checkout: {
              reference: existingActive.reference,
              checkoutUrl: existingActive.checkoutUrl,
              checkoutSessionId:
                existingActive.bachsCheckoutSessionId ||
                existingActive.bachsTransactionId,
              transactionId: existingActive.bachsTransactionId,
              currency: existingActive.currency,
              amount: existingActive.amount,
              platformFee: existingActive.platformFee,
              artisanPayout: existingActive.artisanPayout,
            },
            idempotent: true,
          },
          { status: 200 }
        );
      }

      if (!Number.isInteger(booking.agreedAmount) || booking.agreedAmount <= 0) {
        return NextResponse.json(
          { error: "Booking has an invalid agreed amount." },
          { status: 400 }
        );
      }

      resolvedAmount = booking.agreedAmount;
      resolvedArtisanId = booking.artisanId;
      resolvedArtisanName = booking.artisanName;
      resolvedClientName = booking.clientName;
      resolvedClientEmail = booking.clientEmail.toLowerCase();
      resolvedClientPhone = booking.clientPhone || resolvedClientPhone;
    }

    if (
      !resolvedAmount ||
      !resolvedClientEmail ||
      !resolvedClientName ||
      !resolvedArtisanName
    ) {
      return NextResponse.json(
        {
          error:
            "amount, clientName, clientEmail, and artisanName (or a valid bookingId) are required",
        },
        { status: 400 }
      );
    }

    const commissionPercent = await getPlatformCommissionPercent();
    const reference = `BCHS-S4U-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
    const resolvedCallbackUrl = isSafeCallbackUrl(callbackUrl, appUrl)
      ? callbackUrl
      : isAdmin
        ? `${appUrl}/admin/payments`
        : appUrl;
    const resolvedCancelUrl = isSafeCallbackUrl(cancelUrl, appUrl)
      ? cancelUrl
      : resolvedCallbackUrl;

    const bachsResult = await initializeBachsPayment({
      amount: resolvedAmount,
      currency: currency as BachsCurrency,
      customerEmail: resolvedClientEmail,
      customerName: resolvedClientName,
      customerPhone: resolvedClientPhone,
      reference,
      callbackUrl: resolvedCallbackUrl,
      cancelUrl: resolvedCancelUrl,
      paymentMethods: [paymentMethod as BachsPaymentMethod],
      commissionPercent,
      metadata: {
        bookingId: bookingId || null,
        artisanId: resolvedArtisanId,
        artisanName: resolvedArtisanName,
      },
    });

    const initialStatus =
      isAdmin && simulateEscrowed ? "escrowed" : "initialized";
    const initialEscrowStatus =
      isAdmin && simulateEscrowed ? "held" : "pending";

    let createdPayment;
    try {
      const [inserted] = await db
        .insert(payments)
        .values({
          id: `pay_${crypto.randomUUID()}`,
          reference,
          bachsTransactionId: bachsResult.data.transactionId,
          bachsCheckoutSessionId: bachsResult.data.checkoutSessionId,
          bookingId: bookingId || null,
          clientName: resolvedClientName,
          clientEmail: resolvedClientEmail,
          artisanId: resolvedArtisanId,
          artisanName: resolvedArtisanName,
          amount: resolvedAmount,
          platformFee: bachsResult.data.platformFee,
          artisanPayout: bachsResult.data.artisanPayout,
          currency,
          paymentMethod,
          status: initialStatus,
          escrowStatus: initialEscrowStatus,
          checkoutUrl: bachsResult.data.checkoutUrl,
          paidAt: initialStatus === "escrowed" ? new Date() : null,
          metadata: {
            gatewayMode: bachsResult.data.mode,
          },
        })
        .returning();
      createdPayment = inserted;
    } catch (insertErr) {
      if (extractPgErrorCode(insertErr) === "23505" && bookingId) {
        const [existing] = await db
          .select()
          .from(payments)
          .where(
            and(
              eq(payments.bookingId, bookingId),
              inArray(payments.status, [
                "initialized",
                "escrowed",
                "settling",
                "settled",
              ])
            )
          )
          .limit(1);
        if (existing) {
          if (existing.status === "initialized") {
            return NextResponse.json(
              {
                data: existing,
                checkout: {
                  reference: existing.reference,
                  checkoutUrl: existing.checkoutUrl,
                  checkoutSessionId:
                    existing.bachsCheckoutSessionId ||
                    existing.bachsTransactionId,
                  transactionId: existing.bachsTransactionId,
                  currency: existing.currency,
                  amount: existing.amount,
                  platformFee: existing.platformFee,
                  artisanPayout: existing.artisanPayout,
                },
                idempotent: true,
              },
              { status: 200 }
            );
          }
          return NextResponse.json(
            {
              error: "Payment for this booking is already funded or settled.",
              code: "ALREADY_PAID",
            },
            { status: 409 }
          );
        }
      }
      throw insertErr;
    }

    if (initialStatus === "escrowed" && createdPayment) {
      await recordEscrowFundedLedger(db, {
        paymentId: createdPayment.id,
        bookingId: createdPayment.bookingId,
        reference: createdPayment.reference,
        amount: createdPayment.amount,
        currency: createdPayment.currency,
      });

      if (bookingId) {
        await db
          .update(bookings)
          .set({
            paymentStatus: "escrowed",
            holdExpiresAt: null,
            updatedAt: new Date(),
          })
          .where(eq(bookings.id, bookingId));
      }
    }

    return NextResponse.json(
      {
        data: createdPayment,
        checkout: bachsResult.data,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("POST /api/v1/payments/initialize error:", error);
    return NextResponse.json(
      { error: formatBachsErrorMessage(error) },
      { status: 500 }
    );
  }
}
