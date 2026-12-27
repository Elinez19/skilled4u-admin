import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray, notInArray } from "drizzle-orm";
import { normalizeUserRole, resolveAuthSession } from "@/lib/auth-guard";
import { verifyBachsWebhookSignature } from "@/lib/bachs";
import { db } from "@/db";
import { payments, bookings } from "@/db/schema";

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
      const [paymentRecord] = await db
        .select()
        .from(payments)
        .where(eq(payments.reference, rawReference))
        .limit(1);

      if (!paymentRecord) {
        return NextResponse.json(
          { error: "Payment reference not found" },
          { status: 404 }
        );
      }

      // Idempotency guard: never regress an already escrowed, settling, settled, or refunded payment
      if (
        paymentRecord.status === "escrowed" ||
        paymentRecord.status === "settling" ||
        paymentRecord.status === "settled" ||
        paymentRecord.status === "refunded"
      ) {
        return NextResponse.json({
          received: true,
          event,
          idempotent: true,
        });
      }

      // Verify webhook amount & currency against stored payment record
      if (
        data.amount !== undefined &&
        Number(data.amount) !== paymentRecord.amount
      ) {
        return NextResponse.json(
          { error: "Webhook payment amount does not match expected amount" },
          { status: 400 }
        );
      }

      if (
        typeof data.currency === "string" &&
        data.currency.trim().toUpperCase() !==
          paymentRecord.currency.trim().toUpperCase()
      ) {
        return NextResponse.json(
          { error: "Webhook payment currency does not match expected currency" },
          { status: 400 }
        );
      }

      const [updatedPayment] = await db
        .update(payments)
        .set({
          status: "escrowed",
          escrowStatus: "held",
          bachsTransactionId:
            data.id || paymentRecord.bachsTransactionId || `bch_tx_${Date.now()}`,
          paidAt: new Date(),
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
        return NextResponse.json({
          received: true,
          event,
          idempotent: true,
        });
      }

      const bookingId =
        paymentRecord.bookingId ||
        (typeof data.metadata?.bookingId === "string"
          ? data.metadata.bookingId
          : undefined);

      if (bookingId) {
        // Never regress completed or cancelled bookings back to accepted
        await db
          .update(bookings)
          .set({
            status: "accepted",
            paymentStatus: "escrowed",
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(bookings.id, bookingId),
              notInArray(bookings.status, ["completed", "cancelled"])
            )
          );
      }
    } else if (event === "transfer.success" || event === "payout.settled") {
      // Payout initiation submits `${payment.reference}-PAYOUT`; match both formats
      const baseReference = normalizePayoutReference(rawReference);

      const [updatedPayout] = await db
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
        await db
          .update(bookings)
          .set({
            status: "completed",
            paymentStatus: "released",
            updatedAt: new Date(),
          })
          .where(eq(bookings.id, updatedPayout.bookingId));
      }
    } else if (event === "charge.failed" || event === "payment.failed") {
      // Only mark failed if payment has not already been escrowed or settled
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
