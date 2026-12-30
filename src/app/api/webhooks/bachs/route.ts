import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { paymentWebhookEvents } from "@/db/schema";
import { normalizeUserRole, resolveAuthSession } from "@/lib/auth-guard";
import {
  BachsWebhookError,
  verifyAndConstructBachsWebhookEvent,
} from "@/lib/bachs";
import {
  applyCollectionFailed,
  applyCollectionSucceeded,
  applyPayoutFailed,
  applyPayoutPaid,
  applyRefundFinalized,
} from "@/lib/payment-settlement";

interface GenericBachsWebhookEnvelope {
  id?: string;
  type?: string;
  event?: string;
  created_at?: string;
  organization_id?: string;
  data?: Record<string, unknown>;
}

function asString(val: unknown): string | null {
  return typeof val === "string" && val.trim() ? val.trim() : null;
}

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const requestedSimulation =
      req.headers.get("x-bachs-sandbox-simulate") === "true";

    // Sandbox simulation header is strictly restricted to authenticated Admins in non-production
    let allowSimulated = false;
    if (requestedSimulation && process.env.NODE_ENV !== "production") {
      const authCtx = await resolveAuthSession(req);
      if (authCtx && normalizeUserRole(authCtx.user.role) === "admin") {
        allowSimulated = true;
      }
    }

    let envelope: GenericBachsWebhookEnvelope;
    if (allowSimulated) {
      try {
        envelope = JSON.parse(rawBody) as GenericBachsWebhookEnvelope;
      } catch {
        return NextResponse.json(
          { error: "Malformed simulated webhook JSON payload" },
          { status: 400 }
        );
      }
    } else {
      try {
        const verifiedEvent = verifyAndConstructBachsWebhookEvent(
          rawBody,
          req.headers
        );
        envelope = verifiedEvent as unknown as GenericBachsWebhookEnvelope;
      } catch (err) {
        const message =
          err instanceof BachsWebhookError
            ? err.message
            : "Invalid Bachs.io webhook signature";
        return NextResponse.json({ error: message }, { status: 401 });
      }
    }

    const eventType = (envelope.type || envelope.event || "").trim().toLowerCase();
    const data =
      envelope.data && typeof envelope.data === "object"
        ? envelope.data
        : null;

    if (!eventType || !data) {
      return NextResponse.json(
        { error: "Webhook payload missing event type or data object" },
        { status: 400 }
      );
    }

    const metadata =
      data.metadata && typeof data.metadata === "object"
        ? (data.metadata as Record<string, unknown>)
        : {};

    const providerEventId =
      asString(envelope.id) ||
      `evt_hash_${crypto.createHash("sha256").update(rawBody).digest("hex").slice(0, 24)}`;

    // Idempotent webhook deduplication: check if this exact Bachs event was already processed
    const [existingEvent] = await db
      .select({ id: paymentWebhookEvents.id, status: paymentWebhookEvents.status })
      .from(paymentWebhookEvents)
      .where(eq(paymentWebhookEvents.providerEventId, providerEventId))
      .limit(1);

    if (existingEvent && existingEvent.status === "processed") {
      return NextResponse.json({
        received: true,
        event: eventType,
        eventId: providerEventId,
        idempotent: true,
      });
    }

    const reference =
      asString(data.reference) ||
      asString(metadata.reference) ||
      asString(metadata.order_reference);
    const checkoutSessionId =
      asString(data.checkout_id) ||
      asString(data.checkout_session_id) ||
      (eventType === "checkout.completed" ? asString(data.id) : null);
    const chargeId =
      asString(data.charge_id) ||
      asString(data.payment_id) ||
      (eventType.startsWith("collection.") || eventType.startsWith("charge.")
        ? asString(data.id)
        : null);
    const payoutId =
      asString(data.payout_id) ||
      (eventType.startsWith("payout.") || eventType.startsWith("transfer.")
        ? asString(data.id)
        : null);
    const refundId =
      asString(data.refund_id) ||
      (eventType.startsWith("refund.") ? asString(data.id) : null);
    const bookingId = asString(metadata.bookingId) || asString(metadata.booking_id);

    let matchedPaymentId: string | null = null;
    let eventStatus: "processed" | "ignored" | "failed" = "processed";
    let errorMessage: string | null = null;
    const responsePayload: Record<string, unknown> = {
      received: true,
      event: eventType,
      eventId: providerEventId,
    };

    try {
      // 1. Collection / Checkout Succeeded
      if (
        eventType === "collection.succeeded" ||
        eventType === "charge.success" ||
        eventType === "payment.successful" ||
        eventType === "checkout.completed"
      ) {
        // Per Bachs docs: checkout.completed also fires for free/unpaid checkouts -> verify payment_status!
        if (eventType === "checkout.completed") {
          const paymentStatus = (
            asString(data.payment_status) ||
            asString(data.status) ||
            ""
          ).toLowerCase();
          if (
            paymentStatus &&
            !["paid", "succeeded", "accepted", "completed"].includes(paymentStatus)
          ) {
            eventStatus = "ignored";
            responsePayload.ignored = true;
            responsePayload.reason = `checkout.completed with payment_status=${paymentStatus}`;
          }
        }

        if (eventStatus !== "ignored") {
          const outcome = await applyCollectionSucceeded({
            reference,
            checkoutSessionId,
            chargeId,
            bookingId,
            amount: (data.amount_paid ?? data.amount) as string | number | null,
            currency: asString(data.currency),
            paymentMethod:
              asString(data.payment_method_type) || asString(data.payment_method),
            gatewayFee: (data.fee ?? data.gateway_fee) as string | number | null,
            rawPayload: data,
          });

          if (outcome.kind === "not_found") {
            eventStatus = "ignored";
            errorMessage = "Payment reference/checkout_id not found";
            return NextResponse.json(
              { error: "Payment reference not found" },
              { status: 404 }
            );
          }
          if (outcome.kind === "amount_mismatch") {
            eventStatus = "failed";
            errorMessage = `Amount mismatch: expected ${outcome.expected}, got ${outcome.actual}`;
            return NextResponse.json(
              { error: "Webhook payment amount does not match expected amount" },
              { status: 400 }
            );
          }
          if (outcome.kind === "currency_mismatch") {
            eventStatus = "failed";
            errorMessage = `Currency mismatch: expected ${outcome.expected}, got ${outcome.actual}`;
            return NextResponse.json(
              { error: "Webhook payment currency does not match expected currency" },
              { status: 400 }
            );
          }

          matchedPaymentId = outcome.payment.id;
          if (outcome.kind === "idempotent") {
            responsePayload.idempotent = true;
          } else if (outcome.kind === "late_payment_refunded") {
            responsePayload.latePaymentRefunded = true;
          }
        }
      }
      // 2. Collection Failed
      else if (
        eventType === "collection.failed" ||
        eventType === "charge.failed" ||
        eventType === "payment.failed"
      ) {
        const failed = await applyCollectionFailed({
          reference,
          checkoutSessionId,
          rawPayload: data,
        });
        matchedPaymentId = failed?.id ?? null;
      }
      // 3. Artisan Payout Paid
      else if (
        eventType === "payout.paid" ||
        eventType === "payout.completed" ||
        eventType === "payout.settled" ||
        eventType === "transfer.success"
      ) {
        const settled = await applyPayoutPaid({
          payoutId,
          reference,
          fee: (data.fee ?? data.payout_fee) as string | number | null,
          rawPayload: data,
        });
        matchedPaymentId = settled?.id ?? null;
      }
      // 4. Artisan Payout Failed (safely revert settling -> escrowed so funds are never lost!)
      else if (eventType === "payout.failed" || eventType === "transfer.failed") {
        const reverted = await applyPayoutFailed({
          payoutId,
          reference,
          reason:
            asString(data.failure_reason) ||
            asString(data.reason) ||
            "Bank payout failed",
          rawPayload: data,
        });
        matchedPaymentId = reverted?.id ?? null;
        responsePayload.revertedToEscrow = Boolean(reverted);
      }
      // 5. Refund Paid / Failed
      else if (eventType === "refund.paid" || eventType === "refund.succeeded") {
        const refunded = await applyRefundFinalized({
          refundId,
          chargeId,
          reference,
          succeeded: true,
          reason: asString(data.reason),
          rawPayload: data,
        });
        matchedPaymentId = refunded?.id ?? null;
      } else if (eventType === "refund.failed") {
        const flagged = await applyRefundFinalized({
          refundId,
          chargeId,
          reference,
          succeeded: false,
          reason: asString(data.failure_reason) || asString(data.reason),
          rawPayload: data,
        });
        matchedPaymentId = flagged?.id ?? null;
      } else {
        eventStatus = "ignored";
        responsePayload.ignored = true;
      }
    } finally {
      await db
        .insert(paymentWebhookEvents)
        .values({
          id: `whk_${crypto.randomUUID().slice(0, 14)}`,
          providerEventId,
          eventType,
          reference,
          paymentId: matchedPaymentId,
          status: eventStatus,
          errorMessage,
          payload: envelope as unknown as Record<string, unknown>,
        })
        .onConflictDoNothing({ target: paymentWebhookEvents.providerEventId })
        .catch(() => {});
    }

    return NextResponse.json(responsePayload);
  } catch (error) {
    console.error("Bachs webhook error:", error);
    return NextResponse.json(
      { error: "Webhook processing failed" },
      { status: 500 }
    );
  }
}
