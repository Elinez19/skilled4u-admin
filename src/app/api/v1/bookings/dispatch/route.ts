import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { and, eq, gt, inArray, lt } from "drizzle-orm";
import { z } from "zod";
import { db, withTransaction } from "@/db";
import { artisans, bookingOffers, bookings, categories } from "@/db/schema";
import { protectBookingCreation, protectMutationApi } from "@/lib/arcjet";
import { normalizeUserRole, requireAuth } from "@/lib/auth-guard";
import {
  ACTIVE_SLOT_STATUSES,
  DEFAULT_BUFFER_MINUTES,
  DEFAULT_DURATION_MINUTES,
  MAX_CONCURRENT_PENDING_PER_CLIENT,
  expireStaleBookingHolds,
  haversineKm,
  parseBookingTimeWindow,
  serializeBookingForCaller,
} from "@/lib/booking-lifecycle";
import { OFFER_WINDOW_SECONDS } from "@/lib/booking-offers";
import { prepareHandshakePinStorage } from "@/lib/booking-pin";
import {
  computeAuthoritativeBookingPrice,
  getPlatformCommissionPercent,
} from "@/lib/booking-pricing";
import { createNotification, sendExpoPushToUser } from "@/lib/notifications";

const dispatchSchema = z.object({
  categoryId: z.string().trim().max(80).optional().nullable(),
  trade: z.string().trim().min(2).max(80),
  serviceTitle: z.string().trim().min(2).max(160).optional(),
  description: z.string().trim().max(2000).optional(),
  mode: z.enum(["express", "scheduled"]).optional().default("express"),
  address: z.string().trim().min(3).max(240),
  latitude: z.coerce.number().min(-90).max(90).optional(),
  longitude: z.coerce.number().min(-180).max(180).optional(),
  bringMaterials: z.boolean().optional().default(false),
  timezoneOffsetMinutes: z.coerce.number().int().min(-720).max(840).optional(),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
});

/**
 * POST /api/v1/bookings/dispatch
 * Uber-style Pay-After-Accept Instant Dispatch Offer Cascade:
 * 1. Matches up to 5 verified, online, non-busy artisans sorted by proximity + rating.
 * 2. Creates a `pending` booking assigned to Candidate #1 with a 90s exclusive offer window.
 * 3. Queues Candidates #2..#5 in `booking_offers` so decline/timeout auto-cascades seamlessly.
 * 4. Customer only pays into escrow AFTER an artisan accepts (preventing NGN bank transfer refund traps).
 */
export async function POST(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const guard = await requireAuth(req);
    if (!guard.ok) return guard.response;

    const caller = guard.auth.user;
    const callerRole = normalizeUserRole(caller.role);

    if (callerRole === "artisan") {
      return NextResponse.json(
        {
          error:
            "Artisan accounts cannot request customer dispatch. Please sign in with a customer account.",
          code: "FORBIDDEN_ROLE",
        },
        { status: 403 }
      );
    }

    if (callerRole !== "admin" && !caller.emailVerified) {
      return NextResponse.json(
        {
          error: "Please verify your email address before requesting dispatch.",
          code: "EMAIL_NOT_VERIFIED",
        },
        { status: 403 }
      );
    }

    if (callerRole !== "admin") {
      const rateBlocked = await protectBookingCreation(req, caller.id);
      if (rateBlocked) return rateBlocked;
    }

    const rawBody = await req.json().catch(() => ({}));
    const parsed = dispatchSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "Invalid dispatch payload",
          code: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const headerIdem = req.headers.get("idempotency-key")?.trim();
    const idempotencyKey =
      (headerIdem && headerIdem.length >= 8 ? headerIdem.slice(0, 128) : null) ||
      data.idempotencyKey ||
      null;

    await expireStaleBookingHolds(db).catch(() => {});

    const now = new Date();
    const standardStart = new Date(now.getTime() + 30 * 60_000);
    const windowRes = parseBookingTimeWindow({
      bookingMode: data.mode,
      scheduledStartAt:
        data.mode === "scheduled" ? standardStart.toISOString() : undefined,
      timezoneOffsetMinutes: data.timezoneOffsetMinutes,
      now,
    });
    if (!windowRes.ok) {
      return NextResponse.json(
        { error: windowRes.error, code: windowRes.code },
        { status: windowRes.status }
      );
    }
    const slot = windowRes.window;

    // 1. Find verified, online (for express), non-busy candidates
    const verifiedCandidates = await db
      .select()
      .from(artisans)
      .where(
        and(
          eq(artisans.kycStatus, "verified"),
          ...(data.mode === "express" ? [eq(artisans.isOnline, true)] : [])
        )
      );

    const candidateIds = verifiedCandidates.map((a) => a.id);
    const windowEnd = new Date(
      now.getTime() +
        (DEFAULT_DURATION_MINUTES + DEFAULT_BUFFER_MINUTES) * 60_000
    );
    const activeConflicts =
      candidateIds.length > 0
        ? await db
            .select({ artisanId: bookings.artisanId })
            .from(bookings)
            .where(
              and(
                inArray(bookings.artisanId, candidateIds),
                inArray(bookings.status, ACTIVE_SLOT_STATUSES),
                lt(bookings.scheduledStartAt, windowEnd),
                gt(bookings.scheduledEndAt, now)
              )
            )
        : [];
    const busySet = new Set(activeConflicts.map((c) => c.artisanId));
    const tradeWord = data.trade.toLowerCase().split(/[\s/]+/)[0] || "";

    const ranked = verifiedCandidates
      .filter((art) => {
        if (busySet.has(art.id)) return false;
        if (art.userId === caller.id) return false;
        if (data.categoryId && art.categoryId === data.categoryId) return true;
        if (!tradeWord) return true;
        return (
          art.trade.toLowerCase().includes(tradeWord) ||
          art.serviceKey.toLowerCase().includes(tradeWord)
        );
      })
      .map((art) => {
        const distKm =
          typeof data.latitude === "number" &&
          typeof data.longitude === "number"
            ? haversineKm(data.latitude, data.longitude, art.latitude, art.longitude)
            : Number.parseFloat(art.distance) || 2.5;
        const etaMinutes = Math.max(8, Math.min(45, Math.round(distKm * 4 + 6)));
        return { art, distKm, etaMinutes };
      })
      .sort((a, b) => a.distKm - b.distKm || b.art.rating - a.art.rating)
      .slice(0, 5);

    if (ranked.length === 0) {
      return NextResponse.json(
        {
          error: `No verified ${data.trade.toLowerCase()} artisans are available right now. Try posting a job to receive quotes instead.`,
          code: "NO_ARTISANS_AVAILABLE",
        },
        { status: 409 }
      );
    }

    const commissionPercent = await getPlatformCommissionPercent();
    const first = ranked[0];
    let categoryBasePrice: number | null = null;
    const effectiveCategoryId = data.categoryId || first.art.categoryId || null;
    if (effectiveCategoryId) {
      const [catRow] = await db
        .select({ basePrice: categories.basePrice })
        .from(categories)
        .where(eq(categories.id, effectiveCategoryId))
        .limit(1);
      categoryBasePrice = catRow?.basePrice ?? null;
    }

    const priceRes = computeAuthoritativeBookingPrice({
      artisanHourlyRateNumeric: first.art.hourlyRateNumeric,
      categoryBasePrice,
      bookingMode: slot.bookingMode,
      bringMaterials: data.bringMaterials,
      commissionPercent,
    });
    if (!priceRes.ok) {
      return NextResponse.json(
        { error: priceRes.error, code: priceRes.code },
        { status: priceRes.status }
      );
    }

    const offerExpiresAt = new Date(now.getTime() + OFFER_WINDOW_SECONDS * 1000);
    const holdExpiresAt = new Date(
      now.getTime() + (OFFER_WINDOW_SECONDS + 30) * 1000
    );

    const created = await withTransaction(async (tx) => {
      if (idempotencyKey) {
        const [existing] = await tx
          .select()
          .from(bookings)
          .where(
            and(
              eq(bookings.clientId, caller.id),
              eq(bookings.idempotencyKey, idempotencyKey)
            )
          )
          .limit(1);
        if (existing) {
          const existingOffers = await tx
            .select()
            .from(bookingOffers)
            .where(eq(bookingOffers.bookingId, existing.id));
          return { booking: existing, offers: existingOffers, idempotent: true };
        }
      }

      if (callerRole !== "admin") {
        const pendingForClient = await tx
          .select({ id: bookings.id })
          .from(bookings)
          .where(
            and(
              eq(bookings.clientId, caller.id),
              eq(bookings.status, "pending")
            )
          );
        if (pendingForClient.length >= MAX_CONCURRENT_PENDING_PER_CLIENT) {
          throw Object.assign(
            new Error(
              `You already have ${MAX_CONCURRENT_PENDING_PER_CLIENT} pending bookings awaiting confirmation.`
            ),
            { status: 429, code: "TOO_MANY_PENDING_BOOKINGS" }
          );
        }
      }

      // Lock first candidate artisan
      await tx
        .select({ id: artisans.id })
        .from(artisans)
        .where(eq(artisans.id, first.art.id))
        .for("update")
        .limit(1);

      const bookingId = `bk_${crypto.randomUUID()}`;
      const bookingCode = `S4U-${new Date().getFullYear()}-${crypto
        .randomBytes(3)
        .toString("hex")
        .toUpperCase()}`;
      const pinBundle = prepareHandshakePinStorage(bookingId);
      const serviceTitle = data.serviceTitle || `${data.trade} Dispatch`;

      const [bk] = await tx
        .insert(bookings)
        .values({
          id: bookingId,
          bookingCode,
          clientId: caller.id,
          clientName: caller.name,
          clientEmail: caller.email.toLowerCase(),
          clientPhone: caller.phone || "+234 800 000 0000",
          artisanId: first.art.id,
          artisanName: first.art.name,
          categoryId: effectiveCategoryId,
          serviceTitle,
          description: data.description || serviceTitle,
          status: "pending",
          bookingMode: slot.bookingMode,
          scheduledDate: slot.scheduledDate,
          scheduledTime: slot.scheduledTime,
          scheduledStartAt: slot.scheduledStartAt,
          scheduledEndAt: slot.scheduledEndAt,
          durationMinutes: slot.durationMinutes,
          bufferMinutes: slot.bufferMinutes,
          holdExpiresAt,
          offerExpiresAt,
          idempotencyKey,
          version: 1,
          address: data.address,
          agreedAmount: priceRes.breakdown.totalAmount,
          pricingBreakdown: priceRes.breakdown,
          paymentStatus: "unpaid",
          handshakePinHash: pinBundle.handshakePinHash,
          handshakePinEncrypted: pinBundle.handshakePinEncrypted,
        })
        .returning();

      const offerRows = await tx
        .insert(bookingOffers)
        .values(
          ranked.map((item, index) => ({
            id: `bof_${crypto.randomUUID().slice(0, 12)}`,
            bookingId: bk.id,
            artisanId: item.art.id,
            candidateRank: index + 1,
            distanceKm: item.distKm,
            etaMinutes: item.etaMinutes,
            status: index === 0 ? "offered" : "queued",
            offeredAt: index === 0 ? now : null,
            expiresAt: index === 0 ? offerExpiresAt : null,
          }))
        )
        .returning();

      return { booking: bk, offers: offerRows, idempotent: false };
    });

    if (!created.idempotent && first.art.userId) {
      const title = `Incoming Dispatch Offer: ${created.booking.serviceTitle}`;
      const body = `${caller.name} needs a ${data.trade.toLowerCase()} (${first.distKm.toFixed(1)} km away) • ₦${created.booking.agreedAmount.toLocaleString()}. Respond in ${OFFER_WINDOW_SECONDS}s.`;
      await Promise.allSettled([
        createNotification({
          recipientUserId: first.art.userId,
          recipientRole: "artisan",
          type: "dispatch_offer",
          title,
          body,
          data: { bookingId: created.booking.id, route: "/job-radar" },
        }),
        sendExpoPushToUser({
          userId: first.art.userId,
          title,
          body,
          data: { bookingId: created.booking.id, route: "/job-radar" },
        }),
      ]);
    }

    return NextResponse.json(
      {
        data: {
          booking: serializeBookingForCaller(created.booking, {
            viewerRole: callerRole,
            viewerUserId: caller.id,
          }),
          wave: {
            totalCandidates: created.offers.length,
            activeCandidateRank: 1,
            activeArtisan: {
              id: first.art.id,
              name: first.art.name,
              trade: first.art.trade,
              rating: first.art.rating,
              distance: `${first.distKm.toFixed(1)} km`,
              etaMinutes: first.etaMinutes,
              hourlyRate: first.art.hourlyRate,
            },
            offerExpiresAt: offerExpiresAt.toISOString(),
            payAfterAccept: true,
          },
        },
        ...(created.idempotent ? { idempotent: true } : {}),
      },
      { status: created.idempotent ? 200 : 201 }
    );
  } catch (error) {
    const status = (error as { status?: number })?.status;
    const code = (error as { code?: string })?.code;
    if (status && code) {
      return NextResponse.json(
        { error: (error as Error).message, code },
        { status }
      );
    }
    console.error("POST /api/v1/bookings/dispatch error:", error);
    return NextResponse.json(
      { error: "Failed to start instant dispatch wave" },
      { status: 500 }
    );
  }
}
