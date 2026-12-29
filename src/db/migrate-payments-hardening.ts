import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env" });

import { sql } from "drizzle-orm";

async function migratePaymentsHardening() {
  const { db, getTxPool } = await import("./index");

  console.log("=== MIGRATING PAYMENTS, BACHS.IO & LEDGER HARDENING SCHEMA ===\n");

  console.log("1. Adding bank code & Bachs payout destination columns to artisans...");
  await db.execute(sql`
    ALTER TABLE artisans
      ADD COLUMN IF NOT EXISTS bank_code TEXT,
      ADD COLUMN IF NOT EXISTS bank_account_verified_name TEXT,
      ADD COLUMN IF NOT EXISTS bachs_payout_destination_id TEXT
  `);

  console.log("2. Adding Bachs.io session/charge/payout/refund & auto-release columns to payments...");
  await db.execute(sql`
    ALTER TABLE payments
      ADD COLUMN IF NOT EXISTS bachs_checkout_session_id TEXT,
      ADD COLUMN IF NOT EXISTS bachs_charge_id TEXT,
      ADD COLUMN IF NOT EXISTS bachs_payout_id TEXT,
      ADD COLUMN IF NOT EXISTS bachs_refund_id TEXT,
      ADD COLUMN IF NOT EXISTS gateway_fee INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS payout_failure_reason TEXT,
      ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMP,
      ADD COLUMN IF NOT EXISTS auto_release_at TIMESTAMPTZ
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS payments_bachs_checkout_id_idx
      ON payments (bachs_checkout_session_id)
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS payments_bachs_payout_id_idx
      ON payments (bachs_payout_id)
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS payments_auto_release_at_idx
      ON payments (auto_release_at)
  `);

  console.log("3. Creating payment_webhook_events table...");
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS payment_webhook_events (
      id TEXT PRIMARY KEY,
      provider_event_id TEXT NOT NULL UNIQUE,
      event_type TEXT NOT NULL,
      reference TEXT,
      payment_id TEXT REFERENCES payments(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'processed',
      error_message TEXT,
      payload JSONB DEFAULT '{}'::jsonb,
      processed_at TIMESTAMP NOT NULL DEFAULT NOW()
    )
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS payment_webhook_events_type_idx
      ON payment_webhook_events (event_type)
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS payment_webhook_events_payment_id_idx
      ON payment_webhook_events (payment_id)
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS payment_webhook_events_processed_at_idx
      ON payment_webhook_events (processed_at)
  `);

  console.log("4. Creating append-only ledger_entries table...");
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS ledger_entries (
      id TEXT PRIMARY KEY,
      payment_id TEXT REFERENCES payments(id) ON DELETE CASCADE,
      booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
      account TEXT NOT NULL,
      direction TEXT NOT NULL,
      amount INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'NGN',
      description TEXT NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    )
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS ledger_entries_payment_id_idx
      ON ledger_entries (payment_id)
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS ledger_entries_booking_id_idx
      ON ledger_entries (booking_id)
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS ledger_entries_account_idx
      ON ledger_entries (account)
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS ledger_entries_created_at_idx
      ON ledger_entries (created_at)
  `);

  console.log("\nALL PAYMENTS HARDENING MIGRATIONS APPLIED SUCCESSFULLY!");

  try {
    await getTxPool().end();
  } catch {
    // Pool may not have been initialized
  }
}

migratePaymentsHardening().catch((err) => {
  console.error("Payments hardening migration failed:", err);
  process.exit(1);
});
