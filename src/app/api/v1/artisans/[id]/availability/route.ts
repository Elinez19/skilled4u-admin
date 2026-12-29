import { NextRequest, NextResponse, connection } from "next/server";
import { and, asc, eq, gt, inArray, lt } from "drizzle-orm";
import { db } from "@/db";
import { artisans, bookings } from "@/db/schema";
import {
  ACTIVE_SLOT_STATUSES,
  DEFAULT_BUFFER_MINUTES,
  DEFAULT_DURATION_MINUTES,
  DEFAULT_TIMEZONE_OFFSET_MINUTES,
  LIVE_EXECUTION_STATUSES,
  buildSlotUtcDate,
  computeDayAvailabilitySlots,
  expireStaleBookingHolds,
} from "@/lib/booking-lifecycle";
import { isArtisanVerified } from "@/lib/kyc-lifecycle";

/**
 * GET /api/v1/artisans/[id]/availability?date=YYYY-MM-DD&tzOffset=60
 * Returns real-time artisan availability status (available_now | busy_on_job | offline),
 * active job completion ETA, and per-slot availability for the requested calendar date.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await connection();
  } catch {
    // Ignore outside Next.js request context
  }

  try {
    const { id: artisanId } = await context.params;
    if (!artisanId?.trim()) {
      return NextResponse.json(
        { error: "Artisan id is required" },
        { status: 400 }
      );
    }

    const { searchParams } = new URL(req.url);
    const now = new Date();
    const tzParam = Number(searchParams.get("tzOffset"));
    const tzOffset =
      Number.isFinite(tzParam) && tzParam >= -720 && tzParam <= 840
        ? tzParam
        : DEFAULT_TIMEZONE_OFFSET_MINUTES;

    const shiftedNow = new Date(now.getTime() + tzOffset * 60_000);
    const defaultYmd = `${shiftedNow.getUTCFullYear()}-${String(
      shiftedNow.getUTCMonth() + 1
    ).padStart(2, "0")}-${String(shiftedNow.getUTCDate()).padStart(2, "0")}`;

    const dateYmd = (searchParams.get("date") || defaultYmd).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateYmd)) {
      return NextResponse.json(
        { error: "date must be in YYYY-MM-DD format" },
        { status: 400 }
      );
    }

    const [artisan] = await db
      .select({
        id: artisans.id,
        name: artisans.name,
        trade: artisans.trade,
        isOnline: artisans.isOnline,
        kycStatus: artisans.kycStatus,
      })
      .from(artisans)
      .where(eq(artisans.id, artisanId))
      .limit(1);

    if (!artisan || !isArtisanVerified(artisan)) {
      return NextResponse.json(
        { error: "Verified artisan not found" },
        { status: 404 }
      );
    }

    // Release expired holds for this artisan before reporting live availability
    await expireStaleBookingHolds(db, artisan.id).catch(() => {});

    const dayStart =
      buildSlotUtcDate(dateYmd, 0, 0, tzOffset) ||
      new Date(now.getTime() - 24 * 60 * 60_000);
    const dayEnd = new Date(dayStart.getTime() + 30 * 60 * 60_000);
    const expressEnd = new Date(
      now.getTime() + (DEFAULT_DURATION_MINUTES + DEFAULT_BUFFER_MINUTES) * 60_000
    );

    const activeRows = await db
      .select({
        id: bookings.id,
        status: bookings.status,
        bookingMode: bookings.bookingMode,
        scheduledStartAt: bookings.scheduledStartAt,
        scheduledEndAt: bookings.scheduledEndAt,
      })
      .from(bookings)
      .where(
        and(
          eq(bookings.artisanId, artisan.id),
          inArray(bookings.status, ACTIVE_SLOT_STATUSES),
          gt(bookings.scheduledEndAt, new Date(Math.min(dayStart.getTime(), now.getTime()))),
          lt(bookings.scheduledStartAt, new Date(Math.max(dayEnd.getTime(), expressEnd.getTime())))
        )
      )
      .orderBy(asc(bookings.scheduledStartAt));

    const busyNowBooking = activeRows.find(
      (b) =>
        LIVE_EXECUTION_STATUSES.includes(b.status as "en_route" | "arrived" | "in_progress") ||
        (b.scheduledStartAt.getTime() < expressEnd.getTime() &&
          b.scheduledEndAt.getTime() > now.getTime())
    );

    const availabilityStatus = !artisan.isOnline
      ? "offline"
      : busyNowBooking
        ? "busy_on_job"
        : "available_now";

    const slots = computeDayAvailabilitySlots({
      dateYmd,
      activeBookings: activeRows,
      timezoneOffsetMinutes: tzOffset,
      now,
    });

    return NextResponse.json({
      data: {
        artisanId: artisan.id,
        date: dateYmd,
        isOnline: artisan.isOnline,
        availabilityStatus,
        canBookExpressNow: availabilityStatus === "available_now",
        nextAvailableAt: busyNowBooking
          ? busyNowBooking.scheduledEndAt.toISOString()
          : now.toISOString(),
        bookedWindows: activeRows.map((b) => ({
          startAt: b.scheduledStartAt.toISOString(),
          endAt: b.scheduledEndAt.toISOString(),
          status: b.status,
        })),
        slots,
      },
    });
  } catch (error) {
    console.error("GET /api/v1/artisans/[id]/availability error:", error);
    return NextResponse.json(
      { error: "Failed to load artisan availability" },
      { status: 500 }
    );
  }
}
