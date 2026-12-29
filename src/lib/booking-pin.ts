import crypto from "node:crypto";

const PIN_ENCRYPTION_PREFIX = "bpin1:";

export const MAX_PIN_FAILED_ATTEMPTS = 5;
export const PIN_LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes

function getPinMasterSecret(): string {
  const secret =
    process.env.BOOKING_PIN_SECRET?.trim() ||
    process.env.KYC_ENCRYPTION_KEY?.trim() ||
    process.env.BETTER_AUTH_SECRET?.trim();
  if (!secret || secret.length < 16) {
    throw new Error(
      "BOOKING_PIN_SECRET, KYC_ENCRYPTION_KEY, or BETTER_AUTH_SECRET must be at least 16 characters"
    );
  }
  return secret;
}

function derivePinAesKey(): Buffer {
  return crypto
    .createHash("sha256")
    .update(`s4u-booking-pin-aes256gcm:${getPinMasterSecret()}`)
    .digest();
}

function derivePinHmacKey(): Buffer {
  return crypto
    .createHash("sha256")
    .update(`s4u-booking-pin-hmac:${getPinMasterSecret()}`)
    .digest();
}

/**
 * Generates a cryptographically random 4-digit Handshake Security PIN ("1000" - "9999").
 */
export function generateHandshakePin(): string {
  return String(crypto.randomInt(1000, 10000));
}

export function hashHandshakePin(bookingId: string, plainPin: string): string {
  const normalized = plainPin.replace(/\D/g, "").trim();
  return crypto
    .createHmac("sha256", derivePinHmacKey())
    .update(`${bookingId}:${normalized}`)
    .digest("hex");
}

export function encryptHandshakePin(plainPin: string): string {
  const normalized = plainPin.replace(/\D/g, "").trim();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", derivePinAesKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(normalized, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return `${PIN_ENCRYPTION_PREFIX}${iv.toString("base64url")}:${authTag.toString("base64url")}:${encrypted.toString("base64url")}`;
}

export function decryptHandshakePin(
  encrypted: string | null | undefined
): string | null {
  if (!encrypted || !encrypted.startsWith(PIN_ENCRYPTION_PREFIX)) {
    return null;
  }
  try {
    const payload = encrypted.slice(PIN_ENCRYPTION_PREFIX.length);
    const parts = payload.split(":");
    if (parts.length !== 3) return null;
    const [ivB64, tagB64, dataB64] = parts;
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      derivePinAesKey(),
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

export function prepareHandshakePinStorage(bookingId: string): {
  plainPin: string;
  handshakePinHash: string;
  handshakePinEncrypted: string;
} {
  const plainPin = generateHandshakePin();
  return {
    plainPin,
    handshakePinHash: hashHandshakePin(bookingId, plainPin),
    handshakePinEncrypted: encryptHandshakePin(plainPin),
  };
}

export function verifyHandshakePin(
  bookingId: string,
  providedPin: string,
  storedHash: string | null | undefined
): boolean {
  if (!storedHash) return false;
  const cleaned = providedPin.replace(/\D/g, "").trim();
  if (cleaned.length !== 4) return false;
  const computed = hashHandshakePin(bookingId, cleaned);
  const bufA = Buffer.from(computed, "utf8");
  const bufB = Buffer.from(storedHash, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
