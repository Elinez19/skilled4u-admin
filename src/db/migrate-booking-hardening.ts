import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env" });

import { sql } from "drizzle-orm";

async function migrateBookingHardening() {
  const { db, getTxPool } = await import("./index");

  console.log("=== MIGRATING BOOKING HARDENING SCHEMA & CONSTRAINTS ===\n");

  // 1. Enable btree_gist extension for PostgreSQL GIST exclusion constraints
  console.log("1. Enabling btree_gist extension...");
  await db.execute(sql`CREATE EXTENSION IF NOT EXISTS btree_gist`);

  // 2. Add new booking lifecycle, slot, concurrency, pricing, and PIN columns idempotently
  console.log("2. Adding hardened columns to bookings table...");
  await db.execute(sql`
    ALTER TABLE bookings
      ADD COLUMN IF NOT EXISTS booking_mode TEXT NOT NULL DEFAULT 'scheduled',
      ADD COLUMN IF NOT EXISTS scheduled_start_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      ADD COLUMN IF NOT EXISTS scheduled_end_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '150 minutes'),
      ADD COLUMN IF NOT EXISTS duration_minutes INTEGER NOT NULL DEFAULT 120,
      ADD COLUMN IF NOT EXISTS buffer_minutes INTEGER NOT NULL DEFAULT 30,
      ADD COLUMN IF NOT EXISTS hold_expires_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS offer_expires_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS idempotency_key TEXT,
      ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1,
      ADD COLUMN IF NOT EXISTS pricing_breakdown JSONB,
      ADD COLUMN IF NOT EXISTS promo_code TEXT,
      ADD COLUMN IF NOT EXISTS handshake_pin_hash TEXT,
      ADD COLUMN IF NOT EXISTS handshake_pin_encrypted TEXT,
      ADD COLUMN IF NOT EXISTS pin_verified_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS pin_failed_attempts INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS pin_locked_until TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS cancellation_reason TEXT,
      ADD COLUMN IF NOT EXISTS cancelled_by_role TEXT,
      ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS en_route_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS arrived_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ
  `);

  // 3. Backfill scheduled_start_at / scheduled_end_at safely on legacy rows
  // Ensure scheduled_end_at > scheduled_start_at and stagger any legacy overlapping active rows so GIST constraint succeeds cleanly
  console.log("3. Backfilling and normalizing legacy booking slots...");
  await db.execute(sql`
    UPDATE bookings
    SET
      scheduled_start_at = CASE
        WHEN scheduled_date ~ '^\d{4}-\d{2}-\d{2}$' THEN
          (scheduled_date || ' 10:00:00+01')::timestamptz
        ELSE created_at
      END,
      scheduled_end_at = CASE
        WHEN scheduled_date ~ '^\d{4}-\d{2}-\d{2}$' THEN
          (scheduled_date || ' 10:00:00+01')::timestamptz + INTERVAL '150 minutes'
        ELSE created_at + INTERVAL '150 minutes'
      END
    WHERE scheduled_end_at <= scheduled_start_at
       OR (scheduled_start_at = scheduled_end_at)
  `);

  // Resolve any legacy overlapping active bookings by offsetting older/secondary test rows by 4 hours per rank
  await db.execute(sql`
    WITH ranked_active AS (
      SELECT
        id,
        ROW_NUMBER() OVER (
          PARTITION BY artisan_id
          ORDER BY created_at ASC, id ASC
        ) AS rn
      FROM bookings
      WHERE status IN ('pending', 'accepted', 'en_route', 'arrived', 'in_progress')
    )
    UPDATE bookings b
    SET
      scheduled_start_at = b.scheduled_start_at + ((r.rn - 1) * INTERVAL '4 hours'),
      scheduled_end_at = b.scheduled_start_at + ((r.rn - 1) * INTERVAL '4 hours') + INTERVAL '150 minutes'
    FROM ranked_active r
    WHERE b.id = r.id
      AND r.rn > 1
  `);

  // Also ensure at most 1 live in_progress/en_route/arrived per artisan for legacy data
  await db.execute(sql`
    WITH ranked_live AS (
      SELECT
        id,
        ROW_NUMBER() OVER (
          PARTITION BY artisan_id
          ORDER BY updated_at DESC, created_at DESC, id DESC
        ) AS rn
      FROM bookings
      WHERE status IN ('en_route', 'arrived', 'in_progress')
    )
    UPDATE bookings b
    SET status = 'accepted', updated_at = NOW()
    FROM ranked_live r
    WHERE b.id = r.id
      AND r.rn > 1
  `);

  // Ensure at most 1 active express booking per artisan for legacy data
  await db.execute(sql`
    WITH ranked_express AS (
      SELECT
        id,
        ROW_NUMBER() OVER (
          PARTITION BY artisan_id
          ORDER BY updated_at DESC, created_at DESC, id DESC
        ) AS rn
      FROM bookings
      WHERE booking_mode = 'express'
        AND status IN ('pending', 'accepted', 'en_route', 'arrived', 'in_progress')
    )
    UPDATE bookings b
    SET booking_mode = 'scheduled', updated_at = NOW()
    FROM ranked_express r
    WHERE b.id = r.id
      AND r.rn > 1
  `);

  // 4. Add CHECK constraint ensuring scheduled_end_at > scheduled_start_at
  console.log("4. Adding slot sanity CHECK constraint...");
  await db.execute(sql`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'bookings_slot_range_valid_chk'
      ) THEN
        ALTER TABLE bookings
          ADD CONSTRAINT bookings_slot_range_valid_chk
          CHECK (scheduled_end_at > scheduled_start_at);
      END IF;
    END $$;
  `);

  // 5. Add PostgreSQL GIST Exclusion Constraint preventing ANY overlapping active bookings per artisan
  console.log("5. Adding PostgreSQL GIST exclusion constraint (no overlapping artisan slots)...");
  await db.execute(sql`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'bookings_no_overlapping_active_slots'
      ) THEN
        ALTER TABLE bookings
          ADD CONSTRAINT bookings_no_overlapping_active_slots
          EXCLUDE USING gist (
            artisan_id WITH =,
            tstzrange(scheduled_start_at, scheduled_end_at, '[)') WITH &&
          )
          WHERE (status IN ('pending', 'accepted', 'en_route', 'arrived', 'in_progress'));
      END IF;
    END $$;
  `);

  // 6. Add Partial Unique Indexes on bookings, payments, and disputes
  console.log("6. Adding partial unique indexes and performance indexes...");
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS bookings_artisan_single_live_job_uidx
      ON bookings (artisan_id)
      WHERE (status IN ('en_route', 'arrived', 'in_progress'))
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS bookings_artisan_single_express_uidx
      ON bookings (artisan_id)
      WHERE (booking_mode = 'express' AND status IN ('pending', 'accepted', 'en_route', 'arrived', 'in_progress'))
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS bookings_client_idempotency_uidx
      ON bookings (client_id, idempotency_key)
      WHERE (idempotency_key IS NOT NULL)
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS bookings_artisan_slot_idx
      ON bookings (artisan_id, scheduled_start_at, scheduled_end_at)
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS bookings_hold_expires_idx
      ON bookings (status, hold_expires_at)
  `);

  // Deduplicate any legacy active payments per booking before creating partial unique index
  await db.execute(sql`
    WITH ranked_pay AS (
      SELECT
        id,
        ROW_NUMBER() OVER (
          PARTITION BY booking_id
          ORDER BY
            CASE status
              WHEN 'settled' THEN 1
              WHEN 'settling' THEN 2
              WHEN 'escrowed' THEN 3
              ELSE 4
            END ASC,
            created_at DESC
        ) AS rn
      FROM payments
      WHERE booking_id IS NOT NULL
        AND status IN ('initialized', 'escrowed', 'settling', 'settled')
    )
    UPDATE payments p
    SET status = 'failed', escrow_status = 'refunded'
    FROM ranked_pay r
    WHERE p.id = r.id
      AND r.rn > 1
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS payments_single_active_per_booking_uidx
      ON payments (booking_id)
      WHERE (booking_id IS NOT NULL AND status IN ('initialized', 'escrowed', 'settling', 'settled'))
  `);

  // Deduplicate any legacy open disputes per booking before creating partial unique index
  await db.execute(sql`
    WITH ranked_dsp AS (
      SELECT
        id,
        ROW_NUMBER() OVER (
          PARTITION BY booking_id
          ORDER BY created_at DESC
        ) AS rn
      FROM disputes
      WHERE booking_id IS NOT NULL
        AND status IN ('disputed', 'held')
    )
    UPDATE disputes d
    SET status = 'resolved', updated_at = NOW()
    FROM ranked_dsp r
    WHERE d.id = r.id
      AND r.rn > 1
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS disputes_single_open_per_booking_uidx
      ON disputes (booking_id)
      WHERE (booking_id IS NOT NULL AND status IN ('disputed', 'held'))
  `);

  // 7. Create promo_redemptions table for atomic single-use promo enforcement
  console.log("7. Creating promo_redemptions table...");
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS promo_redemptions (
      id TEXT PRIMARY KEY,
      promo_code TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
      booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      discount_amount INTEGER NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS promo_redemptions_code_user_uidx
      ON promo_redemptions (promo_code, user_id)
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS promo_redemptions_booking_idx
      ON promo_redemptions (booking_id)
  `);

  console.log("\nALL BOOKING HARDENING MIGRATIONS APPLIED SUCCESSFULLY!");

  try {
    await getTxPool().end();
  } catch {
    // Pool may not have been initialized
  }
}

migrateBookingHardening().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
