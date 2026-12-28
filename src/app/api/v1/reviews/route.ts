import crypto from "node:crypto";
import { NextRequest, NextResponse, connection } from "next/server";
import { and, asc, desc, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { artisans, bookings, reviews } from "@/db/schema";
import { protectMutationApi } from "@/lib/arcjet";
import { recordAdminAudit } from "@/lib/audit";
import {
  normalizeUserRole,
  requireAdmin,
  requireAuth,
  resolveAuthSession,
} from "@/lib/auth-guard";
import { notifyArtisanOfNewReview } from "@/lib/notifications";
import {
  MAX_REVIEW_IMAGES,
  MAX_REVIEW_TAGS,
  buildReviewSummary,
  normalizeAndStoreReviewImages,
  recalculateArtisanRating,
  resolveArtisanForReview,
  serializeReviewRow,
} from "@/lib/reviews";

const reviewStatusSchema = z.enum(["verified", "pending", "rejected"]);
const wouldHireAgainSchema = z.enum(["definitely", "probably", "maybe", "no"]);

const createReviewSchema = z.object({
  clientName: z.string().trim().min(2, "Customer name is required").max(120).optional(),
  artisanId: z.string().trim().min(1).optional(),
  artisanName: z.string().trim().min(1).max(120).optional(),
  bookingId: z.string().trim().min(1).optional().nullable(),
  serviceTitle: z.string().trim().min(2, "Service title is required").max(200).optional(),
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().trim().max(1500).optional().default(""),
  tags: z
    .array(z.string().trim().min(1).max(60))
    .max(MAX_REVIEW_TAGS)
    .optional()
    .default([]),
  images: z
    .array(z.string().trim().min(1).max(8_000_000))
    .max(MAX_REVIEW_IMAGES, `You can attach up to ${MAX_REVIEW_IMAGES} photos.`)
    .optional()
    .default([]),
  wouldHireAgain: wouldHireAgainSchema.optional().nullable(),
  isPublic: z.boolean().optional().default(true),
  tipAmount: z.coerce.number().int().min(0).max(5_000_000).optional().default(0),
  status: reviewStatusSchema.optional().default("verified"),
});

const patchReviewSchema = z.object({
  id: z.string().trim().min(1).optional(),
  ids: z.array(z.string().trim().min(1)).optional(),
  clientName: z.string().trim().min(2).max(120).optional(),
  artisanId: z.string().trim().min(1).optional(),
  artisanName: z.string().trim().min(1).max(120).optional(),
  serviceTitle: z.string().trim().min(2).max(200).optional(),
  rating: z.coerce.number().int().min(1).max(5).optional(),
  comment: z.string().trim().max(1500).optional(),
  tags: z.array(z.string().trim().min(1).max(60)).max(MAX_REVIEW_TAGS).optional(),
  images: z
    .array(z.string().trim().min(1).max(8_000_000))
    .max(MAX_REVIEW_IMAGES)
    .optional(),
  wouldHireAgain: wouldHireAgainSchema.optional().nullable(),
  isPublic: z.boolean().optional(),
  tipAmount: z.coerce.number().int().min(0).max(5_000_000).optional(),
  artisanReply: z.string().trim().max(1000).optional().nullable(),
  status: reviewStatusSchema.optional(),
});

export async function GET(req: NextRequest) {
  try {
    await connection();
  } catch {
    // Direct invocation outside Next.js request store
  }

  try {
    const { searchParams } = new URL(req.url);
    const artisanIdParam = searchParams.get("artisanId")?.trim();
    const bookingIdParam = searchParams.get("bookingId")?.trim();
    const mine = searchParams.get("mine") === "true";
    const verifiedOnly = searchParams.get("verifiedOnly") === "true";
    const includeSummary = searchParams.get("includeSummary") === "true";
    const ratingParam = searchParams.get("rating");
    const sortParam = (searchParams.get("sort") || "newest").trim().toLowerCase();
    const limitParam = searchParams.get("limit");
    const offsetParam = searchParams.get("offset");

    const authCtx = await resolveAuthSession(req);
    const caller = authCtx?.user ?? null;
    const callerRole = caller ? normalizeUserRole(caller.role) : null;
    const isAdmin = callerRole === "admin";

    if (mine && !caller) {
      return NextResponse.json(
        { error: "Authentication required to load your reviews.", code: "UNAUTHORIZED" },
        { status: 401 }
      );
    }

    let callerArtisanId: string | null = null;
    if (caller && callerRole === "artisan") {
      const [art] = await db
        .select({ id: artisans.id })
        .from(artisans)
        .where(or(eq(artisans.userId, caller.id), eq(artisans.email, caller.email)))
        .limit(1);
      callerArtisanId = art?.id ?? null;
    }

    const baseConditions = [];

    if (artisanIdParam) {
      baseConditions.push(eq(reviews.artisanId, artisanIdParam));
    }

    if (bookingIdParam) {
      baseConditions.push(eq(reviews.bookingId, bookingIdParam));
    }

    if (mine && caller) {
      if (callerRole === "artisan") {
        if (!callerArtisanId) {
          return NextResponse.json({
            data: [],
            ...(includeSummary ? { summary: buildReviewSummary([]) } : {}),
          });
        }
        baseConditions.push(eq(reviews.artisanId, callerArtisanId));
      } else if (callerRole === "client") {
        const clientBookings = await db
          .select({ id: bookings.id })
          .from(bookings)
          .where(
            or(
              eq(bookings.clientId, caller.id),
              eq(bookings.clientEmail, caller.email)
            )
          );
        const ownedBookingIds = clientBookings.map((b) => b.id);
        if (ownedBookingIds.length > 0) {
          baseConditions.push(
            or(
              eq(reviews.clientId, caller.id),
              inArray(reviews.bookingId, ownedBookingIds)
            )!
          );
        } else {
          baseConditions.push(eq(reviews.clientId, caller.id));
        }
      }
    }

    const isSelfArtisanQuery =
      Boolean(callerArtisanId) &&
      (mine || (Boolean(artisanIdParam) && artisanIdParam === callerArtisanId));
    const isClientPrivateRead = Boolean(caller && (mine || bookingIdParam));

    if (verifiedOnly) {
      baseConditions.push(eq(reviews.isVerified, true));
    }

    // Public/unauthenticated queries only see public reviews
    if (!isAdmin && !isSelfArtisanQuery && !isClientPrivateRead) {
      baseConditions.push(eq(reviews.isPublic, true));
    }

    const orderByClause =
      sortParam === "highest"
        ? [desc(reviews.rating), desc(reviews.createdAt)]
        : sortParam === "lowest"
          ? [asc(reviews.rating), desc(reviews.createdAt)]
          : [desc(reviews.createdAt)];

    // Fetch base rows (before star filter) so `summary` reflects the full rating breakdown
    const [baseRows, artisanRows] = await Promise.all([
      baseConditions.length > 0
        ? db
            .select()
            .from(reviews)
            .where(and(...baseConditions))
            .orderBy(...orderByClause)
        : db
            .select()
            .from(reviews)
            .orderBy(...orderByClause),
      db.select({ id: artisans.id, name: artisans.name }).from(artisans),
    ]);

    // If querying by bookingId for a non-admin caller, verify caller can view private review
    let visibleRows = baseRows;
    if (bookingIdParam && !isAdmin) {
      visibleRows = baseRows.filter((row) => {
        if (row.isPublic) return true;
        if (!caller) return false;
        if (row.clientId && row.clientId === caller.id) return true;
        if (callerArtisanId && row.artisanId === callerArtisanId) return true;
        return false;
      });
    }

    const summaryRows = visibleRows.filter((r) => r.status !== "rejected");
    const summary = includeSummary ? buildReviewSummary(summaryRows) : undefined;

    // Apply optional star rating filter
    let filteredRows = visibleRows;
    if (ratingParam) {
      const parsedRating = Number(ratingParam);
      if (Number.isInteger(parsedRating) && parsedRating >= 1 && parsedRating <= 5) {
        filteredRows = filteredRows.filter((r) => r.rating === parsedRating);
      }
    }

    // Optional pagination
    const offset = offsetParam ? Math.max(0, Number.parseInt(offsetParam, 10) || 0) : 0;
    const limit = limitParam
      ? Math.min(100, Math.max(1, Number.parseInt(limitParam, 10) || 50))
      : undefined;
    const pagedRows =
      limit !== undefined
        ? filteredRows.slice(offset, offset + limit)
        : offset > 0
          ? filteredRows.slice(offset)
          : filteredRows;

    const artisanNameById = new Map(artisanRows.map((a) => [a.id, a.name]));
    const data = pagedRows.map((row) =>
      serializeReviewRow(
        row,
        artisanNameById.get(row.artisanId) || "Skilled4U Artisan"
      )
    );

    return NextResponse.json({
      data,
      total: filteredRows.length,
      ...(summary ? { summary } : {}),
    });
  } catch (error) {
    console.error("GET /api/v1/reviews error:", error);
    return NextResponse.json(
      { error: "Failed to fetch reviews" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const authGuard = await requireAuth(req, ["client", "admin"]);
    if (!authGuard.ok) return authGuard.response;

    const caller = authGuard.auth.user;
    const isAdmin = normalizeUserRole(caller.role) === "admin";

    const rawBody = await req.json().catch(() => ({}));
    const parsed = createReviewSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "Invalid review payload",
          code: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const cleanTags = Array.from(
      new Set(data.tags.map((t) => t.trim()).filter(Boolean))
    ).slice(0, MAX_REVIEW_TAGS);

    const trimmedComment = (data.comment || "").trim();
    if (trimmedComment.length < 3 && cleanTags.length === 0) {
      return NextResponse.json(
        {
          error: "Please write a short comment (at least 3 characters) or select a compliment tag.",
          code: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    let resolvedArtisanId = data.artisanId;
    let resolvedArtisanName = data.artisanName;
    let resolvedClientId: string | null = isAdmin ? null : caller.id;
    let resolvedClientName = isAdmin
      ? data.clientName || caller.name
      : caller.name || data.clientName || "Skilled4U Customer";
    let resolvedServiceTitle = data.serviceTitle || "";
    const resolvedBookingId = data.bookingId || null;

    if (!isAdmin) {
      if (!resolvedBookingId) {
        return NextResponse.json(
          {
            error: "bookingId is required to submit a verified customer review.",
            code: "BOOKING_REQUIRED",
          },
          { status: 400 }
        );
      }

      const [booking] = await db
        .select()
        .from(bookings)
        .where(eq(bookings.id, resolvedBookingId))
        .limit(1);

      if (!booking) {
        return NextResponse.json(
          { error: "Referenced booking not found.", code: "NOT_FOUND" },
          { status: 404 }
        );
      }

      const isOwner =
        booking.clientId === caller.id ||
        booking.clientEmail.toLowerCase() === caller.email.toLowerCase();

      if (!isOwner) {
        return NextResponse.json(
          {
            error: "Forbidden: You can only review your own bookings.",
            code: "FORBIDDEN",
          },
          { status: 403 }
        );
      }

      if (booking.status !== "completed") {
        return NextResponse.json(
          {
            error: "You can submit a review once this booking is marked completed.",
            code: "BOOKING_NOT_COMPLETED",
          },
          { status: 409 }
        );
      }

      const [existingReview] = await db
        .select({ id: reviews.id })
        .from(reviews)
        .where(eq(reviews.bookingId, booking.id))
        .limit(1);

      if (existingReview) {
        return NextResponse.json(
          {
            error: "You have already submitted a review for this booking.",
            code: "REVIEW_ALREADY_EXISTS",
            existingReviewId: existingReview.id,
          },
          { status: 409 }
        );
      }

      resolvedArtisanId = booking.artisanId;
      resolvedArtisanName = booking.artisanName;
      resolvedClientId = booking.clientId || caller.id;
      resolvedClientName = caller.name || booking.clientName;
      resolvedServiceTitle = data.serviceTitle || booking.serviceTitle;
    }

    if (!resolvedServiceTitle) {
      return NextResponse.json(
        { error: "Service title is required", code: "VALIDATION_ERROR" },
        { status: 400 }
      );
    }

    const matchedArtisan = await resolveArtisanForReview(
      resolvedArtisanId,
      resolvedArtisanName
    );
    if (!matchedArtisan) {
      return NextResponse.json(
        {
          error:
            "Could not find a matching artisan in NeonDB. Select a registered artisan from the list.",
          code: "ARTISAN_NOT_FOUND",
        },
        { status: 400 }
      );
    }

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

    const id = `rev_${crypto.randomUUID().slice(0, 12)}`;
    const reviewStatus = isAdmin ? data.status : "verified";
    const isVerified = reviewStatus === "verified";
    const now = new Date();

    const [created] = await db
      .insert(reviews)
      .values({
        id,
        bookingId: resolvedBookingId,
        artisanId: matchedArtisan.id,
        clientId: resolvedClientId,
        clientName: resolvedClientName,
        clientAvatar: caller.image || null,
        serviceTitle: resolvedServiceTitle,
        rating: data.rating,
        comment: trimmedComment,
        tags: cleanTags,
        images: storedImages.urls,
        wouldHireAgain: data.wouldHireAgain ?? null,
        isPublic: data.isPublic ?? true,
        tipAmount: data.tipAmount ?? 0,
        isVerified,
        status: reviewStatus,
        updatedAt: now,
      })
      .returning();

    await recalculateArtisanRating([matchedArtisan.id]);

    if (isAdmin) {
      await recordAdminAudit({
        actorId: caller.id,
        actorEmail: caller.email,
        action: "manage_review",
        details: {
          operation: "create",
          id: created.id,
          artisanId: matchedArtisan.id,
          rating: created.rating,
        },
      });
    } else if (isVerified) {
      await notifyArtisanOfNewReview({
        artisanUserId: matchedArtisan.userId,
        artisanId: matchedArtisan.id,
        reviewId: created.id,
        clientName: created.clientName,
        serviceTitle: created.serviceTitle,
        rating: created.rating,
        comment: created.comment,
      });
    }

    return NextResponse.json(
      { data: serializeReviewRow(created, matchedArtisan.name) },
      { status: 201 }
    );
  } catch (error) {
    const pgCode =
      (error as { code?: string; cause?: { code?: string } })?.code ||
      (error as { cause?: { code?: string } })?.cause?.code;
    if (pgCode === "23505") {
      return NextResponse.json(
        {
          error: "You have already submitted a review for this booking.",
          code: "REVIEW_ALREADY_EXISTS",
        },
        { status: 409 }
      );
    }
    console.error("POST /api/v1/reviews error:", error);
    return NextResponse.json(
      { error: "Failed to create customer review" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const adminGuard = await requireAdmin(req);
    if (!adminGuard.ok) return adminGuard.response;

    const rawBody = await req.json().catch(() => ({}));
    const parsed = patchReviewSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid review update" },
        { status: 400 }
      );
    }

    const {
      id,
      ids,
      clientName,
      artisanId,
      artisanName,
      serviceTitle,
      rating,
      comment,
      tags,
      images,
      wouldHireAgain,
      isPublic,
      tipAmount,
      artisanReply,
      status,
    } = parsed.data;

    if (ids && ids.length > 0) {
      if (!status) {
        return NextResponse.json(
          { error: "status is required for batch review updates" },
          { status: 400 }
        );
      }

      const updatedRows = await db
        .update(reviews)
        .set({
          status,
          isVerified: status === "verified",
          updatedAt: new Date(),
        })
        .where(inArray(reviews.id, ids))
        .returning();

      await recalculateArtisanRating(updatedRows.map((r) => r.artisanId));

      const artisanRows = await db
        .select({ id: artisans.id, name: artisans.name })
        .from(artisans);
      const artisanNameById = new Map(artisanRows.map((a) => [a.id, a.name]));

      await recordAdminAudit({
        actorId: adminGuard.auth.user.id,
        actorEmail: adminGuard.auth.user.email,
        action: "manage_review",
        details: { operation: "batch_status", ids, status },
      });

      return NextResponse.json({
        data: updatedRows.map((r) =>
          serializeReviewRow(
            r,
            artisanNameById.get(r.artisanId) || "Skilled4U Artisan"
          )
        ),
      });
    }

    if (!id) {
      return NextResponse.json(
        { error: "Review id is required" },
        { status: 400 }
      );
    }

    const [existing] = await db
      .select()
      .from(reviews)
      .where(eq(reviews.id, id))
      .limit(1);

    if (!existing) {
      return NextResponse.json({ error: "Review not found" }, { status: 404 });
    }

    const updateValues: Partial<typeof reviews.$inferInsert> = {
      updatedAt: new Date(),
    };
    let resolvedArtisanName: string | null = null;
    const affectedArtisans = [existing.artisanId];

    if (artisanId || artisanName) {
      const matched = await resolveArtisanForReview(artisanId, artisanName);
      if (!matched) {
        return NextResponse.json(
          { error: "Selected artisan was not found in NeonDB" },
          { status: 400 }
        );
      }
      updateValues.artisanId = matched.id;
      resolvedArtisanName = matched.name;
      affectedArtisans.push(matched.id);
    }

    if (clientName !== undefined) updateValues.clientName = clientName;
    if (serviceTitle !== undefined) updateValues.serviceTitle = serviceTitle;
    if (rating !== undefined) updateValues.rating = rating;
    if (comment !== undefined) updateValues.comment = comment;
    if (tags !== undefined) updateValues.tags = tags;
    if (wouldHireAgain !== undefined) updateValues.wouldHireAgain = wouldHireAgain;
    if (isPublic !== undefined) updateValues.isPublic = isPublic;
    if (tipAmount !== undefined) updateValues.tipAmount = tipAmount;
    if (artisanReply !== undefined) {
      updateValues.artisanReply = artisanReply || null;
      updateValues.artisanRepliedAt = artisanReply ? new Date() : null;
    }
    if (images !== undefined) {
      const storedImages = await normalizeAndStoreReviewImages({
        images,
        ownerUserId: adminGuard.auth.user.id,
      });
      if (!storedImages.ok) {
        return NextResponse.json(
          { error: storedImages.error, code: "UPLOAD_REJECTED" },
          { status: storedImages.status }
        );
      }
      updateValues.images = storedImages.urls;
    }
    if (status !== undefined) {
      updateValues.status = status;
      updateValues.isVerified = status === "verified";
    }

    const [updated] = await db
      .update(reviews)
      .set(updateValues)
      .where(eq(reviews.id, id))
      .returning();

    await recalculateArtisanRating(affectedArtisans);

    if (!resolvedArtisanName) {
      const [art] = await db
        .select({ name: artisans.name })
        .from(artisans)
        .where(eq(artisans.id, updated.artisanId))
        .limit(1);
      resolvedArtisanName = art?.name || "Skilled4U Artisan";
    }

    await recordAdminAudit({
      actorId: adminGuard.auth.user.id,
      actorEmail: adminGuard.auth.user.email,
      action: "manage_review",
      details: { operation: "update", id: updated.id, status: updated.status },
    });

    return NextResponse.json({
      data: serializeReviewRow(updated, resolvedArtisanName),
    });
  } catch (error) {
    console.error("PATCH /api/v1/reviews error:", error);
    return NextResponse.json(
      { error: "Failed to update review" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const adminGuard = await requireAdmin(req);
    if (!adminGuard.ok) return adminGuard.response;

    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    const idsParam = searchParams.get("ids");
    const targetIds = idsParam
      ? idsParam
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : id
        ? [id]
        : [];

    if (targetIds.length === 0) {
      return NextResponse.json(
        { error: "Review id or ids is required" },
        { status: 400 }
      );
    }

    const existingRows = await db
      .select({ id: reviews.id, artisanId: reviews.artisanId })
      .from(reviews)
      .where(inArray(reviews.id, targetIds));

    await db.delete(reviews).where(inArray(reviews.id, targetIds));
    await recalculateArtisanRating(existingRows.map((r) => r.artisanId));

    await recordAdminAudit({
      actorId: adminGuard.auth.user.id,
      actorEmail: adminGuard.auth.user.email,
      action: "manage_review",
      details: { operation: "delete", deletedIds: targetIds },
    });

    return NextResponse.json({ success: true, deletedIds: targetIds });
  } catch (error) {
    console.error("DELETE /api/v1/reviews error:", error);
    return NextResponse.json(
      { error: "Failed to delete review" },
      { status: 500 }
    );
  }
}
