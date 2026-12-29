import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, withTransaction } from "@/db";
import { bookings, payments } from "@/db/schema";
import { normalizeUserRole, resolveAuthSession } from "@/lib/auth-guard";
import { verifyBachsWebhookSignature } from "@/lib/bachs";
import { EXPRESS_OFFER_TTL_MINUTES } from "@/lib/booking-lifecycle";
import { notifyBookingLifecycleEvent } from "@/lib/notifications";

interface BachsWebhookPayload {
  event?: string;
  data?: {
    id?: string;
    reference?: string;
    amount?: number;
    currency?: string;
    metadata?: {
      bookingId?: string;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
}

function normalizePayoutReference(rawReference: string): string {
  return rawReference.endsWith("-PAYOUT")
    ? rawReference.slice(0, -"-PAYOUT".length)
    : rawReference;
}

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const signature = req.headers.get("x-bachs-signature");
    const requestedSimulation =
      req.headers.get("x-bachs-sandbox-simulate") === "true";

    // Sandbox simulation header is only permitted when triggered by an authenticated Admin in non-production
    let allowSimulated = false;
    if (requestedSimulation && process.env.NODE_ENV !== "production") {
      const authCtx = await resolveAuthSession(req);
      if (authCtx && normalizeUserRole(authCtx.user.role) === "admin") {
        allowSimulated = true;
      }
    }

    if (!allowSimulated && !verifyBachsWebhookSignature(rawBody, signature)) {
      return NextResponse.json(
        { error: "Invalid Bachs.io webhook signature" },
        { status: 401 }
      );
    }

    let payload: BachsWebhookPayload;
    try {
      payload = JSON.parse(rawBody) as BachsWebhookPayload;
    } catch {
      return NextResponse.json(
        { error: "Malformed webhook JSON payload" },
        { status: 400 }
      );
    }

    const event = payload?.event;
    const data = payload?.data;
    const rawReference =
      typeof data?.reference === "string" ? data.reference.trim() : "";

    if (!event || !data || !rawReference) {
      return NextResponse.json(
        { error: "Webhook payload missing event or payment reference" },
        { status: 400 }
      );
    }

    if (event === "charge.success" || event === "payment.successful") {
      let lateRefundNotify: {
        bookingId: string;
        bookingCode: string;
        serviceTitle: string;
        clientUserId: string | null;
        clientName: string;
        artisanName: string;
        amount: number;
      } | null = null;

      const outcome = await withTransaction(async (tx) => {
        const [paymentRecord] = await tx
          .select()
          .from(payments)
          .where(eq(payments.reference, rawReference))
          .for("update")
          .limit(1);

        if (!paymentRecord) {
          return { kind: "not_found" as const };
        }

        // Idempotency guard: never regress an already escrowed, settling, settled, or refunded payment
        if (
          paymentRecord.status === "escrowed" ||
          paymentRecord.status === "settling" ||
          paymentRecord.status === "settled" ||
          paymentRecord.status === "refunded"
        ) {
          return { kind: "idempotent" as const };
        }

        if (
          data.amount !== undefined &&
          Number(data.amount) !== paymentRecord.amount
        ) {
          return { kind: "amount_mismatch" as const };
        }

        if (
          typeof data.currency === "string" &&
          data.currency.trim().toUpperCase() !==
            paymentRecord.currency.trim().toUpperCase()
        ) {
          return { kind: "currency_mismatch" as const };
        }

        const bookingId =
          paymentRecord.bookingId ||
          (typeof data.metadata?.bookingId === "string"
            ? data.metadata.bookingId
            : undefined);

        const now = new Date();
        let linkedBooking = null;
        if (bookingId) {
          const [foundBooking] = await tx
            .select()
            .from(bookings)
            .where(eq(bookings.id, bookingId))
            .for("update")
            .limit(1);
          linkedBooking = foundBooking ?? null;
        }

        // CRITICAL EDGE CASE: Late webhook arriving AFTER booking was already cancelled or expired!
        // Never resurrect a dead booking or trap funds — immediately queue refund.
        if (
          linkedBooking &&
          (linkedBooking.status === "cancelled" ||
            linkedBooking.status === "expired")
        ) {
          await tx
            .update(payments)
            .set({
              status: "refunded",
              escrowStatus: "refunded",
              bachsTransactionId:
                data.id ||
                paymentRecord.bachsTransactionId ||
                `bch_tx_${Date.now()}`,
              paidAt: now,
              metadata: {
                ...(data as Record<string, unknown>),
                latePaymentRefundRequired: true,
                latePaymentDetectedAt: now.toISOString(),
                bookingStatusAtWebhook: linkedBooking.status,
              },
            })
            .where(eq(payments.id, paymentRecord.id));

          await tx
            .update(bookings)
            .set({
              paymentStatus: "refunded",
              updatedAt: now,
              version: sql`${bookings.version} + 1`,
            })
            .where(eq(bookings.id, linkedBooking.id));

          lateRefundNotify = {
            bookingId: linkedBooking.id,
            bookingCode: linkedBooking.bookingCode,
            serviceTitle: linkedBooking.serviceTitle,
            clientUserId: linkedBooking.clientId,
            clientName: linkedBooking.clientName,
            artisanName: linkedBooking.artisanName,
            amount: paymentRecord.amount,
          };

          return { kind: "late_payment_refunded" as const };
        }

        // Normal escrow funding: mark payment escrowed & held
        const [updatedPayment] = await tx
          .update(payments)
          .set({
            status: "escrowed",
            escrowStatus: "held",
            bachsTransactionId:
              data.id ||
              paymentRecord.bachsTransactionId ||
              `bch_tx_${Date.now()}`,
            paidAt: now,
            metadata: data,
          })
          .where(
            and(
              eq(payments.id, paymentRecord.id),
              inArray(payments.status, ["initialized", "pending"])
            )
          )
          .returning();

        if (!updatedPayment) {
          return { kind: "idempotent" as const };
        }

        if (linkedBooking) {
          // NEVER force bookings.status = "accepted" without artisan consent, and NEVER regress in_progress/disputed!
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

        return { kind: "escrowed" as const };
      });

      if (outcome.kind === "not_found") {
        return NextResponse.json(
          { error: "Payment reference not found" },
          { status: 404 }
        );
      }
      if (outcome.kind === "amount_mismatch") {
        return NextResponse.json(
          { error: "Webhook payment amount does not match expected amount" },
          { status: 400 }
        );
      }
      if (outcome.kind === "currency_mismatch") {
        return NextResponse.json(
          { error: "Webhook payment currency does not match expected currency" },
          { status: 400 }
        );
      }
      if (outcome.kind === "idempotent") {
        return NextResponse.json({ received: true, event, idempotent: true });
      }
      if (outcome.kind === "late_payment_refunded" && lateRefundNotify) {
        const info = lateRefundNotify as {
          bookingId: string;
          bookingCode: string;
          serviceTitle: string;
          clientUserId: string | null;
          clientName: string;
          artisanName: string;
          amount: number;
        };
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
        return NextResponse.json({
          received: true,
          event,
          latePaymentRefunded: true,
        });
      }
    } else if (event === "transfer.success" || event === "payout.settled") {
      const baseReference = normalizePayoutReference(rawReference);

      await withTransaction(async (tx) => {
        const [updatedPayout] = await tx
          .update(payments)
          .set({
            status: "settled",
            escrowStatus: "released",
            releasedAt: new Date(),
          })
          .where(
            and(
              inArray(payments.reference, [rawReference, baseReference]),
              inArray(payments.status, ["escrowed", "settling"])
            )
          )
          .returning();

        if (updatedPayout?.bookingId) {
          const [linkedBooking] = await tx
            .select()
            .from(bookings)
            .where(eq(bookings.id, updatedPayout.bookingId))
            .for("update")
            .limit(1);

          if (linkedBooking) {
            // Preserve disputed/cancelled status if already flagged; only update paymentStatus
            await tx
              .update(bookings)
              .set({
                ...(linkedBooking.status !== "disputed" &&
                linkedBooking.status !== "cancelled"
                  ? { status: "completed", completedAt: linkedBooking.completedAt ?? new Date() }
                  : {}),
                paymentStatus: "released",
                updatedAt: new Date(),
                version: sql`${bookings.version} + 1`,
              })
              .where(eq(bookings.id, linkedBooking.id));
          }
        }
      });
    } else if (event === "charge.failed" || event === "payment.failed") {
      await db
        .update(payments)
        .set({
          status: "failed",
          metadata: data,
        })
        .where(
          and(
            eq(payments.reference, rawReference),
            inArray(payments.status, ["initialized", "pending"])
          )
        );
    }

    return NextResponse.json({ received: true, event });
  } catch (error) {
    console.error("Bachs webhook error:", error);
    return NextResponse.json(
      { error: "Webhook processing failed" },
      { status: 500 }
    );
  }
}
