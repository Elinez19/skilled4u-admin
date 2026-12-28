import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth-guard";
import { protectMutationApi } from "@/lib/arcjet";
import { parseDataUri, saveKycDocument } from "@/lib/kyc-storage";

const uploadKycSchema = z.object({
  documentType: z.enum([
    "selfie",
    "id_front",
    "id_back",
    "proof_of_address",
    "trade_certificate",
    "portfolio",
    "avatar",
    "review_photo",
    "chat_attachment",
  ]),
  dataUri: z.string().min(30, "Image data is required"),
  captureSource: z.enum(["camera", "gallery"]).optional(),
});

/**
 * POST /api/v1/uploads/kyc
 * Authenticated private document upload endpoint for Artisan KYC selfies, government IDs,
 * trade certificates, proof of address, and profile/portfolio photos.
 * Stores images privately outside the main `artisans` row and returns a scoped `/api/v1/uploads/kyc/<id>` URL.
 */
export async function POST(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const guard = await requireAuth(req, ["artisan", "client", "admin"]);
    if (!guard.ok) return guard.response;

    const body = await req.json().catch(() => ({}));
    const parsed = uploadKycSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "Invalid document upload payload",
          code: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const decoded = parseDataUri(parsed.data.dataUri);
    if (!decoded) {
      return NextResponse.json(
        {
          error: "Expected a valid base64 data URI (JPEG, PNG, or WebP).",
          code: "INVALID_IMAGE_FORMAT",
        },
        { status: 400 }
      );
    }

    const saved = await saveKycDocument({
      ownerUserId: guard.auth.user.id,
      documentType: parsed.data.documentType,
      mimeType: decoded.mimeType,
      base64Data: decoded.base64,
      captureSource: parsed.data.captureSource || null,
    });

    if (!saved.ok) {
      return NextResponse.json(
        { error: saved.error, code: "UPLOAD_REJECTED" },
        { status: saved.status }
      );
    }

    return NextResponse.json({ data: saved.document }, { status: 201 });
  } catch (error) {
    console.error("POST /api/v1/uploads/kyc error:", error);
    return NextResponse.json(
      { error: "Failed to upload verification document" },
      { status: 500 }
    );
  }
}
