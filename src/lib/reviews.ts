import { and, eq, ilike } from "drizzle-orm";
import { db } from "@/db";
import { artisans, reviews, type ReviewRow } from "@/db/schema";
import { externalizeIfDataUri } from "@/lib/kyc-storage";
import type {
  ReviewModerationStatus,
  ReviewRecord,
  ReviewSummary,
  WouldHireAgainOption,
} from "@/components/admin/reviews/types";

export const MAX_REVIEW_IMAGES = 4;
export const MAX_REVIEW_TAGS = 10;

export function formatReviewDate(date: Date | string | null | undefined): string {
  if (!date) return "Just now";
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return "Just now";
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "2-digit",
    year: "numeric",
  });
}

function toIsoString(date: Date | string | null | undefined): string | undefined {
  if (!date) return undefined;
  const d = date instanceof Date ? date : new Date(date);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

function normalizeWouldHireAgain(
  value: string | null | undefined
): WouldHireAgainOption | null {
  if (
    value === "definitely" ||
    value === "probably" ||
    value === "maybe" ||
    value === "no"
  ) {
    return value;
  }
  return null;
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
    bookingId: row.bookingId ?? null,
    artisanId: row.artisanId,
    clientId: row.clientId ?? null,
    clientName: row.clientName,
    clientAvatar: row.clientAvatar ?? null,
    artisanName,
    serviceTitle: row.serviceTitle,
    rating: row.rating,
    comment: row.comment,
    tags: Array.isArray(row.tags) ? row.tags : [],
    images: Array.isArray(row.images) ? row.images : [],
    wouldHireAgain: normalizeWouldHireAgain(row.wouldHireAgain),
    isPublic: row.isPublic !== false,
    tipAmount: Number(row.tipAmount) || 0,
    artisanReply: row.artisanReply ?? null,
    artisanRepliedAt: row.artisanRepliedAt
      ? formatReviewDate(row.artisanRepliedAt)
      : null,
    status: resolvedStatus,
    createdAt: formatReviewDate(row.createdAt),
    createdAtIso: toIsoString(row.createdAt),
    updatedAtIso: toIsoString(row.updatedAt),
  };
}

export function buildReviewSummary(rows: ReviewRow[]): ReviewSummary {
  const distribution: Record<1 | 2 | 3 | 4 | 5, number> = {
    5: 0,
    4: 0,
    3: 0,
    2: 0,
    1: 0,
  };

  let ratingSum = 0;
  let hireResponses = 0;
  let hirePositive = 0;
  const tagCounts = new Map<string, number>();

  for (const row of rows) {
    const clamped = Math.min(5, Math.max(1, Math.round(row.rating))) as
      | 1
      | 2
      | 3
      | 4
      | 5;
    distribution[clamped] += 1;
    ratingSum += row.rating;

    if (row.wouldHireAgain) {
      hireResponses += 1;
      if (
        row.wouldHireAgain === "definitely" ||
        row.wouldHireAgain === "probably"
      ) {
        hirePositive += 1;
      }
    }

    if (Array.isArray(row.tags)) {
      for (const rawTag of row.tags) {
        const clean = String(rawTag).trim();
        if (!clean) continue;
        tagCounts.set(clean, (tagCounts.get(clean) || 0) + 1);
      }
    }
  }

  const totalReviews = rows.length;
  const averageRating =
    totalReviews > 0 ? Math.round((ratingSum / totalReviews) * 10) / 10 : 0;
  const wouldHireAgainPercent =
    hireResponses > 0 ? Math.round((hirePositive / hireResponses) * 100) : null;

  const topTags = Array.from(tagCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 6)
    .map(([tag, count]) => ({ tag, count }));

  return {
    averageRating,
    totalReviews,
    distribution,
    wouldHireAgainPercent,
    topTags,
  };
}

export async function resolveArtisanForReview(
  artisanId?: string,
  artisanName?: string
): Promise<{ id: string; name: string; userId: string | null } | null> {
  if (artisanId) {
    const [byId] = await db
      .select({
        id: artisans.id,
        name: artisans.name,
        userId: artisans.userId,
      })
      .from(artisans)
      .where(eq(artisans.id, artisanId))
      .limit(1);
    if (byId) return byId;
  }

  if (artisanName) {
    const [byName] = await db
      .select({
        id: artisans.id,
        name: artisans.name,
        userId: artisans.userId,
      })
      .from(artisans)
      .where(ilike(artisans.name, artisanName.trim()))
      .limit(1);
    if (byName) return byName;
  }

  return null;
}

export async function recalculateArtisanRating(artisanIds: Iterable<string>) {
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

export async function normalizeAndStoreReviewImages(params: {
  images: string[] | undefined;
  ownerUserId: string;
}): Promise<
  | { ok: true; urls: string[] }
  | { ok: false; error: string; status: number }
> {
  if (!params.images || params.images.length === 0) {
    return { ok: true, urls: [] };
  }

  const trimmed = params.images
    .map((img) => img.trim())
    .filter(Boolean)
    .slice(0, MAX_REVIEW_IMAGES);

  const urls: string[] = [];
  for (const img of trimmed) {
    const stored = await externalizeIfDataUri({
      value: img,
      ownerUserId: params.ownerUserId,
      documentType: "review_photo",
    });
    if (!stored.ok) {
      return stored;
    }
    if (stored.url) {
      urls.push(stored.url);
    }
  }

  return { ok: true, urls };
}
