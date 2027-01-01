import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db, extractPgErrorCode } from "@/db";
import { bookings, payments } from "@/db/schema";
import {
  isSafePaymentReturnUrl,
  isStaleOrBrokenCheckoutUrl,
  resolvePublicAppUrl,
} from "@/lib/app-url";
import { protectMutationApi } from "@/lib/arcjet";
import { normalizeUserRole, requireAuth } from "@/lib/auth-guard";
import {
  BachsConfigError,
  formatBachsErrorMessage,
  getBachsRuntimeMode,
  initializeBachsPayment,
  type BachsCurrency,
  type BachsPaymentMethod,
} from "@/lib/bachs";
import { expireStaleBookingHolds } from "@/lib/booking-lifecycle";
import { getPlatformCommissionPercent } from "@/lib/booking-pricing";
import { recordEscrowFundedLedger } from "@/lib/payment-ledger";
import { syncPaymentWithBachs } from "@/lib/payment-settlement";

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

const CHECKOUT_SESSION_REUSE_WINDOW_MS = 25 * 60 * 1000;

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
    const publicOrigin = resolvePublicAppUrl(req);
    const runtimeMode = getBachsRuntimeMode();
    const isLiveOrRealSandbox = runtimeMode !== "mock_sandbox";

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
        (booking.status === "pending" || booking.status === "accepted") &&
        booking.paymentStatus === "unpaid" &&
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
        let currentExisting = existingActive;

        // Proactively verify an initialized payment against Bachs before deciding whether to reuse or supersede
        if (currentExisting.status === "initialized" && isLiveOrRealSandbox) {
          const synced = await syncPaymentWithBachs(currentExisting).catch(
            () => null
          );
          if (synced?.payment) {
            currentExisting = synced.payment;
          }
        }

        if (
          currentExisting.status === "escrowed" ||
          currentExisting.status === "settling" ||
          currentExisting.status === "settled"
        ) {
          return NextResponse.json(
            {
              error: "Payment for this booking is already funded or settled.",
              code: "ALREADY_PAID",
              data: currentExisting,
            },
            { status: 409 }
          );
        }

        if (currentExisting.status === "initialized") {
          const ageMs =
            Date.now() - new Date(currentExisting.createdAt).getTime();
          const isMockSessionInLiveMode =
            isLiveOrRealSandbox &&
            Boolean(
              currentExisting.bachsCheckoutSessionId?.startsWith("chk_mock_") ||
                currentExisting.bachsTransactionId?.startsWith("chk_mock_")
            );
          const hasBrokenUrl = isStaleOrBrokenCheckoutUrl(
            currentExisting.checkoutUrl,
            { isLiveOrRealSandbox }
          );
          const isExpiredSession = ageMs >= CHECKOUT_SESSION_REUSE_WINDOW_MS;
          const amountMismatch = currentExisting.amount !== booking.agreedAmount;
          const currencyMismatch =
            currentExisting.currency.toUpperCase() !== currency.toUpperCase();

          const canReuse =
            !hasBrokenUrl &&
            !isMockSessionInLiveMode &&
            !isExpiredSession &&
            !amountMismatch &&
            !currencyMismatch;

          if (canReuse && currentExisting.checkoutUrl) {
            return NextResponse.json(
              {
                data: currentExisting,
                checkout: {
                  reference: currentExisting.reference,
                  checkoutUrl: currentExisting.checkoutUrl,
                  checkoutSessionId:
                    currentExisting.bachsCheckoutSessionId ||
                    currentExisting.bachsTransactionId,
                  transactionId: currentExisting.bachsTransactionId,
                  currency: currentExisting.currency,
                  amount: currentExisting.amount,
                  platformFee: currentExisting.platformFee,
                  artisanPayout: currentExisting.artisanPayout,
                  mode: runtimeMode,
                },
                idempotent: true,
              },
              { status: 200 }
            );
          }

          // Supersede broken, mock, expired, or amount-mismatched initialized session so customer gets a fresh checkout
          const supersededReason = hasBrokenUrl || isMockSessionInLiveMode
            ? "stale_or_invalid_checkout_url"
            : isExpiredSession
              ? "checkout_session_expired"
              : amountMismatch
                ? "booking_amount_changed"
                : "currency_changed";

          await db
            .update(payments)
            .set({
              status: "failed",
              metadata: {
                ...(currentExisting.metadata || {}),
                supersededAt: new Date().toISOString(),
                supersededReason,
              },
            })
            .where(
              and(
                eq(payments.id, currentExisting.id),
                eq(payments.status, "initialized")
              )
            );
        }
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

    const finalSuccessReturnUrl = isSafePaymentReturnUrl(
      callbackUrl,
      publicOrigin
    )
      ? callbackUrl
      : isAdmin
        ? `${publicOrigin}/admin/payments`
        : publicOrigin;
    const finalCancelReturnUrl = isSafePaymentReturnUrl(cancelUrl, publicOrigin)
      ? cancelUrl
      : finalSuccessReturnUrl;

    // Always supply HTTPS server callback URLs to Bachs.io so payment verification happens server-side
    // and Android/iOS mobile apps receive a reliable deep-link handoff back into the app.
    const successBounceUrl = new URL(`${publicOrigin}/api/v1/payments/callback`);
    successBounceUrl.searchParams.set("ref", reference);
    successBounceUrl.searchParams.set("status", "success");
    successBounceUrl.searchParams.set("returnTo", finalSuccessReturnUrl);

    const cancelBounceUrl = new URL(`${publicOrigin}/api/v1/payments/callback`);
    cancelBounceUrl.searchParams.set("ref", reference);
    cancelBounceUrl.searchParams.set("status", "cancel");
    cancelBounceUrl.searchParams.set("returnTo", finalCancelReturnUrl);

    const bachsResult = await initializeBachsPayment({
      amount: resolvedAmount,
      currency: currency as BachsCurrency,
      customerEmail: resolvedClientEmail,
      customerName: resolvedClientName,
      customerPhone: resolvedClientPhone,
      reference,
      callbackUrl: successBounceUrl.toString(),
      cancelUrl: cancelBounceUrl.toString(),
      publicOrigin,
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
    if (error instanceof BachsConfigError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { error: formatBachsErrorMessage(error) },
      { status: 500 }
    );
  }
}
