import * as dotenv from "dotenv";
import { sql } from "drizzle-orm";

dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env" });

interface DuplicateRow {
  val: string;
  cnt: string | number;
}

interface CountRow {
  cnt: string | number;
}

async function runPreflight() {
  const { db } = await import("./index");
  const autoFix = process.argv.includes("--fix");
  const isProd = process.env.NODE_ENV === "production";

  if (autoFix && isProd) {
    console.error(
      "Refusing to run --fix in production. Inspect and resolve anomalies manually."
    );
    process.exit(1);
  }

  console.log("Running Skilled4U DB preflight integrity checks...\n");

  // 1. Environment sanity checks
  const warnings: string[] = [];
  if (!process.env.BETTER_AUTH_SECRET || process.env.BETTER_AUTH_SECRET.length < 16) {
    warnings.push("BETTER_AUTH_SECRET is missing or shorter than 16 characters.");
  }
  if (!process.env.KYC_ENCRYPTION_KEY || process.env.KYC_ENCRYPTION_KEY.length < 16) {
    warnings.push(
      "KYC_ENCRYPTION_KEY is not set (falling back to BETTER_AUTH_SECRET couples auth & KYC keys)."
    );
  }

  const blockers: string[] = [];

  // 2. Duplicate artisan emails
  const dupEmails = (
    await db.execute(sql`
      SELECT email AS val, COUNT(*) AS cnt
      FROM artisans
      GROUP BY email
      HAVING COUNT(*) > 1
    `)
  ).rows as unknown as DuplicateRow[];

  if (dupEmails.length > 0) {
    blockers.push(
      `Duplicate artisans.email (${dupEmails.length} group(s)): ${dupEmails
        .map((r) => `${r.val} (${r.cnt})`)
        .join(", ")}`
    );
  }

  // 3. Duplicate artisan nin_hash
  const dupNins = (
    await db.execute(sql`
      SELECT nin_hash AS val, COUNT(*) AS cnt
      FROM artisans
      WHERE nin_hash IS NOT NULL
      GROUP BY nin_hash
      HAVING COUNT(*) > 1
    `)
  ).rows as unknown as DuplicateRow[];

  if (dupNins.length > 0) {
    if (autoFix) {
      await db.execute(sql`
        WITH ranked AS (
          SELECT id, ROW_NUMBER() OVER (PARTITION BY nin_hash ORDER BY created_at ASC, id ASC) AS rn
          FROM artisans
          WHERE nin_hash IS NOT NULL
        )
        UPDATE artisans
        SET nin_number = NULL, nin_encrypted = NULL, nin_hash = NULL, updated_at = NOW()
        WHERE id IN (SELECT id FROM ranked WHERE rn > 1)
      `);
      console.log(
        `[FIXED] Cleared duplicate nin_hash on non-primary artisan rows (${dupNins.length} group(s)).`
      );
    } else {
      blockers.push(
        `Duplicate artisans.nin_hash (${dupNins.length} group(s)). Run "npm run db:preflight:fix" in dev to clear duplicate test NINs.`
      );
    }
  }

  // 4. Duplicate artisan user_id
  const dupUserIds = (
    await db.execute(sql`
      SELECT user_id AS val, COUNT(*) AS cnt
      FROM artisans
      WHERE user_id IS NOT NULL
      GROUP BY user_id
      HAVING COUNT(*) > 1
    `)
  ).rows as unknown as DuplicateRow[];

  if (dupUserIds.length > 0) {
    blockers.push(
      `Duplicate artisans.user_id (${dupUserIds.length} group(s)): ${dupUserIds
        .map((r) => `${r.val} (${r.cnt})`)
        .join(", ")}`
    );
  }

  // 5. Duplicate account (provider_id, account_id)
  const dupAccounts = (
    await db.execute(sql`
      SELECT provider_id || ':' || account_id AS val, COUNT(*) AS cnt
      FROM account
      GROUP BY provider_id, account_id
      HAVING COUNT(*) > 1
    `)
  ).rows as unknown as DuplicateRow[];

  if (dupAccounts.length > 0) {
    blockers.push(
      `Duplicate account(provider_id, account_id) (${dupAccounts.length} group(s)).`
    );
  }

  // 6. Duplicate reviews.booking_id
  const dupReviews = (
    await db.execute(sql`
      SELECT booking_id AS val, COUNT(*) AS cnt
      FROM reviews
      WHERE booking_id IS NOT NULL
      GROUP BY booking_id
      HAVING COUNT(*) > 1
    `)
  ).rows as unknown as DuplicateRow[];

  if (dupReviews.length > 0) {
    blockers.push(
      `Duplicate reviews.booking_id (${dupReviews.length} group(s)).`
    );
  }

  // 7. Orphaned bookings.client_id
  const orphanClients = (
    await db.execute(sql`
      SELECT COUNT(*) AS cnt
      FROM bookings
      WHERE client_id IS NOT NULL
        AND client_id NOT IN (SELECT id FROM "user")
    `)
  ).rows as unknown as CountRow[];
  const orphanClientCount = Number(orphanClients[0]?.cnt || 0);

  if (orphanClientCount > 0) {
    if (autoFix) {
      await db.execute(sql`
        UPDATE bookings
        SET client_id = NULL, updated_at = NOW()
        WHERE client_id IS NOT NULL
          AND client_id NOT IN (SELECT id FROM "user")
      `);
      console.log(
        `[FIXED] Cleared ${orphanClientCount} orphaned bookings.client_id reference(s).`
      );
    } else {
      blockers.push(
        `Orphaned bookings.client_id (${orphanClientCount} row(s)). Run "npm run db:preflight:fix" in dev to clear them.`
      );
    }
  }

  if (warnings.length > 0) {
    console.warn("Warnings:");
    for (const w of warnings) {
      console.warn(`  - ${w}`);
    }
    console.warn("");
  }

  if (blockers.length > 0) {
    console.error("Preflight FAILED — resolve these blockers before pushing schema:");
    for (const b of blockers) {
      console.error(`  x ${b}`);
    }
    process.exit(1);
  }

  console.log("All DB preflight integrity checks PASSED!");
}

runPreflight().catch((err) => {
  console.error("Preflight error:", err);
  process.exit(1);
});
