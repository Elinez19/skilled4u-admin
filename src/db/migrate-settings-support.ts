import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();

import { sql } from "drizzle-orm";

async function main() {
  const { db } = await import("./index");
  console.log("Migrating platform_settings, support_tickets, disputes, and reviews.status...");

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "platform_settings" (
      "id" text PRIMARY KEY,
      "key_code" text NOT NULL CONSTRAINT "platform_settings_key_code_unique" UNIQUE,
      "title" text NOT NULL,
      "category" text NOT NULL DEFAULT 'governance',
      "value" text NOT NULL,
      "default_value" text NOT NULL,
      "description" text NOT NULL DEFAULT '',
      "status" text NOT NULL DEFAULT 'active',
      "is_core" boolean NOT NULL DEFAULT false,
      "created_at" timestamp NOT NULL DEFAULT now(),
      "updated_at" timestamp NOT NULL DEFAULT now()
    );
  `);
  await db.execute(
    sql`CREATE INDEX IF NOT EXISTS "platform_settings_category_idx" ON "platform_settings" ("category");`
  );
  await db.execute(
    sql`CREATE INDEX IF NOT EXISTS "platform_settings_status_idx" ON "platform_settings" ("status");`
  );

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "support_tickets" (
      "id" text PRIMARY KEY,
      "ticket_code" text NOT NULL CONSTRAINT "support_tickets_ticket_code_unique" UNIQUE,
      "requester_user_id" text REFERENCES "user"("id") ON DELETE SET NULL,
      "requester_name" text NOT NULL,
      "requester_role" text NOT NULL DEFAULT 'Client',
      "subject" text NOT NULL,
      "city" text NOT NULL DEFAULT 'Abuja',
      "priority" text NOT NULL DEFAULT 'Normal',
      "status" text NOT NULL DEFAULT 'pending',
      "created_at" timestamp NOT NULL DEFAULT now(),
      "updated_at" timestamp NOT NULL DEFAULT now()
    );
  `);
  await db.execute(
    sql`CREATE INDEX IF NOT EXISTS "support_tickets_status_idx" ON "support_tickets" ("status");`
  );
  await db.execute(
    sql`CREATE INDEX IF NOT EXISTS "support_tickets_requester_user_id_idx" ON "support_tickets" ("requester_user_id");`
  );
  await db.execute(
    sql`CREATE INDEX IF NOT EXISTS "support_tickets_created_at_idx" ON "support_tickets" ("created_at");`
  );

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "disputes" (
      "id" text PRIMARY KEY,
      "case_code" text NOT NULL CONSTRAINT "disputes_case_code_unique" UNIQUE,
      "booking_id" text REFERENCES "bookings"("id") ON DELETE SET NULL,
      "booking_code" text NOT NULL,
      "client_name" text NOT NULL,
      "artisan_name" text NOT NULL,
      "service_title" text NOT NULL,
      "escrow_amount" integer NOT NULL DEFAULT 0,
      "reason" text NOT NULL,
      "status" text NOT NULL DEFAULT 'disputed',
      "created_at" timestamp NOT NULL DEFAULT now(),
      "updated_at" timestamp NOT NULL DEFAULT now()
    );
  `);
  await db.execute(
    sql`CREATE INDEX IF NOT EXISTS "disputes_booking_id_idx" ON "disputes" ("booking_id");`
  );
  await db.execute(
    sql`CREATE INDEX IF NOT EXISTS "disputes_status_idx" ON "disputes" ("status");`
  );
  await db.execute(
    sql`CREATE INDEX IF NOT EXISTS "disputes_created_at_idx" ON "disputes" ("created_at");`
  );

  await db.execute(
    sql`ALTER TABLE "reviews" ADD COLUMN IF NOT EXISTS "status" text NOT NULL DEFAULT 'verified';`
  );
  await db.execute(
    sql`UPDATE "reviews" SET "status" = CASE WHEN "is_verified" THEN 'verified' ELSE 'pending' END WHERE "status" IS NULL;`
  );

  console.log("Additive migration complete!");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Migration failed:", err);
    process.exit(1);
  });
