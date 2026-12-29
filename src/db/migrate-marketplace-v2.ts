import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env" });

import { sql } from "drizzle-orm";

async function migrateMarketplaceV2() {
  const { db, getTxPool } = await import("./index");

  console.log("=== MIGRATING PHASE 2 & 3 MARKETPLACE TABLES ===\n");

  console.log("1. Creating job_postings table...");
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS job_postings (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
      client_name TEXT NOT NULL,
      client_email TEXT NOT NULL,
      client_phone TEXT NOT NULL DEFAULT '',
      category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
      trade TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      requirements JSONB NOT NULL DEFAULT '[]'::jsonb,
      photos JSONB NOT NULL DEFAULT '[]'::jsonb,
      address TEXT NOT NULL,
      city TEXT NOT NULL DEFAULT 'Abuja',
      latitude DOUBLE PRECISION NOT NULL DEFAULT 9.0765,
      longitude DOUBLE PRECISION NOT NULL DEFAULT 7.4765,
      preferred_date TEXT,
      preferred_time TEXT,
      urgency TEXT NOT NULL DEFAULT 'standard',
      budget_min INTEGER NOT NULL DEFAULT 10000,
      budget_max INTEGER NOT NULL DEFAULT 25000,
      status TEXT NOT NULL DEFAULT 'open',
      accepted_quote_id TEXT,
      booking_id TEXT REFERENCES bookings(id) ON DELETE SET NULL,
      expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '7 days'),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS job_postings_client_idx ON job_postings (client_id)
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS job_postings_status_idx ON job_postings (status)
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS job_postings_category_idx ON job_postings (category_id)
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS job_postings_created_idx ON job_postings (created_at)
  `);

  console.log("2. Creating job_quotes table...");
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS job_quotes (
      id TEXT PRIMARY KEY,
      job_posting_id TEXT NOT NULL REFERENCES job_postings(id) ON DELETE CASCADE,
      artisan_id TEXT NOT NULL REFERENCES artisans(id) ON DELETE CASCADE,
      artisan_name TEXT NOT NULL,
      artisan_trade TEXT NOT NULL,
      artisan_avatar TEXT,
      artisan_rating DOUBLE PRECISION NOT NULL DEFAULT 5.0,
      labor_fee INTEGER NOT NULL,
      materials_fee INTEGER NOT NULL DEFAULT 0,
      total_amount INTEGER NOT NULL,
      estimated_duration TEXT NOT NULL DEFAULT '1-2 Hours',
      warranty_days INTEGER NOT NULL DEFAULT 14,
      note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS job_quotes_posting_artisan_uidx
      ON job_quotes (job_posting_id, artisan_id)
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS job_quotes_posting_idx ON job_quotes (job_posting_id)
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS job_quotes_artisan_idx ON job_quotes (artisan_id)
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS job_quotes_status_idx ON job_quotes (status)
  `);

  console.log("3. Creating booking_offers table (Uber-style cascade)...");
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS booking_offers (
      id TEXT PRIMARY KEY,
      booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      artisan_id TEXT NOT NULL REFERENCES artisans(id) ON DELETE CASCADE,
      candidate_rank INTEGER NOT NULL,
      distance_km DOUBLE PRECISION NOT NULL DEFAULT 2.0,
      eta_minutes INTEGER NOT NULL DEFAULT 15,
      status TEXT NOT NULL DEFAULT 'queued',
      offered_at TIMESTAMPTZ,
      expires_at TIMESTAMPTZ,
      responded_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS booking_offers_booking_artisan_uidx
      ON booking_offers (booking_id, artisan_id)
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS booking_offers_booking_idx ON booking_offers (booking_id)
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS booking_offers_artisan_status_idx
      ON booking_offers (artisan_id, status)
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS booking_offers_status_expires_idx
      ON booking_offers (status, expires_at)
  `);

  console.log("4. Creating booking_adjustments table (On-site change orders)...");
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS booking_adjustments (
      id TEXT PRIMARY KEY,
      booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      artisan_id TEXT NOT NULL REFERENCES artisans(id) ON DELETE CASCADE,
      reason TEXT NOT NULL,
      extra_labor INTEGER NOT NULL DEFAULT 0,
      extra_materials INTEGER NOT NULL DEFAULT 0,
      delta_amount INTEGER NOT NULL,
      photo_url TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      responded_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS booking_adjustments_booking_idx
      ON booking_adjustments (booking_id)
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS booking_adjustments_status_idx
      ON booking_adjustments (status)
  `);

  console.log("\nALL PHASE 2 & 3 MARKETPLACE TABLES MIGRATED SUCCESSFULLY!");

  try {
    await getTxPool().end();
  } catch {
    // Pool may not have been initialized
  }
}

migrateMarketplaceV2().catch((err) => {
  console.error("Marketplace v2 migration failed:", err);
  process.exit(1);
});
