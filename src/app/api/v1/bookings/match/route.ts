import { NextRequest, NextResponse } from "next/server";
import { and, eq, gt, inArray, lt } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { artisans, bookings } from "@/db/schema";
import { requireAuth } from "@/lib/auth-guard";
import {
  ACTIVE_SLOT_STATUSES,
  DEFAULT_BUFFER_MINUTES,
  DEFAULT_DURATION_MINUTES,
  expireStaleBookingHolds,
  haversineKm,
} from "@/lib/booking-lifecycle";

const matchSchema = z.object({
  categoryId: z.string().trim().optional().nullable(),
  trade: z.string().trim().max(80).optional(),
  mode: z.enum(["express", "scheduled"]).optional().default("express"),
  latitude: z.coerce.number().min(-90).max(90).optional(),
  longitude: z.coerce.number().min(-180).max(180).optional(),
  limit: z.coerce.number().int().min(1).max(10).optional().default(5),
});

/**
 * POST /api/v1/bookings/match
 * Real Uber-style artisan matcher for Instant Dispatch:
 * Returns ONLY KYC-verified, currently online (for express), and non-busy artisans
 * sorted by proximity (Haversine distance) + rating.
 */
export async function POST(req: NextRequest) {
  try {
    const guard = await requireAuth(req);
    if (!guard.ok) return guard.response;

    const rawBody = await req.json().catch(() => ({}));
    const parsed = matchSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid match request" },
        { status: 400 }
      );
    }

    const { categoryId, trade, mode, latitude, longitude, limit } = parsed.data;

    // Expire overdue pending holds before computing availability
    await expireStaleBookingHolds(db).catch(() => {});

    const now = new Date();
    const windowEnd = new Date(
      now.getTime() + (DEFAULT_DURATION_MINUTES + DEFAULT_BUFFER_MINUTES) * 60_000
    );

    const verifiedCandidates = await db
      .select()
      .from(artisans)
      .where(
        and(
          eq(artisans.kycStatus, "verified"),
          ...(mode === "express" ? [eq(artisans.isOnline, true)] : [])
        )
      );

    if (verifiedCandidates.length === 0) {
      return NextResponse.json({
        data: [],
        message:
          mode === "express"
            ? "No verified artisans are currently online for express dispatch. Try scheduling a later time."
            : "No verified artisans available right now.",
      });
    }

    const candidateIds = verifiedCandidates.map((a) => a.id);
    const activeConflicts = await db
      .select({
        artisanId: bookings.artisanId,
        scheduledEndAt: bookings.scheduledEndAt,
      })
      .from(bookings)
      .where(
        and(
          inArray(bookings.artisanId, candidateIds),
          inArray(bookings.status, ACTIVE_SLOT_STATUSES),
          lt(bookings.scheduledStartAt, windowEnd),
          gt(bookings.scheduledEndAt, now)
        )
      );

    const busyIds = new Set(activeConflicts.map((c) => c.artisanId));
    const tradeKeyword = (trade || "").toLowerCase().split(/[\s/]+/)[0] || "";

    const available = verifiedCandidates
      .filter((art) => {
        if (busyIds.has(art.id)) return false;
        if (categoryId && art.categoryId === categoryId) return true;
        if (!tradeKeyword) return true;
        return (
          art.trade.toLowerCase().includes(tradeKeyword) ||
          art.serviceKey.toLowerCase().includes(tradeKeyword)
        );
      })
      .map((art) => {
        const distKm =
          typeof latitude === "number" && typeof longitude === "number"
            ? haversineKm(latitude, longitude, art.latitude, art.longitude)
            : Number.parseFloat(art.distance) || 2.5;
        const etaMinutes = Math.max(8, Math.min(45, Math.round(distKm * 4 + 6)));
        return {
          id: art.id,
          name: art.name,
          trade: art.trade,
          categoryId: art.categoryId,
          serviceKey: art.serviceKey,
          profileImage: art.profileImage,
          hourlyRate: art.hourlyRate,
          hourlyRateNumeric: art.hourlyRateNumeric,
          rating: art.rating,
          reviewsCount: art.reviewsCount,
          completedJobs: art.completedJobs,
          isOnline: art.isOnline,
          availabilityStatus: "available_now" as const,
          distanceKm: distKm,
          distance: `${distKm.toFixed(1)} km`,
          etaMinutes,
          city: art.city,
          latitude: art.latitude,
          longitude: art.longitude,
        };
      })
      .sort((a, b) => a.distanceKm - b.distanceKm || b.rating - a.rating)
      .slice(0, limit);

    return NextResponse.json({
      data: available,
      totalAvailable: available.length,
    });
  } catch (error) {
    console.error("POST /api/v1/bookings/match error:", error);
    return NextResponse.json(
      { error: "Failed to match available artisans" },
      { status: 500 }
    );
  }
}
