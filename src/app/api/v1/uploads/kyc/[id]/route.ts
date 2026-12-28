import { NextRequest, NextResponse, connection } from "next/server";
import {
  canAdminReviewKyc,
  normalizeUserRole,
  requireAuth,
} from "@/lib/auth-guard";
import { getKycDocumentById } from "@/lib/kyc-storage";

/**
 * GET /api/v1/uploads/kyc/[id]
 * Auth-gated private document delivery:
 * - Public portfolio/avatar photos can be viewed by any authenticated user.
 * - Sensitive KYC documents (selfie, id_front, id_back, proof_of_address, trade_certificate)
 *   are strictly restricted to the owning user OR `super_admin` / `kyc_moderator` admins.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await connection();
  } catch {
    // Direct invocation outside Next.js request store
  }

  try {
    const { id } = await context.params;
    if (!id || id.length > 100) {
      return NextResponse.json({ error: "Invalid document ID" }, { status: 400 });
    }

    const doc = await getKycDocumentById(id);
    if (!doc) {
      return NextResponse.json({ error: "Document not found" }, { status: 404 });
    }

    const isPublicMedia =
      doc.documentType === "portfolio" ||
      doc.documentType === "avatar" ||
      doc.documentType === "review_photo" ||
      doc.documentType === "chat_attachment";

    if (!isPublicMedia) {
      const guard = await requireAuth(req);
      if (!guard.ok) return guard.response;

      const caller = guard.auth.user;
      const isOwner = caller.id === doc.ownerUserId;
      const isKycReviewer =
        normalizeUserRole(caller.role) === "admin" && canAdminReviewKyc(caller);

      if (!isOwner && !isKycReviewer) {
        return NextResponse.json(
          {
            error: "Forbidden: You do not have permission to view this private KYC document.",
            code: "FORBIDDEN",
          },
          { status: 403 }
        );
      }
    }

    const buffer = Buffer.from(doc.base64Data, "base64");
    return new NextResponse(buffer, {
      status: 200,
      headers: {
        "Content-Type": doc.mimeType,
        "Content-Length": String(buffer.length),
        "Cache-Control": isPublicMedia
          ? "public, max-age=86400"
          : "private, no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (
      (error as { digest?: string })?.digest === "NEXT_PRERENDER_INTERRUPTED"
    ) {
      throw error;
    }
    console.error("GET /api/v1/uploads/kyc/[id] error:", error);
    return NextResponse.json(
      { error: "Failed to load verification document" },
      { status: 500 }
    );
  }
}
