import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env" });

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { eq } from "drizzle-orm";

async function runPaymentVerification() {
  const { db, getTxPool } = await import("./index");
  const { ledgerEntries, payments } = await import("./schema");
  const {
    calculateMarketplaceSplit,
    getBachsConfigStatus,
    parseBachsAmount,
    toBachsAmountString,
    verifyAndConstructBachsWebhookEvent,
  } = await import("../lib/bachs");
  const {
    applyCollectionSucceeded,
    applyPayoutFailed,
    applyPayoutPaid,
    applyRefundFinalized,
  } = await import("../lib/payment-settlement");

  console.log("=== VERIFYING SKILLED4U PAYMENT & BACHS.IO ENGINE ===\n");

  const config = getBachsConfigStatus();
  console.log("1. Bachs Config Status:", config);

  // 2. Amount & Split Math
  console.log("2. Verifying 90/10 split & decimal string serialization...");
  assert.equal(toBachsAmountString(16500), "16500.00");
  assert.equal(parseBachsAmount("16500.00"), 16500);
  const split = calculateMarketplaceSplit(16500, 10);
  assert.equal(split.platformFee, 1650);
  assert.equal(split.artisanPayout, 14850);
  assert.equal(split.platformFee + split.artisanPayout, 16500);

  // 3. Cryptographic X-Bachs-Signature-V2 verification (including rotation & replay protection)
  console.log("3. Verifying X-Bachs-Signature-V2 HMAC, multi-sig rotation, and replay defense...");
  const prevSecret = process.env.BACHS_WEBHOOK_SECRET;
  const testSecret = "whsec_verify_test_secret_0123456789abcdef";
  process.env.BACHS_WEBHOOK_SECRET = testSecret;
  try {
    const nowTs = Math.floor(Date.now() / 1000);
    const sampleBody = JSON.stringify({
      id: "evt_test_sig_001",
      type: "collection.succeeded",
      created_at: new Date().toISOString(),
      organization_id: "acct_test",
      data: {
        id: "col_123",
        checkout_id: "chk_123",
        amount: "16500.00",
        currency: "NGN",
        status: "succeeded",
      },
    });
    const validSig = crypto
      .createHmac("sha256", testSecret)
      .update(`${nowTs}.${sampleBody}`, "utf8")
      .digest("hex");

    // Single valid signature
    const evt1 = verifyAndConstructBachsWebhookEvent(sampleBody, {
      "X-Bachs-Signature-V2": `t=${nowTs},v1=${validSig}`,
    });
    assert.equal(evt1.type, "collection.succeeded");

    // Multi-signature rotation (invalid old sig + valid new sig)
    const fakeOldSig = "0".repeat(64);
    const evt2 = verifyAndConstructBachsWebhookEvent(sampleBody, {
      "X-Bachs-Signature-V2": `t=${nowTs},v1=${fakeOldSig},v1=${validSig}`,
    });
    assert.equal(evt2.id, "evt_test_sig_001");

    // Tampered body must reject
    assert.throws(() => {
      verifyAndConstructBachsWebhookEvent(sampleBody + " ", {
        "X-Bachs-Signature-V2": `t=${nowTs},v1=${validSig}`,
      });
    }, /signature does not match/i);

    // Replay attack (>5 mins stale) must reject
    const staleTs = nowTs - 600;
    const staleSig = crypto
      .createHmac("sha256", testSecret)
      .update(`${staleTs}.${sampleBody}`, "utf8")
      .digest("hex");
    assert.throws(() => {
      verifyAndConstructBachsWebhookEvent(sampleBody, {
        "X-Bachs-Signature-V2": `t=${staleTs},v1=${staleSig}`,
      });
    }, /tolerance/i);
  } finally {
    process.env.BACHS_WEBHOOK_SECRET = prevSecret;
  }

  // 4. End-to-End DB Escrow Lifecycle + Double-Entry Ledger Verification
  console.log("4. Verifying DB escrow state machine, idempotency, payout failure recovery, & ledger...");
  const testPayId = `pay_verify_${crypto.randomBytes(5).toString("hex")}`;
  const testRef = `BCHS-TEST-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
  const testCheckoutId = `chk_test_${crypto.randomBytes(5).toString("hex")}`;
  const testPayoutId = `po_test_${crypto.randomBytes(5).toString("hex")}`;
  const testRefundPayId = `pay_ref_verify_${crypto.randomBytes(5).toString("hex")}`;
  const testRefundRef = `BCHS-REF-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

  try {
    // 4a. Insert initialized payment
    await db.insert(payments).values({
      id: testPayId,
      reference: testRef,
      bachsTransactionId: testCheckoutId,
      bachsCheckoutSessionId: testCheckoutId,
      bookingId: null,
      clientName: "Verify Test Customer",
      clientEmail: "verify-pay@skilled4u.test",
      artisanId: null,
      artisanName: "Verify Test Artisan",
      amount: 20000,
      platformFee: 2000,
      artisanPayout: 18000,
      currency: "NGN",
      paymentMethod: "card",
      status: "initialized",
      escrowStatus: "pending",
    });

    // 4b. Apply collection.succeeded (matches by checkoutSessionId & decimal string amount)
    const funded = await applyCollectionSucceeded({
      checkoutSessionId: testCheckoutId,
      chargeId: "col_verify_999",
      amount: "20000.00",
      currency: "NGN",
      paymentMethod: "NGN_CARD",
      gatewayFee: "300.00",
    });
    assert.equal(funded.kind, "escrowed");
    assert.equal(funded.payment.status, "escrowed");
    assert.equal(funded.payment.escrowStatus, "held");
    assert.equal(funded.payment.bachsChargeId, "col_verify_999");

    // 4c. Duplicate delivery must be idempotent
    const dup = await applyCollectionSucceeded({
      checkoutSessionId: testCheckoutId,
      chargeId: "col_verify_999",
      amount: "20000.00",
      currency: "NGN",
    });
    assert.equal(dup.kind, "idempotent");

    // 4d. Simulate payout settling -> payout.failed -> safely reverts to escrowed/held
    await db
      .update(payments)
      .set({ status: "settling", bachsPayoutId: testPayoutId })
      .where(eq(payments.id, testPayId));

    const reverted = await applyPayoutFailed({
      payoutId: testPayoutId,
      reason: "NIP bank timeout",
    });
    assert.ok(reverted);
    assert.equal(reverted.status, "escrowed");
    assert.equal(reverted.escrowStatus, "held");
    assert.equal(reverted.payoutFailureReason, "NIP bank timeout");

    // 4e. Retry payout -> payout.paid -> settled/released + balanced ledger entries
    await db
      .update(payments)
      .set({ status: "settling", bachsPayoutId: testPayoutId })
      .where(eq(payments.id, testPayId));

    const settled = await applyPayoutPaid({
      payoutId: testPayoutId,
      fee: "50.00",
    });
    assert.ok(settled);
    assert.equal(settled.status, "settled");
    assert.equal(settled.escrowStatus, "released");
    assert.equal(settled.payoutFailureReason, null);

    const ledgerRows = await db
      .select()
      .from(ledgerEntries)
      .where(eq(ledgerEntries.paymentId, testPayId));

    const escrowCredits = ledgerRows
      .filter((r) => r.account === "escrow_liability" && r.direction === "credit")
      .reduce((s, r) => s + r.amount, 0);
    const escrowDebits = ledgerRows
      .filter((r) => r.account === "escrow_liability" && r.direction === "debit")
      .reduce((s, r) => s + r.amount, 0);
    const platformRev = ledgerRows
      .filter((r) => r.account === "platform_revenue" && r.direction === "credit")
      .reduce((s, r) => s + r.amount, 0);
    const artisanPay = ledgerRows
      .filter((r) => r.account === "artisan_payable" && r.direction === "credit")
      .reduce((s, r) => s + r.amount, 0);

    assert.equal(escrowCredits, 20000);
    assert.equal(escrowDebits, 20000);
    assert.equal(platformRev, 2000);
    assert.equal(artisanPay, 18000);
    assert.equal(platformRev + artisanPay, escrowDebits);

    // 4f. Refund lifecycle verification
    await db.insert(payments).values({
      id: testRefundPayId,
      reference: testRefundRef,
      bachsChargeId: "col_ref_verify_111",
      bachsRefundId: "ref_verify_111",
      bookingId: null,
      clientName: "Verify Refund Customer",
      clientEmail: "verify-refund@skilled4u.test",
      artisanId: null,
      artisanName: "Verify Test Artisan",
      amount: 15000,
      platformFee: 1500,
      artisanPayout: 13500,
      currency: "NGN",
      paymentMethod: "card",
      status: "refund_pending",
      escrowStatus: "refunded",
    });

    const refunded = await applyRefundFinalized({
      refundId: "ref_verify_111",
      succeeded: true,
      reason: "Test booking cancellation",
    });
    assert.ok(refunded);
    assert.equal(refunded.status, "refunded");
    assert.ok(refunded.refundedAt);
  } finally {
    // Clean up test rows (cascades to ledger_entries)
    await db.delete(payments).where(eq(payments.id, testPayId));
    await db.delete(payments).where(eq(payments.id, testRefundPayId));
  }

  console.log("\nALL PAYMENT & BACHS.IO VERIFICATION CHECKS PASSED!");

  try {
    await getTxPool().end();
  } catch {
    // ignore
  }
}

runPaymentVerification().catch((err) => {
  console.error("Payment verification FAILED:", err);
  process.exit(1);
});
