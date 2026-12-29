import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { bookings } from "./bookings";
import { artisans } from "./artisans";

export const payments = pgTable(
  "payments",
  {
    id: text("id").primaryKey(),
    reference: text("reference").notNull().unique(),
    bachsTransactionId: text("bachs_transaction_id"),
    bachsCheckoutSessionId: text("bachs_checkout_session_id"),
    bachsChargeId: text("bachs_charge_id"),
    bachsPayoutId: text("bachs_payout_id"),
    bachsRefundId: text("bachs_refund_id"),
    bookingId: text("booking_id").references(() => bookings.id, {
      onDelete: "set null",
    }),
    clientName: text("client_name").notNull(),
    clientEmail: text("client_email").notNull(),
    artisanId: text("artisan_id").references(() => artisans.id, {
      onDelete: "set null",
    }),
    artisanName: text("artisan_name").notNull(),
    amount: integer("amount").notNull(),
    platformFee: integer("platform_fee").notNull().default(0),
    artisanPayout: integer("artisan_payout").notNull().default(0),
    gatewayFee: integer("gateway_fee").notNull().default(0),
    currency: text("currency").notNull().default("NGN"), // "NGN" | "USD" | "GHS" | "KES" | "USDT"
    paymentMethod: text("payment_method").notNull().default("card"), // "card" | "bank_transfer" | "mobile_money" | "usdt"
    status: text("status").notNull().default("initialized"), // "initialized" | "escrowed" | "settling" | "settled" | "failed" | "refund_pending" | "refunded"
    escrowStatus: text("escrow_status").notNull().default("pending"), // "pending" | "held" | "released" | "refunded"
    checkoutUrl: text("checkout_url"),
    payoutFailureReason: text("payout_failure_reason"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}),
    paidAt: timestamp("paid_at"),
    releasedAt: timestamp("released_at"),
    refundedAt: timestamp("refunded_at"),
    autoReleaseAt: timestamp("auto_release_at", { withTimezone: true }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    index("payments_booking_id_idx").on(table.bookingId),
    index("payments_artisan_id_idx").on(table.artisanId),
    index("payments_client_email_idx").on(table.clientEmail),
    index("payments_status_idx").on(table.status),
    index("payments_escrow_status_idx").on(table.escrowStatus),
    index("payments_bachs_tx_id_idx").on(table.bachsTransactionId),
    index("payments_bachs_checkout_id_idx").on(table.bachsCheckoutSessionId),
    index("payments_bachs_payout_id_idx").on(table.bachsPayoutId),
    index("payments_auto_release_at_idx").on(table.autoReleaseAt),
    index("payments_created_at_idx").on(table.createdAt),
  ]
);

export const paymentWebhookEvents = pgTable(
  "payment_webhook_events",
  {
    id: text("id").primaryKey(),
    providerEventId: text("provider_event_id").notNull().unique(),
    eventType: text("event_type").notNull(),
    reference: text("reference"),
    paymentId: text("payment_id").references(() => payments.id, {
      onDelete: "set null",
    }),
    status: text("status").notNull().default("processed"), // "processed" | "ignored" | "failed"
    errorMessage: text("error_message"),
    payload: jsonb("payload").$type<Record<string, unknown>>().default({}),
    processedAt: timestamp("processed_at").notNull().defaultNow(),
  },
  (table) => [
    index("payment_webhook_events_type_idx").on(table.eventType),
    index("payment_webhook_events_payment_id_idx").on(table.paymentId),
    index("payment_webhook_events_processed_at_idx").on(table.processedAt),
  ]
);

export type LedgerAccount =
  | "escrow_liability"
  | "platform_revenue"
  | "artisan_payable"
  | "gateway_fee"
  | "refund_outflow";

export const ledgerEntries = pgTable(
  "ledger_entries",
  {
    id: text("id").primaryKey(),
    paymentId: text("payment_id").references(() => payments.id, {
      onDelete: "cascade",
    }),
    bookingId: text("booking_id").references(() => bookings.id, {
      onDelete: "set null",
    }),
    account: text("account").$type<LedgerAccount>().notNull(),
    direction: text("direction").$type<"debit" | "credit">().notNull(),
    amount: integer("amount").notNull(),
    currency: text("currency").notNull().default("NGN"),
    description: text("description").notNull(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    index("ledger_entries_payment_id_idx").on(table.paymentId),
    index("ledger_entries_booking_id_idx").on(table.bookingId),
    index("ledger_entries_account_idx").on(table.account),
    index("ledger_entries_created_at_idx").on(table.createdAt),
  ]
);

export type PaymentRow = typeof payments.$inferSelect;
export type NewPaymentRow = typeof payments.$inferInsert;
export type PaymentWebhookEventRow = typeof paymentWebhookEvents.$inferSelect;
export type LedgerEntryRow = typeof ledgerEntries.$inferSelect;
