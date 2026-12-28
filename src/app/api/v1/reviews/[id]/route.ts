import { NextRequest, NextResponse, connection } from "next/server";
import { eq, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { artisans, bookings, reviews } from "@/db/schema";
import { protectMutationApi } from "@/lib/arcjet";
import { recordAdminAudit } from "@/lib/audit";
import {
  normalizeUserRole,
  requireAuth,
  resolveAuthSession,
} from "@/lib/auth-guard";
import {
  MAX_REVIEW_IMAGES,
  MAX_REVIEW_TAGS,
  normalizeAndStoreReviewImages,
  recalculateArtisanRating,
  serializeReviewRow,
} from "@/lib/reviews";

const updateReviewByIdSchema = z.object({
  rating: z.coerce.number().int().min(1).max(5).optional(),
  comment: z.string().trim().max(1500).optional(),
  tags: z.array(z.string().trim().min(1).max(60)).max(MAX_REVIEW_TAGS).optional(),
  images: z
    .array(z.string().trim().min(1).max(8_000_000))
    .max(MAX_REVIEW_IMAGES, `You can attach up to ${MAX_REVIEW_IMAGES} photos.`)
    .optional(),
  wouldHireAgain: z
    .enum(["definitely", "probably", "maybe", "no"])
    .optional()
    .nullable(),
  isPublic: z.boolean().optional(),
  status: z.enum(["verified", "pending", "rejected"]).optional(),
});

async function isReviewAuthor(
  review: typeof reviews.$inferSelect,
  caller: { id: string; email: string }
): Promise<boolean> {
  if (review.clientId && review.clientId === caller.id) return true;
  if (!review.bookingId) return false;
  const [booking] = await db
    .select({ clientId: bookings.clientId, clientEmail: bookings.clientEmail })
    .from(bookings)
    .where(eq(bookings.id, review.bookingId))
    .limit(1);
  if (!booking) return false;
  return (
    booking.clientId === caller.id ||
    booking.clientEmail.toLowerCase() === caller.email.toLowerCase()
  );
}

/**
 * GET /api/v1/reviews/[id]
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
    if (!id) {
      return NextResponse.json({ error: "Review id is required" }, { status: 400 });
    }

    const [row] = await db
      .select()
      .from(reviews)
      .where(eq(reviews.id, id))
      .limit(1);

    if (!row) {
      return NextResponse.json({ error: "Review not found" }, { status: 404 });
    }

    const authCtx = await resolveAuthSession(req);
    const caller = authCtx?.user ?? null;
    const isAdmin = caller ? normalizeUserRole(caller.role) === "admin" : false;

    if (!row.isPublic || row.status === "rejected") {
      if (!caller) {
        return NextResponse.json({ error: "Review not found" }, { status: 404 });
      }
      const author = await isReviewAuthor(row, caller);
      let isTargetArtisan = false;
      if (normalizeUserRole(caller.role) === "artisan") {
        const [art] = await db
          .select({ id: artisans.id })
          .from(artisans)
          .where(
            or(eq(artisans.userId, caller.id), eq(artisans.email, caller.email))
          )
          .limit(1);
        isTargetArtisan = Boolean(art && art.id === row.artisanId);
      }

      if (!isAdmin && !author && !isTargetArtisan) {
        return NextResponse.json({ error: "Review not found" }, { status: 404 });
      }
    }

    const [art] = await db
      .select({ name: artisans.name })
      .from(artisans)
      .where(eq(artisans.id, row.artisanId))
      .limit(1);

    return NextResponse.json({
      data: serializeReviewRow(row, art?.name || "Skilled4U Artisan"),
    });
  } catch (error) {
    console.error("GET /api/v1/reviews/[id] error:", error);
    return NextResponse.json(
      { error: "Failed to load review" },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/v1/reviews/[id]
 * Allows the review author (client) to edit their own review (unless rejected by moderation)
 * or an admin to moderate it. Recalculates artisan rating automatically.
 */
export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const guard = await requireAuth(req, ["client", "admin"]);
    if (!guard.ok) return guard.response;

    const { id } = await context.params;
    const caller = guard.auth.user;
    const isAdmin = normalizeUserRole(caller.role) === "admin";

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

    if (!isAdmin) {
      const author = await isReviewAuthor(existing, caller);
      if (!author) {
        return NextResponse.json(
          {
            error: "Forbidden: You can only edit your own reviews.",
            code: "FORBIDDEN",
          },
          { status: 403 }
        );
      }

      if (existing.status === "rejected") {
        return NextResponse.json(
          {
            error: "This review was moderated and can no longer be edited.",
            code: "REVIEW_LOCKED",
          },
          { status: 409 }
        );
      }
    }

    const rawBody = await req.json().catch(() => ({}));
    const parsed = updateReviewByIdSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "Invalid review update",
          code: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const nextComment =
      data.comment !== undefined ? data.comment.trim() : existing.comment;
    const nextTags =
      data.tags !== undefined
        ? Array.from(new Set(data.tags.map((t) => t.trim()).filter(Boolean))).slice(
            0,
            MAX_REVIEW_TAGS
          )
        : Array.isArray(existing.tags)
          ? existing.tags
          : [];

    if (nextComment.length < 3 && nextTags.length === 0) {
      return NextResponse.json(
        {
          error: "Please write a short comment (at least 3 characters) or select a compliment tag.",
          code: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const updateValues: Partial<typeof reviews.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (data.rating !== undefined) updateValues.rating = data.rating;
    if (data.comment !== undefined) updateValues.comment = nextComment;
    if (data.tags !== undefined) updateValues.tags = nextTags;
    if (data.wouldHireAgain !== undefined) {
      updateValues.wouldHireAgain = data.wouldHireAgain;
    }
    if (data.isPublic !== undefined) updateValues.isPublic = data.isPublic;
    if (!existing.clientId && !isAdmin) {
      updateValues.clientId = caller.id;
    }

    if (data.images !== undefined) {
      const storedImages = await normalizeAndStoreReviewImages({
        images: data.images,
        ownerUserId: caller.id,
      });
      if (!storedImages.ok) {
        return NextResponse.json(
          { error: storedImages.error, code: "UPLOAD_REJECTED" },
          { status: storedImages.status }
        );
      }
      updateValues.images = storedImages.urls;
    }

    if (isAdmin && data.status !== undefined) {
      updateValues.status = data.status;
      updateValues.isVerified = data.status === "verified";
    }

    const [updated] = await db
      .update(reviews)
      .set(updateValues)
      .where(eq(reviews.id, id))
      .returning();

    await recalculateArtisanRating([updated.artisanId]);

    const [art] = await db
      .select({ name: artisans.name })
      .from(artisans)
      .where(eq(artisans.id, updated.artisanId))
      .limit(1);

    if (isAdmin) {
      await recordAdminAudit({
        actorId: caller.id,
        actorEmail: caller.email,
        action: "manage_review",
        details: { operation: "update", id: updated.id, status: updated.status },
      });
    }

    return NextResponse.json({
      data: serializeReviewRow(updated, art?.name || "Skilled4U Artisan"),
    });
  } catch (error) {
    console.error("PATCH /api/v1/reviews/[id] error:", error);
    return NextResponse.json(
      { error: "Failed to update review" },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/v1/reviews/[id]
 * Allows the review author (client) or an admin to delete a review.
 */
export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const guard = await requireAuth(req, ["client", "admin"]);
    if (!guard.ok) return guard.response;

    const { id } = await context.params;
    const caller = guard.auth.user;
    const isAdmin = normalizeUserRole(caller.role) === "admin";

    const [existing] = await db
      .select()
      .from(reviews)
      .where(eq(reviews.id, id))
      .limit(1);

    if (!existing) {
      return NextResponse.json({ error: "Review not found" }, { status: 404 });
    }

    if (!isAdmin) {
      const author = await isReviewAuthor(existing, caller);
      if (!author) {
        return NextResponse.json(
          {
            error: "Forbidden: You can only delete your own reviews.",
            code: "FORBIDDEN",
          },
          { status: 403 }
        );
      }
    }

    await db.delete(reviews).where(eq(reviews.id, id));
    await recalculateArtisanRating([existing.artisanId]);

    if (isAdmin) {
      await recordAdminAudit({
        actorId: caller.id,
        actorEmail: caller.email,
        action: "manage_review",
        details: { operation: "delete", deletedIds: [id] },
      });
    }

    return NextResponse.json({ success: true, id });
  } catch (error) {
    console.error("DELETE /api/v1/reviews/[id] error:", error);
    return NextResponse.json(
      { error: "Failed to delete review" },
      { status: 500 }
    );
  }
}
