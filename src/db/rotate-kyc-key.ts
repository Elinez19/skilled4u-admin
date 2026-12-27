import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();

import crypto from "node:crypto";
import { eq } from "drizzle-orm";

const ENCRYPTION_PREFIX = "v1:";

function deriveKey(secret: string, purpose: string): Buffer {
  return crypto
    .createHash("sha256")
    .update(`${purpose}:${secret}`)
    .digest();
}

function decryptWithSecret(encrypted: string, secret: string): string | null {
  if (!encrypted.startsWith(ENCRYPTION_PREFIX)) {
    return /^\d{11}$/.test(encrypted.trim()) ? encrypted.trim() : null;
  }
  const parts = encrypted.slice(ENCRYPTION_PREFIX.length).split(":");
  if (parts.length !== 3) return null;
  try {
    const [ivB64, tagB64, dataB64] = parts;
    const key = deriveKey(secret, "s4u-kyc-aes256gcm");
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(ivB64, "base64url")
    );
    decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(dataB64, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

function encryptWithSecret(plainNin: string, secret: string): {
  ninEncrypted: string;
  ninHash: string;
  ninMasked: string;
} {
  const normalized = plainNin.replace(/\D/g, "").trim();
  const key = deriveKey(secret, "s4u-kyc-aes256gcm");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(normalized, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  const ninEncrypted = `${ENCRYPTION_PREFIX}${iv.toString("base64url")}:${authTag.toString("base64url")}:${encrypted.toString("base64url")}`;

  const blindSecret = deriveKey(secret, "s4u-kyc-blind-index");
  const ninHash = crypto
    .createHmac("sha256", blindSecret)
    .update(normalized)
    .digest("hex");

  const ninMasked = `*******${normalized.slice(-4)}`;
  return { ninEncrypted, ninHash, ninMasked };
}

/**
 * Safely re-encrypts all artisan NIN records from OLD_KYC_KEY (defaults to BETTER_AUTH_SECRET)
 * to NEW_KYC_KEY (defaults to KYC_ENCRYPTION_KEY).
 *
 * Usage:
 *   OLD_KYC_KEY="..." NEW_KYC_KEY="..." npx tsx src/db/rotate-kyc-key.ts
 */
async function main() {
  const oldSecret = (
    process.env.OLD_KYC_KEY ||
    process.env.BETTER_AUTH_SECRET ||
    ""
  ).trim();
  const newSecret = (
    process.env.NEW_KYC_KEY ||
    process.env.KYC_ENCRYPTION_KEY ||
    ""
  ).trim();

  if (oldSecret.length < 16 || newSecret.length < 16) {
    throw new Error(
      "Both OLD_KYC_KEY (or BETTER_AUTH_SECRET) and NEW_KYC_KEY (or KYC_ENCRYPTION_KEY) must be at least 16 characters."
    );
  }
  if (oldSecret === newSecret) {
    console.log("OLD_KYC_KEY and NEW_KYC_KEY are identical; nothing to rotate.");
    return;
  }

  const { db } = await import("./index");
  const { artisans } = await import("./schema");

  const rows = await db
    .select({
      id: artisans.id,
      email: artisans.email,
      ninNumber: artisans.ninNumber,
      ninEncrypted: artisans.ninEncrypted,
    })
    .from(artisans);

  let rotated = 0;
  let alreadyNew = 0;
  let skipped = 0;

  for (const row of rows) {
    if (!row.ninEncrypted) {
      skipped++;
      continue;
    }

    // Check if already encrypted with new key
    const alreadyDecrypted = decryptWithSecret(row.ninEncrypted, newSecret);
    if (alreadyDecrypted && /^\d{11}$/.test(alreadyDecrypted)) {
      alreadyNew++;
      continue;
    }

    const plainNin = decryptWithSecret(row.ninEncrypted, oldSecret);
    if (!plainNin || !/^\d{11}$/.test(plainNin)) {
      console.warn(
        `[WARN] Could not decrypt NIN for artisan ${row.id} (${row.email}); skipping.`
      );
      skipped++;
      continue;
    }

    const next = encryptWithSecret(plainNin, newSecret);
    await db
      .update(artisans)
      .set({
        ninNumber: next.ninMasked,
        ninEncrypted: next.ninEncrypted,
        ninHash: next.ninHash,
        updatedAt: new Date(),
      })
      .where(eq(artisans.id, row.id));
    rotated++;
  }

  console.log(
    `KYC key rotation complete: rotated=${rotated}, alreadyNew=${alreadyNew}, skipped=${skipped}`
  );
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("KYC key rotation failed:", err);
    process.exit(1);
  });
