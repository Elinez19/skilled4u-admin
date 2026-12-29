import { NextRequest, NextResponse } from "next/server";
import { and, eq, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db, withTransaction } from "@/db";
import { artisans, bookingOffers, bookings } from "@/db/schema";
import { protectMutationApi } from "@/lib/arcjet";
import { requireAuth } from "@/lib/auth-guard";
import { serializeBookingForCaller } from "@/lib/booking-lifecycle";
import {
  POST_ACCEPT_PAYMENT_TTL_MINUTES,
  advanceOfferWaveForBooking,
} from "@/lib/booking-offers";
import { isArtisanVerified } from "@/lib/kyc-lifecycle";
import { createNotification, sendExpoPushToUser } from "@/lib/notifications";

const respondSchema = z.object({
  action: z.enum(["accept", "decline"]),
});

/**
 * POST /api/v1/bookings/offers/[id]/respond
 * Artisan responds to an exclusive dispatch offer:
 * - `accept`: locks booking, transitions `pending -> accepted`, sets 10-min customer payment window, supersedes all other candidates, notifies customer.
 * - `decline`: marks offer `declined` and immediately cascades to Candidate #rank+1.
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

    const { id: offerId } = await context.params;
    const rawBody = await req.json().catch(() => ({}));
    const parsed = respondSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "action must be 'accept' or 'decline'", code: "VALIDATION_ERROR" },
        { status: 400 }
      );
    }

    const caller = guard.auth.user;
    const [artisanProfile] = await db
      .select()
      .from(artisans)
      .where(
        or(
          eq(artisans.userId, caller.id),
          sql`lower(${artisans.email}) = ${caller.email.toLowerCase()}`
        )
      )
      .limit(1);

    if (!artisanProfile || !isArtisanVerified(artisanProfile, caller)) {
      return NextResponse.json(
        {
          error: "Only verified artisans can respond to dispatch offers.",
          code: "KYC_NOT_VERIFIED",
        },
        { status: 403 }
      );
    }

    const action = parsed.data.action;

    if (action === "decline") {
      const [declined] = await db
        .update(bookingOffers)
        .set({ status: "declined", respondedAt: new Date() })
        .where(
          and(
            eq(bookingOffers.id, offerId),
            eq(bookingOffers.artisanId, artisanProfile.id),
            eq(bookingOffers.status, "offered")
          )
        )
        .returning();

      if (!declined) {
        return NextResponse.json(
          { error: "Offer is no longer active or already expired.", code: "OFFER_EXPIRED" },
          { status: 409 }
        );
      }

      const cascade = await advanceOfferWaveForBooking(declined.bookingId);
      return NextResponse.json({
        data: {
          status: "declined",
          cascaded: cascade.advanced,
          exhausted: cascade.exhausted,
        },
      });
    }

    // Action: ACCEPT
    const accepted = await withTransaction(async (tx) => {
      const [offer] = await tx
        .select()
        .from(bookingOffers)
        .where(
          and(
            eq(bookingOffers.id, offerId),
            eq(bookingOffers.artisanId, artisanProfile.id)
          )
        )
        .for("update")
        .limit(1);

      if (!offer) {
        throw Object.assign(new Error("Offer not found."), {
          status: 404,
          code: "NOT_FOUND",
        });
      }

      const now = new Date();
      if (
        offer.status !== "offered" ||
        (offer.expiresAt && offer.expiresAt.getTime() <= now.getTime())
      ) {
        throw Object.assign(
          new Error("This dispatch offer has already expired or been reassigned."),
          { status: 409, code: "OFFER_EXPIRED" }
        );
      }

      const [bk] = await tx
        .select()
        .from(bookings)
        .where(eq(bookings.id, offer.bookingId))
        .for("update")
        .limit(1);

      if (!bk || bk.status !== "pending") {
        throw Object.assign(
          new Error("This booking is no longer awaiting acceptance."),
          { status: 409, code: "BOOKING_NO_LONGER_PENDING" }
        );
      }

      const paymentWindowEnds = new Date(
        now.getTime() + POST_ACCEPT_PAYMENT_TTL_MINUTES * 60_000
      );

      await tx
        .update(bookingOffers)
        .set({ status: "accepted", respondedAt: now })
        .where(eq(bookingOffers.id, offer.id));

      await tx
        .update(bookingOffers)
        .set({ status: "superseded", respondedAt: now })
        .where(
          and(
            eq(bookingOffers.bookingId, bk.id),
            ne(bookingOffers.id, offer.id)
          )
        );

      const [updatedBooking] = await tx
        .update(bookings)
        .set({
          artisanId: artisanProfile.id,
          artisanName: artisanProfile.name,
          status: "accepted",
          acceptedAt: now,
          offerExpiresAt: null,
          holdExpiresAt:
            bk.paymentStatus === "unpaid" ? paymentWindowEnds : null,
          updatedAt: now,
          version: bk.version + 1,
        })
        .where(eq(bookings.id, bk.id))
        .returning();

      return updatedBooking;
    });

    if (accepted.clientId) {
      const title = `${artisanProfile.name} Accepted Your Dispatch!`;
      const body =
        accepted.paymentStatus === "unpaid"
          ? `Complete escrow payment (₦${accepted.agreedAmount.toLocaleString()}) within ${POST_ACCEPT_PAYMENT_TTL_MINUTES} mins to dispatch your pro.`
          : `${artisanProfile.name} is preparing to head to your location.`;
      await Promise.allSettled([
        createNotification({
          recipientUserId: accepted.clientId,
          recipientRole: "client",
          type: "booking_accepted",
          title,
          body,
          data: {
            bookingId: accepted.id,
            route: `/booking-tracking/${accepted.id}`,
          },
        }),
        sendExpoPushToUser({
          userId: accepted.clientId,
          title,
          body,
          data: {
            bookingId: accepted.id,
            route: `/booking-tracking/${accepted.id}`,
          },
        }),
      ]);
    }

    return NextResponse.json({
      data: serializeBookingForCaller(accepted, {
        viewerRole: "artisan",
        viewerUserId: caller.id,
      }),
    });
  } catch (error) {
    const status = (error as { status?: number })?.status;
    const code = (error as { code?: string })?.code;
    if (status && code) {
      return NextResponse.json(
        { error: (error as Error).message, code },
        { status }
      );
    }
    console.error("POST /api/v1/bookings/offers/[id]/respond error:", error);
    return NextResponse.json(
      { error: "Failed to respond to dispatch offer" },
      { status: 500 }
    );
  }
}
