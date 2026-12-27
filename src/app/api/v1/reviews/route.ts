import crypto from "node:crypto";
import { NextRequest, NextResponse, connection } from "next/server";
import { and, desc, eq, ilike, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { artisans, bookings, reviews, type ReviewRow } from "@/db/schema";
import { protectMutationApi } from "@/lib/arcjet";
import { recordAdminAudit } from "@/lib/audit";
import { normalizeUserRole, requireAdmin, requireAuth } from "@/lib/auth-guard";
import type {
  ReviewModerationStatus,
  ReviewRecord,
} from "@/components/admin/reviews/types";

const reviewStatusSchema = z.enum(["verified", "pending", "rejected"]);

const createReviewSchema = z.object({
  clientName: z.string().trim().min(2, "Customer name is required").max(120).optional(),
  artisanId: z.string().trim().min(1).optional(),
  artisanName: z.string().trim().min(1).max(120).optional(),
  bookingId: z.string().trim().min(1).optional().nullable(),
  serviceTitle: z.string().trim().min(2, "Service title is required").max(200).optional(),
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().trim().min(3, "Review comment is required").max(1500),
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
  comment: z.string().trim().min(3).max(1500).optional(),
  status: reviewStatusSchema.optional(),
});

function formatReviewDate(date: Date | string | null | undefined): string {
  if (!date) return "Just now";
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return "Just now";
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "2-digit",
    year: "numeric",
  });
}

export function serializeReviewRow(
  row: ReviewRow,
  artisanName: string
): ReviewRecord {
  const resolvedStatus: ReviewModerationStatus =
    row.status === "verified" ||
    row.status === "pending" ||
    row.status === "rejected"
      ? row.status
      : row.isVerified
        ? "verified"
        : "pending";

  return {
    id: row.id,
    clientName: row.clientName,
    artisanName,
    serviceTitle: row.serviceTitle,
    rating: row.rating,
    comment: row.comment,
    status: resolvedStatus,
    createdAt: formatReviewDate(row.createdAt),
  };
}

async function resolveArtisan(
  artisanId?: string,
  artisanName?: string
): Promise<{ id: string; name: string } | null> {
  if (artisanId) {
    const [byId] = await db
      .select({ id: artisans.id, name: artisans.name })
      .from(artisans)
      .where(eq(artisans.id, artisanId))
      .limit(1);
    if (byId) return byId;
  }

  if (artisanName) {
    const [byName] = await db
      .select({ id: artisans.id, name: artisans.name })
      .from(artisans)
      .where(ilike(artisans.name, artisanName.trim()))
      .limit(1);
    if (byName) return byName;
  }

  return null;
}

async function recalculateArtisanRating(artisanIds: Iterable<string>) {
  const uniqueIds = Array.from(new Set(artisanIds)).filter(Boolean);
  for (const artisanId of uniqueIds) {
    const verifiedRows = await db
      .select({ rating: reviews.rating })
      .from(reviews)
      .where(and(eq(reviews.artisanId, artisanId), eq(reviews.isVerified, true)));

    const reviewsCount = verifiedRows.length;
    const avgRating =
      reviewsCount > 0
        ? Math.round(
            (verifiedRows.reduce((sum, r) => sum + r.rating, 0) / reviewsCount) *
              10
          ) / 10
        : 5.0;

    await db
      .update(artisans)
      .set({
        rating: avgRating,
        reviewsCount,
        updatedAt: new Date(),
      })
      .where(eq(artisans.id, artisanId));
  }
}

export async function GET(req: NextRequest) {
  try {
    await connection();
  } catch {
    // Direct invocation outside Next.js request store
  }

  try {
    const { searchParams } = new URL(req.url);
    const artisanId = searchParams.get("artisanId")?.trim();
    const verifiedOnly = searchParams.get("verifiedOnly") === "true";

    const conditions = [];
    if (artisanId) conditions.push(eq(reviews.artisanId, artisanId));
    if (verifiedOnly) conditions.push(eq(reviews.isVerified, true));

    const [reviewRows, artisanRows] = await Promise.all([
      conditions.length > 0
        ? db
            .select()
            .from(reviews)
            .where(and(...conditions))
            .orderBy(desc(reviews.createdAt))
        : db.select().from(reviews).orderBy(desc(reviews.createdAt)),
      db.select({ id: artisans.id, name: artisans.name }).from(artisans),
    ]);

    const artisanNameById = new Map(artisanRows.map((a) => [a.id, a.name]));
    const data = reviewRows.map((row) =>
      serializeReviewRow(
        row,
        artisanNameById.get(row.artisanId) || "Skilled4U Artisan"
      )
    );

    return NextResponse.json({ data });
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
        { error: parsed.error.issues[0]?.message || "Invalid review payload" },
        { status: 400 }
      );
    }

    const data = parsed.data;
    let resolvedArtisanId = data.artisanId;
    let resolvedArtisanName = data.artisanName;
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
          },
          { status: 409 }
        );
      }

      resolvedArtisanId = booking.artisanId;
      resolvedArtisanName = booking.artisanName;
      resolvedClientName = caller.name || booking.clientName;
      resolvedServiceTitle = data.serviceTitle || booking.serviceTitle;
    }

    if (!resolvedServiceTitle) {
      return NextResponse.json(
        { error: "Service title is required" },
        { status: 400 }
      );
    }

    const matchedArtisan = await resolveArtisan(
      resolvedArtisanId,
      resolvedArtisanName
    );
    if (!matchedArtisan) {
      return NextResponse.json(
        {
          error:
            "Could not find a matching artisan in NeonDB. Select a registered artisan from the list.",
        },
        { status: 400 }
      );
    }

    const id = `rev_${crypto.randomUUID().slice(0, 12)}`;
    const reviewStatus = isAdmin ? data.status : "verified";
    const isVerified = reviewStatus === "verified";

    const [created] = await db
      .insert(reviews)
      .values({
        id,
        bookingId: resolvedBookingId,
        artisanId: matchedArtisan.id,
        clientName: resolvedClientName,
        clientAvatar: caller.image || null,
        serviceTitle: resolvedServiceTitle,
        rating: data.rating,
        comment: data.comment,
        isVerified,
        status: reviewStatus,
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
    }

    return NextResponse.json(
      { data: serializeReviewRow(created, matchedArtisan.name) },
      { status: 201 }
    );
  } catch (error) {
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

    const updateValues: Partial<typeof reviews.$inferInsert> = {};
    let resolvedArtisanName: string | null = null;
    const affectedArtisans = [existing.artisanId];

    if (artisanId || artisanName) {
      const matched = await resolveArtisan(artisanId, artisanName);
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
