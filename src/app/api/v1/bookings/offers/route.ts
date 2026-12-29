import { NextRequest, NextResponse, connection } from "next/server";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { artisans, bookingOffers, bookings } from "@/db/schema";
import { normalizeUserRole, requireAuth } from "@/lib/auth-guard";
import { serializeBookingForCaller } from "@/lib/booking-lifecycle";
import {
  advanceOfferWaveForBooking,
  cascadeExpiredBookingOffers,
} from "@/lib/booking-offers";

/**
 * GET /api/v1/bookings/offers
 * - For Artisans: returns live active (`offered`) dispatch offers awaiting accept/decline.
 * - For Clients (with `?bookingId=...`): advances any overdue offer & returns the live wave state.
 */
export async function GET(req: NextRequest) {
  try {
    await connection();
  } catch {
    // Direct invocation outside Next.js request store
  }

  try {
    const guard = await requireAuth(req);
    if (!guard.ok) return guard.response;

    const caller = guard.auth.user;
    const role = normalizeUserRole(caller.role);
    const { searchParams } = new URL(req.url);
    const bookingIdParam = searchParams.get("bookingId")?.trim();

    if (bookingIdParam) {
      await advanceOfferWaveForBooking(bookingIdParam).catch(() => {});

      const [bk] = await db
        .select()
        .from(bookings)
        .where(eq(bookings.id, bookingIdParam))
        .limit(1);

      if (!bk) {
        return NextResponse.json(
          { error: "Booking not found", code: "NOT_FOUND" },
          { status: 404 }
        );
      }

      const isOwner =
        role === "admin" ||
        bk.clientId === caller.id ||
        bk.clientEmail.toLowerCase() === caller.email.toLowerCase();

      if (!isOwner) {
        return NextResponse.json(
          { error: "Forbidden", code: "FORBIDDEN" },
          { status: 403 }
        );
      }

      const offers = await db
        .select()
        .from(bookingOffers)
        .where(eq(bookingOffers.bookingId, bk.id))
        .orderBy(asc(bookingOffers.candidateRank));

      const artisanIds = Array.from(new Set(offers.map((o) => o.artisanId)));
      const artRows =
        artisanIds.length > 0
          ? await db
              .select({
                id: artisans.id,
                name: artisans.name,
                trade: artisans.trade,
                rating: artisans.rating,
                profileImage: artisans.profileImage,
                hourlyRate: artisans.hourlyRate,
              })
              .from(artisans)
              .where(inArray(artisans.id, artisanIds))
          : [];
      const artMap = new Map(artRows.map((a) => [a.id, a]));

      const activeOffer = offers.find(
        (o) => o.status === "offered" || o.status === "accepted"
      );

      return NextResponse.json({
        data: {
          booking: serializeBookingForCaller(bk, {
            viewerRole: role,
            viewerUserId: caller.id,
          }),
          totalCandidates: offers.length,
          activeOffer: activeOffer
            ? {
                ...activeOffer,
                artisan: artMap.get(activeOffer.artisanId) ?? null,
              }
            : null,
          offers: offers.map((o) => ({
            ...o,
            artisan: artMap.get(o.artisanId) ?? null,
          })),
        },
      });
    }

    // Artisan view: sweep expired offers first so only live offers appear
    await cascadeExpiredBookingOffers().catch(() => {});

    if (role !== "artisan" && role !== "admin") {
      return NextResponse.json({ data: [] });
    }

    const [artisanProfile] = await db
      .select({ id: artisans.id })
      .from(artisans)
      .where(
        or(
          eq(artisans.userId, caller.id),
          sql`lower(${artisans.email}) = ${caller.email.toLowerCase()}`
        )
      )
      .limit(1);

    if (!artisanProfile) {
      return NextResponse.json({ data: [] });
    }

    const activeOffers = await db
      .select()
      .from(bookingOffers)
      .where(
        and(
          eq(bookingOffers.artisanId, artisanProfile.id),
          eq(bookingOffers.status, "offered")
        )
      )
      .orderBy(asc(bookingOffers.expiresAt));

    if (activeOffers.length === 0) {
      return NextResponse.json({ data: [] });
    }

    const bkIds = activeOffers.map((o) => o.bookingId);
    const bkRows = await db
      .select()
      .from(bookings)
      .where(inArray(bookings.id, bkIds));
    const bkMap = new Map(bkRows.map((b) => [b.id, b]));

    const enriched = activeOffers
      .map((offer) => {
        const bk = bkMap.get(offer.bookingId);
        if (!bk || bk.status !== "pending") return null;
        return {
          ...offer,
          booking: serializeBookingForCaller(bk, {
            viewerRole: "artisan",
            viewerUserId: caller.id,
          }),
        };
      })
      .filter(Boolean);

    return NextResponse.json({ data: enriched });
  } catch (error) {
    console.error("GET /api/v1/bookings/offers error:", error);
    return NextResponse.json(
      { error: "Failed to load dispatch offers" },
      { status: 500 }
    );
  }
}
