import { and, asc, eq, inArray, lte, ne, sql } from "drizzle-orm";
import { db, withTransaction } from "@/db";
import { artisans, bookingOffers, bookings } from "@/db/schema";
import {
  computeAuthoritativeBookingPrice,
  getPlatformCommissionPercent,
} from "@/lib/booking-pricing";
import { createNotification, sendExpoPushToUser } from "@/lib/notifications";

export const OFFER_WINDOW_SECONDS = 90;
export const POST_ACCEPT_PAYMENT_TTL_MINUTES = 10;

interface CascadeNotifyPayload {
  type: "next_offer" | "all_exhausted";
  bookingId: string;
  bookingCode: string;
  serviceTitle: string;
  amount: number;
  clientUserId: string | null;
  clientName: string;
  nextArtisanUserId?: string | null;
  nextArtisanName?: string;
  candidateRank?: number;
}

/**
 * Advances a booking's offer wave from the current expired/declined offer to the next
 * queued artisan candidate. Reassigns `bookings.artisanId` + updates authoritative pricing
 * for the newly offered artisan, or expires the booking if no candidates remain.
 */
export async function advanceOfferWaveForBooking(
  bookingId: string
): Promise<{
  advanced: boolean;
  nextOfferId: string | null;
  exhausted: boolean;
}> {
  const notificationsToSend: CascadeNotifyPayload[] = [];
  const commissionPercent = await getPlatformCommissionPercent();

  const outcome = await withTransaction(async (tx) => {
    const [booking] = await tx
      .select()
      .from(bookings)
      .where(eq(bookings.id, bookingId))
      .for("update")
      .limit(1);

    if (!booking || booking.status !== "pending") {
      return { advanced: false, nextOfferId: null, exhausted: false };
    }

    const now = new Date();

    // Mark any overdue `offered` rows for this booking as `expired`
    await tx
      .update(bookingOffers)
      .set({ status: "expired", respondedAt: now })
      .where(
        and(
          eq(bookingOffers.bookingId, booking.id),
          eq(bookingOffers.status, "offered"),
          lte(bookingOffers.expiresAt, now)
        )
      );

    // Check if there is still an active non-expired `offered` row
    const [stillActive] = await tx
      .select()
      .from(bookingOffers)
      .where(
        and(
          eq(bookingOffers.bookingId, booking.id),
          eq(bookingOffers.status, "offered")
        )
      )
      .limit(1);

    if (stillActive) {
      return { advanced: false, nextOfferId: stillActive.id, exhausted: false };
    }

    // Find next queued candidate in rank order
    const queuedOffers = await tx
      .select()
      .from(bookingOffers)
      .where(
        and(
          eq(bookingOffers.bookingId, booking.id),
          eq(bookingOffers.status, "queued")
        )
      )
      .orderBy(asc(bookingOffers.candidateRank));

    for (const candidateOffer of queuedOffers) {
      const [candidateArtisan] = await tx
        .select()
        .from(artisans)
        .where(eq(artisans.id, candidateOffer.artisanId))
        .for("update")
        .limit(1);

      if (
        !candidateArtisan ||
        candidateArtisan.kycStatus !== "verified" ||
        (booking.bookingMode === "express" && !candidateArtisan.isOnline)
      ) {
        await tx
          .update(bookingOffers)
          .set({ status: "expired", respondedAt: now })
          .where(eq(bookingOffers.id, candidateOffer.id));
        continue;
      }

      // Verify candidate has no conflicting active booking
      const [conflict] = await tx
        .select({ id: bookings.id })
        .from(bookings)
        .where(
          and(
            eq(bookings.artisanId, candidateArtisan.id),
            ne(bookings.id, booking.id),
            inArray(bookings.status, [
              "pending",
              "accepted",
              "en_route",
              "arrived",
              "in_progress",
            ])
          )
        )
        .limit(1);

      if (conflict) {
        await tx
          .update(bookingOffers)
          .set({ status: "expired", respondedAt: now })
          .where(eq(bookingOffers.id, candidateOffer.id));
        continue;
      }

      const nextExpiresAt = new Date(now.getTime() + OFFER_WINDOW_SECONDS * 1000);
      const nextHoldExpiresAt = new Date(
        now.getTime() + (OFFER_WINDOW_SECONDS + 30) * 1000
      );

      const priceRes = computeAuthoritativeBookingPrice({
        artisanHourlyRateNumeric: candidateArtisan.hourlyRateNumeric,
        bookingMode: booking.bookingMode === "express" ? "express" : "scheduled",
        bringMaterials: Boolean(booking.pricingBreakdown?.materialsAllowance),
        commissionPercent,
      });

      const nextAmount = priceRes.ok
        ? priceRes.breakdown.totalAmount
        : booking.agreedAmount;

      await tx
        .update(bookingOffers)
        .set({
          status: "offered",
          offeredAt: now,
          expiresAt: nextExpiresAt,
        })
        .where(eq(bookingOffers.id, candidateOffer.id));

      await tx
        .update(bookings)
        .set({
          artisanId: candidateArtisan.id,
          artisanName: candidateArtisan.name,
          agreedAmount: nextAmount,
          pricingBreakdown: priceRes.ok
            ? priceRes.breakdown
            : booking.pricingBreakdown,
          offerExpiresAt: nextExpiresAt,
          holdExpiresAt: nextHoldExpiresAt,
          updatedAt: now,
          version: sql`${bookings.version} + 1`,
        })
        .where(eq(bookings.id, booking.id));

      notificationsToSend.push({
        type: "next_offer",
        bookingId: booking.id,
        bookingCode: booking.bookingCode,
        serviceTitle: booking.serviceTitle,
        amount: nextAmount,
        clientUserId: booking.clientId,
        clientName: booking.clientName,
        nextArtisanUserId: candidateArtisan.userId,
        nextArtisanName: candidateArtisan.name,
        candidateRank: candidateOffer.candidateRank,
      });

      return { advanced: true, nextOfferId: candidateOffer.id, exhausted: false };
    }

    // No candidates left — expire the booking cleanly
    await tx
      .update(bookings)
      .set({
        status: "expired",
        cancellationReason:
          "No nearby artisans accepted the dispatch offer in time",
        cancelledByRole: "system",
        cancelledAt: now,
        updatedAt: now,
        version: sql`${bookings.version} + 1`,
      })
      .where(eq(bookings.id, booking.id));

    notificationsToSend.push({
      type: "all_exhausted",
      bookingId: booking.id,
      bookingCode: booking.bookingCode,
      serviceTitle: booking.serviceTitle,
      amount: booking.agreedAmount,
      clientUserId: booking.clientId,
      clientName: booking.clientName,
    });

    return { advanced: true, nextOfferId: null, exhausted: true };
  });

  // Dispatch notifications outside the transaction
  for (const item of notificationsToSend) {
    if (item.type === "next_offer" && item.nextArtisanUserId) {
      const title = `New Dispatch Offer (${item.serviceTitle})`;
      const body = `${item.clientName} needs a pro now — ₦${item.amount.toLocaleString()}. Respond within ${OFFER_WINDOW_SECONDS}s.`;
      await Promise.allSettled([
        createNotification({
          recipientUserId: item.nextArtisanUserId,
          recipientRole: "artisan",
          type: "dispatch_offer",
          title,
          body,
          data: { bookingId: item.bookingId, route: "/job-radar" },
        }),
        sendExpoPushToUser({
          userId: item.nextArtisanUserId,
          title,
          body,
          data: { bookingId: item.bookingId, route: "/job-radar" },
        }),
      ]);
    } else if (item.type === "all_exhausted" && item.clientUserId) {
      const title = "No Pros Available Right Now";
      const body = `Nearby pros couldn't accept ${item.serviceTitle} right now. Try scheduling a later slot or posting a job.`;
      await Promise.allSettled([
        createNotification({
          recipientUserId: item.clientUserId,
          recipientRole: "client",
          type: "dispatch_exhausted",
          title,
          body,
          data: { bookingId: item.bookingId, route: "/(tabs)/jobs" },
        }),
        sendExpoPushToUser({
          userId: item.clientUserId,
          title,
          body,
          data: { bookingId: item.bookingId, route: "/(tabs)/jobs" },
        }),
      ]);
    }
  }

  return outcome;
}

/**
 * Global sweep: finds all bookings with an overdue `offered` offer and cascades them
 * to the next queued artisan (or expires them if exhausted).
 */
export async function cascadeExpiredBookingOffers(): Promise<number> {
  const now = new Date();
  const overdueOffers = await db
    .select({ bookingId: bookingOffers.bookingId })
    .from(bookingOffers)
    .where(
      and(
        eq(bookingOffers.status, "offered"),
        lte(bookingOffers.expiresAt, now)
      )
    );

  const uniqueBookingIds = Array.from(
    new Set(overdueOffers.map((o) => o.bookingId))
  );

  let advancedCount = 0;
  for (const bookingId of uniqueBookingIds) {
    const res = await advanceOfferWaveForBooking(bookingId).catch(() => null);
    if (res?.advanced) advancedCount += 1;
  }

  return advancedCount;
}
