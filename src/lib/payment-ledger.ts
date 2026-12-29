import crypto from "node:crypto";
import type { DbTransaction } from "@/db";
import { db } from "@/db";
import { ledgerEntries, type LedgerAccount } from "@/db/schema";

export interface LedgerEntryInput {
  paymentId: string;
  bookingId: string | null;
  account: LedgerAccount;
  direction: "debit" | "credit";
  amount: number;
  currency?: string;
  description: string;
  idempotencyKey: string;
}

/**
 * Idempotently writes append-only financial ledger entries.
 * Safe to invoke multiple times from webhooks, active verify endpoints, or reconciliation jobs.
 */
export async function recordLedgerEntries(
  executor: DbTransaction | typeof db,
  entries: LedgerEntryInput[]
): Promise<void> {
  const validEntries = entries.filter(
    (entry) => Number.isFinite(entry.amount) && entry.amount > 0
  );
  if (validEntries.length === 0) return;

  await executor
    .insert(ledgerEntries)
    .values(
      validEntries.map((entry) => ({
        id: `led_${crypto.randomUUID().slice(0, 14)}`,
        paymentId: entry.paymentId,
        bookingId: entry.bookingId,
        account: entry.account,
        direction: entry.direction,
        amount: Math.round(entry.amount),
        currency: entry.currency || "NGN",
        description: entry.description,
        idempotencyKey: entry.idempotencyKey,
      }))
    )
    .onConflictDoNothing({ target: ledgerEntries.idempotencyKey });
}

export async function recordEscrowFundedLedger(
  executor: DbTransaction | typeof db,
  params: {
    paymentId: string;
    bookingId: string | null;
    reference: string;
    amount: number;
    currency: string;
    gatewayFee?: number;
  }
): Promise<void> {
  const entries: LedgerEntryInput[] = [
    {
      paymentId: params.paymentId,
      bookingId: params.bookingId,
      account: "escrow_liability",
      direction: "credit",
      amount: params.amount,
      currency: params.currency,
      description: `Customer escrow deposit collected (${params.reference})`,
      idempotencyKey: `escrow_funded:${params.paymentId}:escrow_liability`,
    },
  ];

  if (params.gatewayFee && params.gatewayFee > 0) {
    entries.push({
      paymentId: params.paymentId,
      bookingId: params.bookingId,
      account: "gateway_fee",
      direction: "debit",
      amount: params.gatewayFee,
      currency: params.currency,
      description: `Bachs.io collection gateway fee (${params.reference})`,
      idempotencyKey: `escrow_funded:${params.paymentId}:gateway_fee`,
    });
  }

  await recordLedgerEntries(executor, entries);
}

export async function recordEscrowSettledLedger(
  executor: DbTransaction | typeof db,
  params: {
    paymentId: string;
    bookingId: string | null;
    reference: string;
    amount: number;
    platformFee: number;
    artisanPayout: number;
    currency: string;
    payoutFee?: number;
  }
): Promise<void> {
  const entries: LedgerEntryInput[] = [
    {
      paymentId: params.paymentId,
      bookingId: params.bookingId,
      account: "escrow_liability",
      direction: "debit",
      amount: params.amount,
      currency: params.currency,
      description: `Escrow released for settlement (${params.reference})`,
      idempotencyKey: `escrow_settled:${params.paymentId}:escrow_liability`,
    },
    {
      paymentId: params.paymentId,
      bookingId: params.bookingId,
      account: "artisan_payable",
      direction: "credit",
      amount: params.artisanPayout,
      currency: params.currency,
      description: `Artisan 90% bank payout settled (${params.reference})`,
      idempotencyKey: `escrow_settled:${params.paymentId}:artisan_payable`,
    },
    {
      paymentId: params.paymentId,
      bookingId: params.bookingId,
      account: "platform_revenue",
      direction: "credit",
      amount: params.platformFee,
      currency: params.currency,
      description: `Skilled4U platform commission earned (${params.reference})`,
      idempotencyKey: `escrow_settled:${params.paymentId}:platform_revenue`,
    },
  ];

  if (params.payoutFee && params.payoutFee > 0) {
    entries.push({
      paymentId: params.paymentId,
      bookingId: params.bookingId,
      account: "gateway_fee",
      direction: "debit",
      amount: params.payoutFee,
      currency: params.currency,
      description: `Bachs.io NIP payout transfer fee (${params.reference})`,
      idempotencyKey: `escrow_settled:${params.paymentId}:payout_fee`,
    });
  }

  await recordLedgerEntries(executor, entries);
}

export async function recordEscrowRefundedLedger(
  executor: DbTransaction | typeof db,
  params: {
    paymentId: string;
    bookingId: string | null;
    reference: string;
    amount: number;
    currency: string;
    reason: string;
  }
): Promise<void> {
  await recordLedgerEntries(executor, [
    {
      paymentId: params.paymentId,
      bookingId: params.bookingId,
      account: "escrow_liability",
      direction: "debit",
      amount: params.amount,
      currency: params.currency,
      description: `Escrow reversed for refund: ${params.reason} (${params.reference})`,
      idempotencyKey: `escrow_refunded:${params.paymentId}:escrow_liability`,
    },
    {
      paymentId: params.paymentId,
      bookingId: params.bookingId,
      account: "refund_outflow",
      direction: "credit",
      amount: params.amount,
      currency: params.currency,
      description: `Customer refund disbursed: ${params.reason} (${params.reference})`,
      idempotencyKey: `escrow_refunded:${params.paymentId}:refund_outflow`,
    },
  ]);
}
