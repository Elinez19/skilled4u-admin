import { and, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { db, withTransaction } from "@/db";
import {
  artisans,
  bookings,
  disputes,
  payments,
  type BookingRow,
  type PaymentRow,
} from "@/db/schema";
import {
  calculateMarketplaceSplit,
  createBachsPayoutDestination,
  getBachsCheckoutSession,
  getBachsPayout,
  initiateBachsArtisanPayout,
  initiateBachsRefund,
  parseBachsAmount,
  type BachsCurrency,
} from "@/lib/bachs";
import { EXPRESS_OFFER_TTL_MINUTES } from "@/lib/booking-lifecycle";
import { getPlatformCommissionPercent } from "@/lib/booking-pricing";
import { isArtisanVerified } from "@/lib/kyc-lifecycle";
import { resolveFallbackBankCode } from "@/lib/nigerian-banks";
import { notifyBookingLifecycleEvent } from "@/lib/notifications";
import {
  recordEscrowFundedLedger,
  recordEscrowRefundedLedger,
  recordEscrowSettledLedger,
} from "@/lib/payment-ledger";
import { platformSettings } from "@/db/schema";

const DEFAULT_DISPUTE_WINDOW_HOURS = 48;

export async function getDisputeHoldWindowHours(): Promise<number> {
  try {
    const [row] = await db
      .select({ value: platformSettings.value })
      .from(platformSettings)
      .where(eq(platformSettings.keyCode, "DISPUTE_HOLD_WINDOW"))
      .limit(1);
    const match = row?.value?.match(/(\d+)/);
    const parsed = match ? Number(match[1]) : DEFAULT_DISPUTE_WINDOW_HOURS;
    return Number.isFinite(parsed) && parsed >= 1 && parsed <= 336
      ? parsed
      : DEFAULT_DISPUTE_WINDOW_HOURS;
  } catch {
    return DEFAULT_DISPUTE_WINDOW_HOURS;
  }
}

export async function scheduleAutoReleaseForCompletedBooking(
  bookingId: string,
  completedAt: Date = new Date()
): Promise<void> {
  const windowHours = await getDisputeHoldWindowHours();
  const autoReleaseAt = new Date(
    completedAt.getTime() + windowHours * 60 * 60 * 1000
  );
  await db
    .update(payments)
    .set({ autoReleaseAt })
    .where(
      and(
        eq(payments.bookingId, bookingId),
        eq(payments.status, "escrowed"),
        eq(payments.escrowStatus, "held")
      )
    )
    .catch(() => {});
}

export interface CollectionSucceededInput {
  reference?: string | null;
  checkoutSessionId?: string | null;
  chargeId?: string | null;
  bookingId?: string | null;
  amount?: string | number | null;
  currency?: string | null;
  paymentMethod?: string | null;
  gatewayFee?: string | number | null;
  rawPayload?: Record<string, unknown>;
}

export type CollectionSucceededOutcome =
  | { kind: "not_found" }
  | { kind: "idempotent"; payment: PaymentRow }
  | { kind: "amount_mismatch"; expected: number; actual: number }
  | { kind: "currency_mismatch"; expected: string; actual: string }
  | { kind: "escrowed"; payment: PaymentRow }
  | { kind: "late_payment_refunded"; payment: PaymentRow };

function mapPaymentMethodFromBachs(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const lower = raw.toLowerCase();
  if (lower.includes("bank")) return "bank_transfer";
  if (lower.includes("momo") || lower.includes("mobile")) return "mobile_money";
  if (lower.includes("crypto") || lower.includes("usdt")) return "usdt";
  if (lower.includes("card")) return "card";
  return undefined;
}

/**
 * Idempotently applies a confirmed customer collection to the payment & booking records
 * and appends immutable ledger entries. Shared across webhook + active verify + reconciliation.
 */
export async function applyCollectionSucceeded(
  input: CollectionSucceededInput
): Promise<CollectionSucceededOutcome> {
  let lateRefundTrigger: {
    paymentId: string;
    reference: string;
    chargeId: string | null;
    amount: number;
    bookingId: string;
    bookingCode: string;
    serviceTitle: string;
    clientUserId: string | null;
    clientName: string;
    artisanName: string;
  } | null = null;

  const outcome = await withTransaction(async (tx): Promise<CollectionSucceededOutcome> => {
    const lookupConditions = [];
    if (input.reference) lookupConditions.push(eq(payments.reference, input.reference));
    if (input.checkoutSessionId) {
      lookupConditions.push(
        eq(payments.bachsCheckoutSessionId, input.checkoutSessionId)
      );
      lookupConditions.push(
        eq(payments.bachsTransactionId, input.checkoutSessionId)
      );
    }
    if (input.chargeId) {
      lookupConditions.push(eq(payments.bachsChargeId, input.chargeId));
    }

    if (lookupConditions.length === 0) {
      return { kind: "not_found" };
    }

    const [paymentRecord] = await tx
      .select()
      .from(payments)
      .where(or(...lookupConditions))
      .for("update")
      .limit(1);

    if (!paymentRecord) {
      return { kind: "not_found" };
    }

    if (
      paymentRecord.status === "escrowed" ||
      paymentRecord.status === "settling" ||
      paymentRecord.status === "settled" ||
      paymentRecord.status === "refund_pending" ||
      paymentRecord.status === "refunded"
    ) {
      return { kind: "idempotent", payment: paymentRecord };
    }

    const parsedAmount = parseBachsAmount(input.amount);
    if (parsedAmount !== null && parsedAmount !== paymentRecord.amount) {
      return {
        kind: "amount_mismatch",
        expected: paymentRecord.amount,
        actual: parsedAmount,
      };
    }

    if (
      typeof input.currency === "string" &&
      input.currency.trim() &&
      input.currency.trim().toUpperCase() !==
        paymentRecord.currency.trim().toUpperCase()
    ) {
      return {
        kind: "currency_mismatch",
        expected: paymentRecord.currency,
        actual: input.currency,
      };
    }

    const resolvedBookingId = paymentRecord.bookingId || input.bookingId || null;
    const now = new Date();
    let linkedBooking: BookingRow | null = null;
    if (resolvedBookingId) {
      const [foundBooking] = await tx
        .select()
        .from(bookings)
        .where(eq(bookings.id, resolvedBookingId))
        .for("update")
        .limit(1);
      linkedBooking = foundBooking ?? null;
    }

    const resolvedChargeId = input.chargeId || paymentRecord.bachsChargeId || null;
    const resolvedMethod =
      mapPaymentMethodFromBachs(input.paymentMethod) || paymentRecord.paymentMethod;
    const parsedGatewayFee = parseBachsAmount(input.gatewayFee) ?? paymentRecord.gatewayFee ?? 0;

    // CRITICAL EDGE CASE: Late payment arriving AFTER booking expired or was cancelled.
    // Never resurrect a dead booking — record deposit + immediately queue real gateway refund.
    if (
      linkedBooking &&
      (linkedBooking.status === "cancelled" || linkedBooking.status === "expired")
    ) {
      const [updatedLate] = await tx
        .update(payments)
        .set({
          status: "refund_pending",
          escrowStatus: "refunded",
          bachsChargeId: resolvedChargeId,
          bachsTransactionId:
            resolvedChargeId ||
            input.checkoutSessionId ||
            paymentRecord.bachsTransactionId,
          paymentMethod: resolvedMethod,
          gatewayFee: parsedGatewayFee,
          paidAt: now,
          metadata: {
            ...(paymentRecord.metadata || {}),
            ...(input.rawPayload || {}),
            latePaymentRefundRequired: true,
            latePaymentDetectedAt: now.toISOString(),
            bookingStatusAtWebhook: linkedBooking.status,
          },
        })
        .where(eq(payments.id, paymentRecord.id))
        .returning();

      await tx
        .update(bookings)
        .set({
          paymentStatus: "refund_pending",
          updatedAt: now,
          version: sql`${bookings.version} + 1`,
        })
        .where(eq(bookings.id, linkedBooking.id));

      await recordEscrowFundedLedger(tx, {
        paymentId: paymentRecord.id,
        bookingId: linkedBooking.id,
        reference: paymentRecord.reference,
        amount: paymentRecord.amount,
        currency: paymentRecord.currency,
        gatewayFee: parsedGatewayFee,
      });

      lateRefundTrigger = {
        paymentId: paymentRecord.id,
        reference: paymentRecord.reference,
        chargeId: resolvedChargeId,
        amount: paymentRecord.amount,
        bookingId: linkedBooking.id,
        bookingCode: linkedBooking.bookingCode,
        serviceTitle: linkedBooking.serviceTitle,
        clientUserId: linkedBooking.clientId,
        clientName: linkedBooking.clientName,
        artisanName: linkedBooking.artisanName,
      };

      return { kind: "late_payment_refunded", payment: updatedLate || paymentRecord };
    }

    // Normal escrow funding
    const [updatedPayment] = await tx
      .update(payments)
      .set({
        status: "escrowed",
        escrowStatus: "held",
        bachsChargeId: resolvedChargeId,
        bachsTransactionId:
          resolvedChargeId ||
          input.checkoutSessionId ||
          paymentRecord.bachsTransactionId ||
          `bch_tx_${Date.now()}`,
        paymentMethod: resolvedMethod,
        gatewayFee: parsedGatewayFee,
        paidAt: now,
        metadata: {
          ...(paymentRecord.metadata || {}),
          ...(input.rawPayload || {}),
        },
      })
      .where(
        and(
          eq(payments.id, paymentRecord.id),
          inArray(payments.status, ["initialized", "pending", "failed"])
        )
      )
      .returning();

    if (!updatedPayment) {
      return { kind: "idempotent", payment: paymentRecord };
    }

    await recordEscrowFundedLedger(tx, {
      paymentId: updatedPayment.id,
      bookingId: linkedBooking?.id ?? updatedPayment.bookingId,
      reference: updatedPayment.reference,
      amount: updatedPayment.amount,
      currency: updatedPayment.currency,
      gatewayFee: parsedGatewayFee,
    });

    if (linkedBooking) {
      const nextOfferExpiry =
        linkedBooking.status === "pending" &&
        linkedBooking.bookingMode === "express"
          ? new Date(now.getTime() + EXPRESS_OFFER_TTL_MINUTES * 60_000)
          : linkedBooking.offerExpiresAt;

      await tx
        .update(bookings)
        .set({
          paymentStatus: "escrowed",
          holdExpiresAt: null,
          offerExpiresAt: nextOfferExpiry,
          updatedAt: now,
          version: sql`${bookings.version} + 1`,
        })
        .where(eq(bookings.id, linkedBooking.id));
    }

    return { kind: "escrowed", payment: updatedPayment };
  });

  if (outcome.kind === "late_payment_refunded" && lateRefundTrigger) {
    const info = lateRefundTrigger as {
      paymentId: string;
      reference: string;
      chargeId: string | null;
      amount: number;
      bookingId: string;
      bookingCode: string;
      serviceTitle: string;
      clientUserId: string | null;
      clientName: string;
      artisanName: string;
    };
    await executePaymentRefund({
      paymentId: info.paymentId,
      reason: `Automatic refund: payment arrived after booking ${info.bookingCode} expired or was cancelled`,
    }).catch((err) => {
      console.error("Late payment automatic refund error:", err);
    });

    void notifyBookingLifecycleEvent({
      event: "late_payment_refund",
      bookingId: info.bookingId,
      bookingCode: info.bookingCode,
      serviceTitle: info.serviceTitle,
      clientUserId: info.clientUserId,
      clientName: info.clientName,
      artisanUserId: null,
      artisanName: info.artisanName,
      amount: info.amount,
    });
  }

  return outcome;
}

export async function applyCollectionFailed(params: {
  reference?: string | null;
  checkoutSessionId?: string | null;
  rawPayload?: Record<string, unknown>;
}): Promise<PaymentRow | null> {
  const conditions = [];
  if (params.reference) conditions.push(eq(payments.reference, params.reference));
  if (params.checkoutSessionId) {
    conditions.push(eq(payments.bachsCheckoutSessionId, params.checkoutSessionId));
  }
  if (conditions.length === 0) return null;

  const [updated] = await db
    .update(payments)
    .set({
      status: "failed",
      ...(params.rawPayload ? { metadata: params.rawPayload } : {}),
    })
    .where(
      and(or(...conditions), inArray(payments.status, ["initialized", "pending"]))
    )
    .returning();

  return updated ?? null;
}

export function normalizePayoutReference(rawReference: string): string {
  return rawReference.endsWith("-PAYOUT")
    ? rawReference.slice(0, -"-PAYOUT".length)
    : rawReference;
}

export async function applyPayoutPaid(params: {
  payoutId?: string | null;
  reference?: string | null;
  fee?: string | number | null;
  rawPayload?: Record<string, unknown>;
}): Promise<PaymentRow | null> {
  const conditions: SQL[] = [];
  if (params.payoutId) conditions.push(eq(payments.bachsPayoutId, params.payoutId));
  if (params.reference) {
    const baseRef = normalizePayoutReference(params.reference);
    conditions.push(inArray(payments.reference, [params.reference, baseRef]));
  }
  if (conditions.length === 0) return null;

  const payoutFee = parseBachsAmount(params.fee) ?? 0;

  return withTransaction(async (tx) => {
    const [target] = await tx
      .select()
      .from(payments)
      .where(or(...conditions))
      .for("update")
      .limit(1);

    if (!target) return null;
    if (target.status === "settled" && target.escrowStatus === "released") {
      return target;
    }

    const now = new Date();
    const [updatedPayout] = await tx
      .update(payments)
      .set({
        status: "settled",
        escrowStatus: "released",
        releasedAt: target.releasedAt || now,
        payoutFailureReason: null,
        gatewayFee: (target.gatewayFee || 0) + payoutFee,
        metadata: {
          ...(target.metadata || {}),
          ...(params.rawPayload ? { payoutWebhook: params.rawPayload } : {}),
        },
      })
      .where(
        and(
          eq(payments.id, target.id),
          inArray(payments.status, ["escrowed", "settling"])
        )
      )
      .returning();

    if (!updatedPayout) return target;

    await recordEscrowSettledLedger(tx, {
      paymentId: updatedPayout.id,
      bookingId: updatedPayout.bookingId,
      reference: updatedPayout.reference,
      amount: updatedPayout.amount,
      platformFee: updatedPayout.platformFee,
      artisanPayout: updatedPayout.artisanPayout,
      currency: updatedPayout.currency,
      payoutFee,
    });

    if (updatedPayout.bookingId) {
      const [linkedBooking] = await tx
        .select()
        .from(bookings)
        .where(eq(bookings.id, updatedPayout.bookingId))
        .for("update")
        .limit(1);

      if (linkedBooking) {
        await tx
          .update(bookings)
          .set({
            ...(linkedBooking.status !== "disputed" &&
            linkedBooking.status !== "cancelled"
              ? {
                  status: "completed",
                  completedAt: linkedBooking.completedAt ?? now,
                }
              : {}),
            paymentStatus: "released",
            updatedAt: now,
            version: sql`${bookings.version} + 1`,
          })
          .where(eq(bookings.id, linkedBooking.id));
      }
    }

    return updatedPayout;
  });
}

export async function applyPayoutFailed(params: {
  payoutId?: string | null;
  reference?: string | null;
  reason?: string | null;
  rawPayload?: Record<string, unknown>;
}): Promise<PaymentRow | null> {
  const conditions: SQL[] = [];
  if (params.payoutId) conditions.push(eq(payments.bachsPayoutId, params.payoutId));
  if (params.reference) {
    const baseRef = normalizePayoutReference(params.reference);
    conditions.push(inArray(payments.reference, [params.reference, baseRef]));
  }
  if (conditions.length === 0) return null;

  return withTransaction(async (tx) => {
    const [target] = await tx
      .select()
      .from(payments)
      .where(or(...conditions))
      .for("update")
      .limit(1);

    if (!target || target.status !== "settling") return null;

    const [reverted] = await tx
      .update(payments)
      .set({
        status: "escrowed",
        escrowStatus: "held",
        payoutFailureReason:
          params.reason || "Artisan bank payout failed on Bachs.io",
        metadata: {
          ...(target.metadata || {}),
          ...(params.rawPayload ? { payoutFailedWebhook: params.rawPayload } : {}),
        },
      })
      .where(and(eq(payments.id, target.id), eq(payments.status, "settling")))
      .returning();

    return reverted ?? null;
  });
}

export async function applyRefundFinalized(params: {
  refundId?: string | null;
  chargeId?: string | null;
  reference?: string | null;
  succeeded: boolean;
  reason?: string | null;
  rawPayload?: Record<string, unknown>;
}): Promise<PaymentRow | null> {
  const conditions: SQL[] = [];
  if (params.refundId) conditions.push(eq(payments.bachsRefundId, params.refundId));
  if (params.chargeId) conditions.push(eq(payments.bachsChargeId, params.chargeId));
  if (params.reference) {
    const baseRef = params.reference.endsWith("-REFUND")
      ? params.reference.slice(0, -"-REFUND".length)
      : params.reference;
    conditions.push(inArray(payments.reference, [params.reference, baseRef]));
  }
  if (conditions.length === 0) return null;

  return withTransaction(async (tx) => {
    const [target] = await tx
      .select()
      .from(payments)
      .where(or(...conditions))
      .for("update")
      .limit(1);

    if (!target) return null;
    if (target.status === "refunded") return target;

    const now = new Date();
    if (!params.succeeded) {
      const [flagged] = await tx
        .update(payments)
        .set({
          status: "refund_pending",
          payoutFailureReason:
            params.reason || "Bachs.io refund failed; requires manual admin intervention",
          metadata: {
            ...(target.metadata || {}),
            ...(params.rawPayload ? { refundFailedWebhook: params.rawPayload } : {}),
          },
        })
        .where(eq(payments.id, target.id))
        .returning();
      return flagged ?? target;
    }

    const [updated] = await tx
      .update(payments)
      .set({
        status: "refunded",
        escrowStatus: "refunded",
        refundedAt: target.refundedAt || now,
        payoutFailureReason: null,
        metadata: {
          ...(target.metadata || {}),
          ...(params.rawPayload ? { refundPaidWebhook: params.rawPayload } : {}),
        },
      })
      .where(eq(payments.id, target.id))
      .returning();

    if (updated) {
      await recordEscrowRefundedLedger(tx, {
        paymentId: updated.id,
        bookingId: updated.bookingId,
        reference: updated.reference,
        amount: updated.amount,
        currency: updated.currency,
        reason: params.reason || "Escrow refund completed",
      });

      if (updated.bookingId) {
        await tx
          .update(bookings)
          .set({
            paymentStatus: "refunded",
            updatedAt: now,
            version: sql`${bookings.version} + 1`,
          })
          .where(eq(bookings.id, updated.bookingId));
      }
    }

    return updated ?? target;
  });
}

/**
 * Initiates a real Bachs.io refund for an escrowed/refund_pending payment.
 * Falls back cleanly to `refund_pending` with clear manual instructions if the payment rail
 * (such as direct NGN bank transfer) does not support automated card-style refunds.
 */
export async function executePaymentRefund(params: {
  paymentId: string;
  reason: string;
}): Promise<{
  ok: boolean;
  status: "refunded" | "refund_pending";
  message: string;
  payment: PaymentRow | null;
}> {
  const [payment] = await db
    .select()
    .from(payments)
    .where(eq(payments.id, params.paymentId))
    .limit(1);

  if (!payment) {
    return { ok: false, status: "refund_pending", message: "Payment not found", payment: null };
  }

  if (payment.status === "refunded") {
    return { ok: true, status: "refunded", message: "Payment already refunded", payment };
  }

  // If no real Bachs charge ID exists (e.g., admin-simulated deposit), finalize refund in DB + ledger
  if (!payment.bachsChargeId) {
    const finalized = await applyRefundFinalized({
      reference: payment.reference,
      succeeded: true,
      reason: params.reason,
    });
    return {
      ok: true,
      status: "refunded",
      message: "Escrow deposit marked refunded in ledger",
      payment: finalized,
    };
  }

  const refundRef = `${payment.reference}-REFUND`;
  const refundRes = await initiateBachsRefund({
    chargeId: payment.bachsChargeId,
    reference: refundRef,
    reason: params.reason,
  });

  if (refundRes.ok && refundRes.status === "paid") {
    await db
      .update(payments)
      .set({ bachsRefundId: refundRes.refundId })
      .where(eq(payments.id, payment.id));
    const finalized = await applyRefundFinalized({
      refundId: refundRes.refundId,
      reference: payment.reference,
      succeeded: true,
      reason: params.reason,
    });
    return {
      ok: true,
      status: "refunded",
      message: refundRes.message,
      payment: finalized,
    };
  }

  // Asynchronous processing OR manual-required (e.g., NGN direct bank transfer)
  const [pendingRow] = await db
    .update(payments)
    .set({
      status: "refund_pending",
      escrowStatus: "refunded",
      bachsRefundId: refundRes.refundId || payment.bachsRefundId,
      payoutFailureReason: refundRes.ok ? null : refundRes.message,
      metadata: {
        ...(payment.metadata || {}),
        refundReason: params.reason,
        refundGatewayStatus: refundRes.status,
        refundGatewayMessage: refundRes.message,
      },
    })
    .where(eq(payments.id, payment.id))
    .returning();

  if (payment.bookingId) {
    await db
      .update(bookings)
      .set({
        paymentStatus: "refund_pending",
        updatedAt: new Date(),
      })
      .where(eq(bookings.id, payment.bookingId));
  }

  return {
    ok: refundRes.ok,
    status: "refund_pending",
    message: refundRes.message,
    payment: pendingRow ?? payment,
  };
}

export type ExecuteReleaseResult =
  | {
      ok: true;
      payment: PaymentRow;
      payout: {
        payoutId: string;
        payoutStatus: string;
        reference: string;
        fee: number;
        settledAt: string | null;
        mode: string;
      };
    }
  | {
      ok: false;
      status: number;
      code: string;
      error: string;
    };

/**
 * Shared atomic escrow release engine used by POST /api/v1/payments/release and auto-release cron.
 * Registers the artisan's Bachs payout destination lazily, atomically claims `escrowed -> settling`,
 * and dispatches the real NUBAN payout.
 */
export async function executeEscrowRelease(params: {
  paymentId: string;
  actorRole: "admin" | "client" | "system";
  actorUserId?: string;
  actorEmail?: string;
}): Promise<ExecuteReleaseResult> {
  const [payment] = await db
    .select()
    .from(payments)
    .where(eq(payments.id, params.paymentId))
    .limit(1);

  if (!payment) {
    return { ok: false, status: 404, code: "NOT_FOUND", error: "Payment record not found" };
  }

  let linkedBooking: BookingRow | null = null;
  if (payment.bookingId) {
    const [foundBooking] = await db
      .select()
      .from(bookings)
      .where(eq(bookings.id, payment.bookingId))
      .limit(1);
    linkedBooking = foundBooking ?? null;
  }

  if (params.actorRole === "client") {
    const isBookingCustomer = linkedBooking?.clientId
      ? linkedBooking.clientId === params.actorUserId
      : (params.actorEmail || "").toLowerCase() === payment.clientEmail.toLowerCase();
    if (!isBookingCustomer) {
      return {
        ok: false,
        status: 403,
        code: "FORBIDDEN",
        error:
          "Forbidden: Only an Administrator or the booking customer can authorize an escrow release.",
      };
    }
  }

  if (payment.escrowStatus === "released" || payment.status === "settled") {
    return {
      ok: false,
      status: 409,
      code: "ALREADY_RELEASED",
      error: "Escrow funds have already been released for this payment.",
    };
  }

  if (payment.status === "settling") {
    return {
      ok: false,
      status: 409,
      code: "ALREADY_SETTLING",
      error: "Escrow payout is already being processed for this payment.",
    };
  }

  if (payment.status !== "escrowed" || payment.escrowStatus !== "held") {
    return {
      ok: false,
      status: 409,
      code: "INVALID_ESCROW_STATE",
      error: `Only funded escrow payments in held status can be released (current status: ${payment.status}/${payment.escrowStatus}).`,
    };
  }

  if (linkedBooking) {
    if (linkedBooking.status === "cancelled" || linkedBooking.status === "expired") {
      return {
        ok: false,
        status: 409,
        code: "BOOKING_NOT_RELEASABLE",
        error: `Cannot release escrow for a ${linkedBooking.status} booking.`,
      };
    }

    if (linkedBooking.status === "disputed") {
      return {
        ok: false,
        status: 409,
        code: "OPEN_DISPUTE_BLOCKS_RELEASE",
        error: "Escrow release is frozen while a dispute is open on this booking.",
      };
    }

    if (params.actorRole !== "admin" && linkedBooking.status !== "completed") {
      return {
        ok: false,
        status: 409,
        code: "BOOKING_NOT_COMPLETED",
        error: "Mark the booking as completed before releasing escrow funds to the artisan.",
      };
    }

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
      return {
        ok: false,
        status: 409,
        code: "OPEN_DISPUTE_BLOCKS_RELEASE",
        error: "Escrow release is blocked until the active dispute case is resolved.",
      };
    }
  }

  if (!payment.artisanId) {
    return {
      ok: false,
      status: 400,
      code: "MISSING_ARTISAN_PAYOUT_DETAILS",
      error: "Cannot release escrow: No artisan account is linked to this payment.",
    };
  }

  const [artisan] = await db
    .select({
      id: artisans.id,
      name: artisans.name,
      kycStatus: artisans.kycStatus,
      bankName: artisans.bankName,
      bankCode: artisans.bankCode,
      bankAccountNumber: artisans.bankAccountNumber,
      bankAccountName: artisans.bankAccountName,
      bankVerified: artisans.bankVerified,
      bachsPayoutDestinationId: artisans.bachsPayoutDestinationId,
    })
    .from(artisans)
    .where(eq(artisans.id, payment.artisanId))
    .limit(1);

  if (!artisan || !isArtisanVerified(artisan) || !artisan.bankVerified) {
    return {
      ok: false,
      status: 403,
      code: "ARTISAN_NOT_VERIFIED",
      error:
        "Cannot release escrow: Artisan KYC and settlement bank verification must be active before payout.",
    };
  }

  const bankName = artisan.bankName?.trim();
  const accountNumber = artisan.bankAccountNumber?.trim();
  const resolvedBankCode =
    artisan.bankCode?.trim() || resolveFallbackBankCode(bankName);

  if (!bankName || !accountNumber || !resolvedBankCode) {
    return {
      ok: false,
      status: 400,
      code: "MISSING_ARTISAN_PAYOUT_DETAILS",
      error:
        "Cannot release escrow: Artisan bank payout details (bank name, CBN bank code, and 10-digit NUBAN) are incomplete.",
    };
  }

  const commissionPercent = await getPlatformCommissionPercent();
  const payoutAmount =
    payment.artisanPayout > 0
      ? payment.artisanPayout
      : calculateMarketplaceSplit(payment.amount, commissionPercent).artisanPayout;

  if (!Number.isFinite(payoutAmount) || payoutAmount <= 0) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_PAYOUT_AMOUNT",
      error: "Invalid payout amount for this payment.",
    };
  }

  // Ensure Bachs payout destination exists for this artisan
  let destinationId = artisan.bachsPayoutDestinationId?.trim() || "";
  if (!destinationId) {
    try {
      const createdDest = await createBachsPayoutDestination({
        artisanId: artisan.id,
        currency: (payment.currency as BachsCurrency) || "NGN",
        bankCode: resolvedBankCode,
        bankName,
        accountNumber,
        accountName: artisan.bankAccountName?.trim() || artisan.name,
      });
      if (!createdDest.isUsable) {
        return {
          ok: false,
          status: 409,
          code: "PAYOUT_DESTINATION_PENDING",
          error: `Artisan payout bank destination is "${createdDest.status}" on Bachs.io and cannot receive payouts yet.`,
        };
      }
      destinationId = createdDest.destinationId;
      await db
        .update(artisans)
        .set({
          bankCode: resolvedBankCode,
          bachsPayoutDestinationId: destinationId,
          updatedAt: new Date(),
        })
        .where(eq(artisans.id, artisan.id));
    } catch (destErr) {
      return {
        ok: false,
        status: 502,
        code: "PAYOUT_DESTINATION_ERROR",
        error:
          destErr instanceof Error
            ? destErr.message
            : "Failed to register artisan payout destination with Bachs.io",
      };
    }
  }

  // Atomic lock: claim `escrowed -> settling` so concurrent clicks cannot double-pay!
  const [claimedPayment] = await db
    .update(payments)
    .set({
      status: "settling",
      payoutFailureReason: null,
    })
    .where(
      and(
        eq(payments.id, payment.id),
        eq(payments.status, "escrowed"),
        eq(payments.escrowStatus, "held")
      )
    )
    .returning();

  if (!claimedPayment) {
    return {
      ok: false,
      status: 409,
      code: "CONCURRENT_RELEASE_CONFLICT",
      error: "Escrow payout is already in progress or has already been settled.",
    };
  }

  let payoutResult;
  try {
    payoutResult = await initiateBachsArtisanPayout({
      amount: payoutAmount,
      currency: (payment.currency as BachsCurrency) || "NGN",
      destinationId,
      recipientName: artisan.bankAccountName?.trim() || payment.artisanName,
      bankName,
      bankCode: resolvedBankCode,
      accountNumber,
      reference: `${payment.reference}-PAYOUT`,
      narration: `Skilled4U Escrow Settlement (${payment.reference})`,
      metadata: {
        paymentId: payment.id,
        bookingId: payment.bookingId,
        artisanId: payment.artisanId,
        reference: payment.reference,
      },
    });
  } catch (payoutError) {
    const errMsg =
      payoutError instanceof Error
        ? payoutError.message
        : "Failed to initiate Bachs.io bank transfer";
    await db
      .update(payments)
      .set({
        status: "escrowed",
        payoutFailureReason: errMsg,
      })
      .where(and(eq(payments.id, payment.id), eq(payments.status, "settling")));
    return {
      ok: false,
      status: 502,
      code: "GATEWAY_PAYOUT_FAILED",
      error: errMsg,
    };
  }

  // Persist bachsPayoutId immediately
  await db
    .update(payments)
    .set({
      bachsPayoutId: payoutResult.payoutId,
      payoutFailureReason: null,
    })
    .where(eq(payments.id, payment.id));

  // Only finalize to `settled/released` synchronously when Bachs confirms completion
  // (e.g., instant/mock settlement). Otherwise remain in `settling` until `payout.paid` webhook!
  const isFinalizedNow =
    payoutResult.payoutStatus === "completed" ||
    payoutResult.payoutStatus === "paid";

  let finalPayment: PaymentRow = {
    ...claimedPayment,
    bachsPayoutId: payoutResult.payoutId,
  };

  if (isFinalizedNow) {
    const settled = await applyPayoutPaid({
      payoutId: payoutResult.payoutId,
      reference: payment.reference,
      fee: payoutResult.fee,
    });
    if (settled) finalPayment = settled;
  }

  return {
    ok: true,
    payment: finalPayment,
    payout: {
      payoutId: payoutResult.payoutId,
      payoutStatus: payoutResult.payoutStatus,
      reference: payoutResult.reference,
      fee: payoutResult.fee,
      settledAt: payoutResult.settledAt,
      mode: payoutResult.mode,
    },
  };
}

/**
 * Actively queries Bachs.io for the latest status of an initialized checkout or in-flight payout
 * and applies any confirmed transitions idempotently.
 */
export async function syncPaymentWithBachs(
  payment: PaymentRow
): Promise<{ payment: PaymentRow; synced: boolean; gatewayStatus: string | null }> {
  // 1. Sync pending checkout session
  if (
    (payment.status === "initialized" || payment.status === "failed") &&
    payment.bachsCheckoutSessionId &&
    !payment.bachsCheckoutSessionId.startsWith("chk_mock_")
  ) {
    const session = await getBachsCheckoutSession(payment.bachsCheckoutSessionId);
    if (!session) {
      return { payment, synced: false, gatewayStatus: null };
    }

    const chargeStatus = (
      session.charge?.status ||
      session.payment_status ||
      session.status ||
      ""
    ).toLowerCase();

    if (
      chargeStatus === "succeeded" ||
      chargeStatus === "accepted" ||
      chargeStatus === "paid"
    ) {
      const outcome = await applyCollectionSucceeded({
        reference: session.reference || payment.reference,
        checkoutSessionId: session.checkout_id,
        chargeId: session.charge?.payment_id || null,
        bookingId: payment.bookingId,
        amount: session.charge?.amount_paid || session.charge?.amount || session.amount,
        currency: session.charge?.currency || session.currency,
        paymentMethod: session.charge?.payment_method || session.payment_method,
        rawPayload: session as unknown as Record<string, unknown>,
      });
      if ("payment" in outcome) {
        return { payment: outcome.payment, synced: true, gatewayStatus: chargeStatus };
      }
    } else if (
      chargeStatus === "failed" ||
      chargeStatus === "expired" ||
      chargeStatus === "cancelled"
    ) {
      const failed = await applyCollectionFailed({
        reference: payment.reference,
        checkoutSessionId: session.checkout_id,
        rawPayload: session as unknown as Record<string, unknown>,
      });
      return {
        payment: failed || payment,
        synced: Boolean(failed),
        gatewayStatus: chargeStatus,
      };
    }

    return { payment, synced: false, gatewayStatus: chargeStatus || null };
  }

  // 2. Sync in-flight payout
  if (payment.status === "settling" && payment.bachsPayoutId) {
    const payout = await getBachsPayout(payment.bachsPayoutId);
    if (!payout) {
      return { payment, synced: false, gatewayStatus: null };
    }
    const payoutStatus = (payout.status || "").toLowerCase();
    if (payoutStatus === "completed" || payoutStatus === "paid") {
      const settled = await applyPayoutPaid({
        payoutId: payout.id,
        reference: payment.reference,
        fee: payout.fee,
        rawPayload: payout as unknown as Record<string, unknown>,
      });
      return {
        payment: settled || payment,
        synced: Boolean(settled),
        gatewayStatus: payoutStatus,
      };
    }
    if (payoutStatus === "failed" || payoutStatus === "rejected") {
      const reverted = await applyPayoutFailed({
        payoutId: payout.id,
        reference: payment.reference,
        reason: payout.failure_reason,
        rawPayload: payout as unknown as Record<string, unknown>,
      });
      return {
        payment: reverted || payment,
        synced: Boolean(reverted),
        gatewayStatus: payoutStatus,
      };
    }
    return { payment, synced: false, gatewayStatus: payoutStatus || null };
  }

  return { payment, synced: false, gatewayStatus: null };
}
