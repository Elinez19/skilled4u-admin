import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { payments } from "@/db/schema";
import { getBachsRuntimeMode } from "@/lib/bachs";
import {
  applyCollectionFailed,
  applyCollectionSucceeded,
} from "@/lib/payment-settlement";

const sandboxActionSchema = z.object({
  reference: z.string().trim().min(1),
  action: z.enum(["succeed", "cancel"]),
});

/**
 * POST /api/v1/payments/sandbox-complete
 * Strictly non-production dev helper backing `/checkout/sandbox` when BACHS_SECRET_KEY
 * is not configured locally. Disabled in production and whenever real Bachs keys are active.
 */
export async function POST(req: NextRequest) {
  if (
    process.env.NODE_ENV === "production" ||
    getBachsRuntimeMode() !== "mock_sandbox"
  ) {
    return NextResponse.json(
      { error: "Sandbox checkout completion is disabled in this environment." },
      { status: 403 }
    );
  }

  const rawBody = await req.json().catch(() => ({}));
  const parsed = sandboxActionSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "reference and action ('succeed' | 'cancel') are required" },
      { status: 400 }
    );
  }

  const { reference, action } = parsed.data;
  const [payment] = await db
    .select()
    .from(payments)
    .where(eq(payments.reference, reference))
    .limit(1);

  if (!payment) {
    return NextResponse.json(
      { error: "Payment reference not found" },
      { status: 404 }
    );
  }

  if (action === "cancel") {
    await applyCollectionFailed({
      reference: payment.reference,
      checkoutSessionId: payment.bachsCheckoutSessionId,
      rawPayload: { sandboxCancelledAt: new Date().toISOString() },
    });
    return NextResponse.json({ ok: true, status: "cancelled" });
  }

  const outcome = await applyCollectionSucceeded({
    reference: payment.reference,
    checkoutSessionId: payment.bachsCheckoutSessionId,
    chargeId: `chg_mock_${Date.now()}`,
    bookingId: payment.bookingId,
    amount: payment.amount,
    currency: payment.currency,
    paymentMethod: payment.paymentMethod,
    rawPayload: { sandboxCompletedAt: new Date().toISOString() },
  });

  if (outcome.kind === "not_found") {
    return NextResponse.json(
      { error: "Payment record not found" },
      { status: 404 }
    );
  }

  return NextResponse.json({
    ok: true,
    status: outcome.kind === "late_payment_refunded" ? "refunded" : "escrowed",
  });
}
