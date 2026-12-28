import { NextRequest, NextResponse } from "next/server";
import { eq, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { artisans, bookings, reviews } from "@/db/schema";
import { protectMutationApi } from "@/lib/arcjet";
import { normalizeUserRole, requireAuth } from "@/lib/auth-guard";
import { notifyClientOfReviewReply } from "@/lib/notifications";
import { serializeReviewRow } from "@/lib/reviews";

const replySchema = z.object({
  reply: z
    .string()
    .trim()
    .min(2, "Reply must be at least 2 characters.")
    .max(1000, "Reply cannot exceed 1000 characters."),
});

/**
 * POST /api/v1/reviews/[id]/reply
 * Allows the reviewed Artisan (or Admin) to post or update a public response to a review.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const guard = await requireAuth(req, ["artisan", "admin"]);
    if (!guard.ok) return guard.response;

    const { id } = await context.params;
    const caller = guard.auth.user;
    const isAdmin = normalizeUserRole(caller.role) === "admin";

    const rawBody = await req.json().catch(() => ({}));
    const parsed = replySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "Invalid reply message",
          code: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const [existing] = await db
      .select()
      .from(reviews)
      .where(eq(reviews.id, id))
      .limit(1);

    if (!existing) {
      return NextResponse.json(
        { error: "Review not found", code: "NOT_FOUND" },
        { status: 404 }
      );
    }

    let artisanName = "Skilled4U Artisan";
    if (!isAdmin) {
      const [artisanProfile] = await db
        .select({ id: artisans.id, name: artisans.name })
        .from(artisans)
        .where(
          or(eq(artisans.userId, caller.id), eq(artisans.email, caller.email))
        )
        .limit(1);

      if (!artisanProfile || artisanProfile.id !== existing.artisanId) {
        return NextResponse.json(
          {
            error: "Forbidden: You can only reply to reviews on your own profile.",
            code: "FORBIDDEN",
          },
          { status: 403 }
        );
      }
      artisanName = artisanProfile.name;
    } else {
      const [art] = await db
        .select({ name: artisans.name })
        .from(artisans)
        .where(eq(artisans.id, existing.artisanId))
        .limit(1);
      if (art?.name) artisanName = art.name;
    }

    const now = new Date();
    const [updated] = await db
      .update(reviews)
      .set({
        artisanReply: parsed.data.reply,
        artisanRepliedAt: now,
        updatedAt: now,
      })
      .where(eq(reviews.id, id))
      .returning();

    let clientUserId = updated.clientId;
    if (!clientUserId && updated.bookingId) {
      const [booking] = await db
        .select({ clientId: bookings.clientId })
        .from(bookings)
        .where(eq(bookings.id, updated.bookingId))
        .limit(1);
      clientUserId = booking?.clientId ?? null;
    }

    await notifyClientOfReviewReply({
      clientUserId,
      reviewId: updated.id,
      artisanName,
      serviceTitle: updated.serviceTitle,
      reply: parsed.data.reply,
    });

    return NextResponse.json({
      data: serializeReviewRow(updated, artisanName),
    });
  } catch (error) {
    console.error("POST /api/v1/reviews/[id]/reply error:", error);
    return NextResponse.json(
      { error: "Failed to post artisan reply" },
      { status: 500 }
    );
  }
}
