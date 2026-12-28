import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { kycDocuments } from "@/db/schema";

export const ALLOWED_KYC_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

export const MAX_KYC_FILE_BYTES = 5 * 1024 * 1024; // 5MB

export type KycDocumentCategory =
  | "selfie"
  | "id_front"
  | "id_back"
  | "proof_of_address"
  | "trade_certificate"
  | "portfolio"
  | "avatar"
  | "review_photo"
  | "chat_attachment";

export interface StoredKycDocumentResult {
  id: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
}

export function parseDataUri(
  input: string
): { mimeType: string; base64: string; sizeBytes: number } | null {
  const match = input.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) return null;
  const mimeType = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
  const cleanBase64 = match[2].replace(/\s+/g, "");
  const sizeBytes = Buffer.byteLength(cleanBase64, "base64");
  return { mimeType, base64: cleanBase64, sizeBytes };
}

export async function saveKycDocument(params: {
  ownerUserId: string;
  documentType: KycDocumentCategory;
  mimeType: string;
  base64Data: string;
  captureSource?: "camera" | "gallery" | null;
}): Promise<
  | { ok: true; document: StoredKycDocumentResult }
  | { ok: false; error: string; status: number }
> {
  const normalizedMime =
    params.mimeType.toLowerCase() === "image/jpg"
      ? "image/jpeg"
      : params.mimeType.toLowerCase();

  if (!ALLOWED_KYC_MIME_TYPES.has(normalizedMime)) {
    return {
      ok: false,
      status: 400,
      error: "Only JPEG, PNG, and WebP images are supported for verification uploads.",
    };
  }

  const cleanBase64 = params.base64Data.replace(/\s+/g, "");
  const sizeBytes = Buffer.byteLength(cleanBase64, "base64");

  if (sizeBytes === 0) {
    return {
      ok: false,
      status: 400,
      error: "Uploaded image file is empty.",
    };
  }

  if (sizeBytes > MAX_KYC_FILE_BYTES) {
    return {
      ok: false,
      status: 413,
      error: "Uploaded image exceeds the 5MB maximum file size limit.",
    };
  }

  const id = `doc_${Date.now()}_${crypto.randomBytes(6).toString("hex")}`;

  await db.insert(kycDocuments).values({
    id,
    ownerUserId: params.ownerUserId,
    documentType: params.documentType,
    mimeType: normalizedMime,
    sizeBytes,
    base64Data: cleanBase64,
    captureSource: params.captureSource || null,
  });

  return {
    ok: true,
    document: {
      id,
      url: `/api/v1/uploads/kyc/${id}`,
      mimeType: normalizedMime,
      sizeBytes,
    },
  };
}

/**
 * If a mobile/web client submits a `data:image/...;base64,...` payload inline,
 * persist it in the private `kyc_documents` table and return a lightweight `/api/v1/uploads/kyc/<id>` URL.
 * Otherwise return the existing URL untouched.
 */
export async function externalizeIfDataUri(params: {
  value: string | null | undefined;
  ownerUserId: string;
  documentType: KycDocumentCategory;
  captureSource?: "camera" | "gallery" | null;
}): Promise<
  | { ok: true; url: string | null }
  | { ok: false; error: string; status: number }
> {
  if (!params.value) return { ok: true, url: null };
  const trimmed = params.value.trim();
  if (!trimmed.startsWith("data:image/")) {
    return { ok: true, url: trimmed };
  }

  const parsed = parseDataUri(trimmed);
  if (!parsed) {
    return {
      ok: false,
      status: 400,
      error: "Invalid base64 image format for KYC document.",
    };
  }

  const saved = await saveKycDocument({
    ownerUserId: params.ownerUserId,
    documentType: params.documentType,
    mimeType: parsed.mimeType,
    base64Data: parsed.base64,
    captureSource: params.captureSource,
  });

  if (!saved.ok) return saved;
  return { ok: true, url: saved.document.url };
}

export async function getKycDocumentById(id: string) {
  const [row] = await db
    .select()
    .from(kycDocuments)
    .where(eq(kycDocuments.id, id))
    .limit(1);
  return row || null;
}
