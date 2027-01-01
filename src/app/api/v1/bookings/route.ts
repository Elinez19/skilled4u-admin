import crypto from "node:crypto";
import { NextRequest, NextResponse, connection } from "next/server";
import { and, desc, eq, gt, inArray, lt, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  db,
  extractPgConstraintName,
  extractPgErrorCode,
  withTransaction,
} from "@/db";
import {
  artisans,
  bookings,
  categories,
  payments,
  promoRedemptions,
  reviews,
  user as userTable,
  type BookingRow,
  type CanonicalBookingStatus,
} from "@/db/schema";
import { protectBookingCreation, protectMutationApi } from "@/lib/arcjet";
import { normalizeUserRole, requireAdmin, requireAuth } from "@/lib/auth-guard";
import {
  ACTIVE_SLOT_STATUSES,
  LIVE_EXECUTION_STATUSES,
  MAX_CONCURRENT_PENDING_PER_CLIENT,
  expireStaleBookingHolds,
  parseBookingTimeWindow,
  serializeBookingForCaller,
  validateBookingTransition,
} from "@/lib/booking-lifecycle";
import {
  MAX_PIN_FAILED_ATTEMPTS,
  PIN_LOCKOUT_MS,
  prepareHandshakePinStorage,
  verifyHandshakePin,
} from "@/lib/booking-pin";
import {
  computeAuthoritativeBookingPrice,
  getPlatformCommissionPercent,
} from "@/lib/booking-pricing";
import { isArtisanVerified } from "@/lib/kyc-lifecycle";
import { notifyBookingLifecycleEvent } from "@/lib/notifications";
import {
  executePaymentRefund,
  scheduleAutoReleaseForCompletedBooking,
} from "@/lib/payment-settlement";

const BOOKING_STATUSES = [
  "pending",
  "accepted",
  "en_route",
  "arrived",
  "in_progress",
  "completed",
  "cancelled",
  "expired",
  "disputed",
] as const;

const PAYMENT_STATUSES = [
  "unpaid",
  "escrowed",
  "released",
  "refunded",
  "refund_pending",
] as const;

const createBookingSchema = z.object({
  clientId: z.string().trim().max(80).optional().nullable(),
  clientName: z.string().trim().min(1).max(120).optional(),
  clientEmail: z.string().trim().email().optional(),
  clientPhone: z.string().trim().max(32).optional(),
  artisanId: z.string().trim().min(1, "artisanId is required"),
  artisanName: z.string().trim().max(120).optional(),
  categoryId: z.string().trim().max(80).optional().nullable(),
  serviceTitle: z.string().trim().min(1, "serviceTitle is required").max(160),
  description: z.string().trim().max(2000).optional(),
  bookingMode: z.enum(["express", "scheduled"]).optional(),
  scheduledDate: z.string().trim().max(40).optional(),
  scheduledTime: z.string().trim().max(40).optional(),
  scheduledStartAt: z.string().trim().max(64).optional(),
  durationMinutes: z.coerce.number().int().min(30).max(480).optional(),
  timezoneOffsetMinutes: z.coerce.number().int().min(-720).max(840).optional(),
  bringMaterials: z.boolean().optional().default(false),
  promoCode: z.string().trim().max(40).optional().nullable(),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
  expectedTotal: z.coerce.number().int().positive().max(50_000_000).optional(),
  address: z.string().trim().max(240).optional(),
  // Optional: only respected for Admin manual dispatches; ignored for client requests (server computes authoritative price)
  agreedAmount: z.coerce
    .number()
    .int("agreedAmount must be a whole number")
    .positive("agreedAmount must be greater than zero")
    .max(50_000_000, "agreedAmount exceeds maximum allowed limit")
    .optional(),
});

const patchBookingSchema = z.object({
  id: z.string().trim().min(1, "Booking id is required"),
  status: z.enum(BOOKING_STATUSES).optional(),
  expectedVersion: z.coerce.number().int().positive().optional(),
  completionPin: z.string().trim().max(10).optional(),
  cancellationReason: z.string().trim().max(500).optional(),
  paymentStatus: z.enum(PAYMENT_STATUSES).optional(),
  clientId: z.string().trim().max(80).optional().nullable(),
  clientName: z.string().trim().min(1).max(120).optional(),
  clientEmail: z.string().trim().email().optional(),
  clientPhone: z.string().trim().max(32).optional(),
  address: z.string().trim().max(240).optional(),
  categoryId: z.string().trim().max(80).optional().nullable(),
  serviceTitle: z.string().trim().min(1).max(160).optional(),
  artisanId: z.string().trim().min(1).max(80).optional(),
  artisanName: z.string().trim().min(1).max(120).optional(),
  bookingMode: z.enum(["express", "scheduled"]).optional(),
  scheduledDate: z.string().trim().max(40).optional(),
  scheduledTime: z.string().trim().max(40).optional(),
  scheduledStartAt: z.string().trim().max(64).optional(),
  agreedAmount: z.coerce
    .number()
    .int("agreedAmount must be a whole number")
    .positive("agreedAmount must be greater than zero")
    .max(50_000_000)
    .optional(),
});

class BookingApiError extends Error {
  status: number;
  code: string;
  extra?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    extra?: Record<string, unknown>
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

async function attachBookingReviewStatus(
  rows: BookingRow[],
  viewerRole: "admin" | "artisan" | "client",
  viewerUserId: string
) {
  if (rows.length === 0) return [];
  const bookingIds = rows.map((r) => r.id);
  const reviewRows = await db
    .select({
      id: reviews.id,
      bookingId: reviews.bookingId,
      rating: reviews.rating,
    })
    .from(reviews)
    .where(inArray(reviews.bookingId, bookingIds));

  const reviewByBookingId = new Map<string, { id: string; rating: number }>();
  for (const rev of reviewRows) {
    if (rev.bookingId) {
      reviewByBookingId.set(rev.bookingId, {
        id: rev.id,
        rating: rev.rating,
      });
    }
  }

  return rows.map((row) => {
    const rev = reviewByBookingId.get(row.id);
    const serialized = serializeBookingForCaller(row, {
      viewerRole,
      viewerUserId,
    });
    return {
      ...serialized,
      hasReview: Boolean(rev),
      reviewId: rev?.id ?? null,
      reviewRating: rev?.rating ?? null,
    };
  });
}

async function findAlternativeArtisans(
  excludeArtisanId: string,
  trade: string,
  windowStart: Date,
  windowEnd: Date,
  isExpress: boolean
) {
  const candidates = await db
    .select({
      id: artisans.id,
      name: artisans.name,
      trade: artisans.trade,
      rating: artisans.rating,
      hourlyRate: artisans.hourlyRate,
      hourlyRateNumeric: artisans.hourlyRateNumeric,
      isOnline: artisans.isOnline,
      kycStatus: artisans.kycStatus,
      distance: artisans.distance,
    })
    .from(artisans)
    .where(
      and(
        ne(artisans.id, excludeArtisanId),
        eq(artisans.kycStatus, "verified"),
        ...(isExpress ? [eq(artisans.isOnline, true)] : [])
      )
    )
    .orderBy(desc(artisans.rating))
    .limit(12);

  if (candidates.length === 0) return [];
  const candidateIds = candidates.map((c) => c.id);
  const overlapping = await db
    .select({ artisanId: bookings.artisanId })
    .from(bookings)
    .where(
      and(
        inArray(bookings.artisanId, candidateIds),
        inArray(bookings.status, ACTIVE_SLOT_STATUSES),
        lt(bookings.scheduledStartAt, windowEnd),
        gt(bookings.scheduledEndAt, windowStart)
      )
    );
  const busySet = new Set(overlapping.map((o) => o.artisanId));
  const tradeWord = trade.toLowerCase().split(" ")[0] || "";

  return candidates
    .filter((c) => !busySet.has(c.id))
    .sort((a, b) => {
      const aMatch = a.trade.toLowerCase().includes(tradeWord) ? 1 : 0;
      const bMatch = b.trade.toLowerCase().includes(tradeWord) ? 1 : 0;
      return bMatch - aMatch || b.rating - a.rating;
    })
    .slice(0, 3)
    .map((c) => ({
      id: c.id,
      name: c.name,
      trade: c.trade,
      rating: c.rating,
      hourlyRate: c.hourlyRate,
      isOnline: c.isOnline,
      distance: c.distance,
    }));
}

export async function GET(req: NextRequest) {
  try {
    await connection();
  } catch {
    // Direct invocation outside Next.js request store
  }

  try {
    const guard = await requireAuth(req);
    if (!guard.ok) return guard.response;

    const { user } = guard.auth;
    const role = normalizeUserRole(user.role);
    const lowerEmail = user.email.toLowerCase();

    // Opportunistically expire overdue pending holds so callers see fresh status
    await expireStaleBookingHolds(db).catch(() => {});

    if (role === "admin") {
      const rows = await db
        .select()
        .from(bookings)
        .orderBy(desc(bookings.createdAt));
      return NextResponse.json({
        data: await attachBookingReviewStatus(rows, "admin", user.id),
      });
    }

    if (role === "artisan") {
      const [artisanProfile] = await db
        .select({ id: artisans.id })
        .from(artisans)
        .where(
          or(
            eq(artisans.userId, user.id),
            sql`lower(${artisans.email}) = ${lowerEmail}`
          )
        )
        .limit(1);

      if (!artisanProfile) {
        return NextResponse.json({ data: [] });
      }

      const rows = await db
        .select()
        .from(bookings)
        .where(eq(bookings.artisanId, artisanProfile.id))
        .orderBy(desc(bookings.createdAt));
      return NextResponse.json({
        data: await attachBookingReviewStatus(rows, "artisan", user.id),
      });
    }

    const rows = await db
      .select()
      .from(bookings)
      .where(
        or(
          eq(bookings.clientId, user.id),
          sql`lower(${bookings.clientEmail}) = ${lowerEmail}`
        )
      )
      .orderBy(desc(bookings.createdAt));

    return NextResponse.json({
      data: await attachBookingReviewStatus(rows, "client", user.id),
    });
  } catch (error) {
    if (
      (error as { digest?: string })?.digest === "NEXT_PRERENDER_INTERRUPTED"
    ) {
      throw error;
    }
    console.error("GET /api/v1/bookings error:", error);
    return NextResponse.json(
      { error: "Failed to fetch bookings" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const guard = await requireAuth(req);
    if (!guard.ok) return guard.response;

    const caller = guard.auth.user;
    const callerRole = normalizeUserRole(caller.role);
    const isAdmin = callerRole === "admin";

    if (!isAdmin) {
      const rateBlocked = await protectBookingCreation(req, caller.id);
      if (rateBlocked) return rateBlocked;
    }

    const rawBody = await req.json().catch(() => ({}));
    const parsed = createBookingSchema.safeParse(rawBody);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message || "Invalid booking request data",
          code: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const headerIdempotency = req.headers.get("idempotency-key")?.trim();
    const idempotencyKey =
      (headerIdempotency && headerIdempotency.length >= 8
        ? headerIdempotency.slice(0, 128)
        : null) ||
      data.idempotencyKey ||
      null;

    // Customers must verify their email before creating bookings
    if (!isAdmin && !caller.emailVerified) {
      return NextResponse.json(
        {
          error: "Please verify your email address before booking an artisan.",
          code: "EMAIL_NOT_VERIFIED",
        },
        { status: 403 }
      );
    }

    // Artisans cannot place customer bookings under an artisan account
    if (callerRole === "artisan") {
      return NextResponse.json(
        {
          error:
            "Artisan accounts cannot place customer service bookings. Please use a Customer account.",
          code: "FORBIDDEN_ROLE",
        },
        { status: 403 }
      );
    }

    // Parse & strictly validate schedule window (reject past dates/malformed times)
    const windowRes = parseBookingTimeWindow({
      bookingMode: data.bookingMode,
      scheduledDate: data.scheduledDate,
      scheduledTime: data.scheduledTime,
      scheduledStartAt: data.scheduledStartAt,
      durationMinutes: data.durationMinutes,
      timezoneOffsetMinutes: data.timezoneOffsetMinutes,
      allowPastForAdmin: isAdmin,
    });

    if (!windowRes.ok) {
      return NextResponse.json(
        { error: windowRes.error, code: windowRes.code },
        { status: windowRes.status }
      );
    }
    const slot = windowRes.window;

    const commissionPercent = await getPlatformCommissionPercent();
    const resolvedClientName = data.clientName || caller.name;
    const resolvedClientEmail = (
      isAdmin && data.clientEmail ? data.clientEmail : caller.email
    )
      .trim()
      .toLowerCase();
    const resolvedClientId = isAdmin ? data.clientId || null : caller.id;

    let result: {
      booking: BookingRow;
      idempotentHit: boolean;
      artisanUserId: string | null;
      artisanTrade: string;
    };

    try {
      result = await withTransaction(async (tx) => {
        // 1. Idempotency check inside transaction
        if (idempotencyKey && resolvedClientId) {
          const [existingIdem] = await tx
            .select()
            .from(bookings)
            .where(
              and(
                eq(bookings.clientId, resolvedClientId),
                eq(bookings.idempotencyKey, idempotencyKey)
              )
            )
            .limit(1);

          if (existingIdem) {
            return {
              booking: existingIdem,
              idempotentHit: true,
              artisanUserId: null,
              artisanTrade: "",
            };
          }
        }

        // 2. Pessimistic row lock on target artisan — serializes ALL concurrent bookings for this artisan!
        const [targetArtisan] = await tx
          .select()
          .from(artisans)
          .where(eq(artisans.id, data.artisanId))
          .for("update")
          .limit(1);

        if (!targetArtisan) {
          throw new BookingApiError(
            404,
            "ARTISAN_NOT_FOUND",
            "Selected artisan could not be found."
          );
        }

        let targetArtisanUser: typeof userTable.$inferSelect | null = null;
        if (targetArtisan.userId) {
          const [foundUser] = await tx
            .select()
            .from(userTable)
            .where(eq(userTable.id, targetArtisan.userId))
            .limit(1);
          targetArtisanUser = foundUser || null;
        }

        if (!isAdmin && !isArtisanVerified(targetArtisan, targetArtisanUser)) {
          throw new BookingApiError(
            403,
            "ARTISAN_NOT_VERIFIED",
            "This artisan is not yet verified for live bookings. Please choose a NIN-verified artisan."
          );
        }

        if (!isAdmin && targetArtisan.userId === caller.id) {
          throw new BookingApiError(
            403,
            "SELF_BOOKING_FORBIDDEN",
            "You cannot create a booking with your own artisan profile."
          );
        }

        // Express Now requires the artisan to be actively Online
        if (!isAdmin && slot.bookingMode === "express" && !targetArtisan.isOnline) {
          throw new BookingApiError(
            409,
            "ARTISAN_OFFLINE",
            `${targetArtisan.name} is currently offline for Express Dispatch. You can schedule a later appointment or pick an online pro.`,
            { canScheduleLater: true }
          );
        }

        // 3. Atomically release any expired holds for this artisan BEFORE checking slot conflicts
        await expireStaleBookingHolds(tx, targetArtisan.id);

        // 4. Anti-DoS per-client pending reservation cap (prevents slot-squatting attacks)
        if (!isAdmin && resolvedClientId) {
          const pendingForClient = await tx
            .select({ id: bookings.id })
            .from(bookings)
            .where(
              and(
                eq(bookings.clientId, resolvedClientId),
                eq(bookings.status, "pending")
              )
            );

          if (pendingForClient.length >= MAX_CONCURRENT_PENDING_PER_CLIENT) {
            throw new BookingApiError(
              429,
              "TOO_MANY_PENDING_BOOKINGS",
              `You already have ${MAX_CONCURRENT_PENDING_PER_CLIENT} pending bookings awaiting confirmation. Please complete or cancel one before booking another.`
            );
          }
        }

        // 5. Check for overlapping active bookings on this artisan (same window + buffer)
        const overlappingBookings = await tx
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
              eq(bookings.artisanId, targetArtisan.id),
              inArray(bookings.status, ACTIVE_SLOT_STATUSES),
              lt(bookings.scheduledStartAt, slot.scheduledEndAt),
              gt(bookings.scheduledEndAt, slot.scheduledStartAt)
            )
          )
          .orderBy(desc(bookings.scheduledEndAt));

        if (overlappingBookings.length > 0) {
          const latestEnd = overlappingBookings[0].scheduledEndAt;
          throw new BookingApiError(
            409,
            "ARTISAN_SLOT_UNAVAILABLE",
            `${targetArtisan.name} is already booked during this time window. Please select another time slot or choose another available pro.`,
            {
              nextAvailableAt: latestEnd.toISOString(),
              conflictingStatus: overlappingBookings[0].status,
              artisanTrade: targetArtisan.trade,
            }
          );
        }

        // Extra guard for Express bookings: artisan cannot accept an express booking if already on a live job or another express booking
        if (slot.bookingMode === "express") {
          const [activeLiveOrExpress] = await tx
            .select({
              id: bookings.id,
              scheduledEndAt: bookings.scheduledEndAt,
            })
            .from(bookings)
            .where(
              and(
                eq(bookings.artisanId, targetArtisan.id),
                or(
                  inArray(bookings.status, LIVE_EXECUTION_STATUSES),
                  and(
                    eq(bookings.bookingMode, "express"),
                    inArray(bookings.status, ACTIVE_SLOT_STATUSES)
                  )
                )
              )
            )
            .limit(1);

          if (activeLiveOrExpress) {
            throw new BookingApiError(
              409,
              "ARTISAN_BUSY_ON_JOB",
              `${targetArtisan.name} is currently attending to another customer. Try scheduling a later slot or choose another pro.`,
              {
                nextAvailableAt: activeLiveOrExpress.scheduledEndAt.toISOString(),
                artisanTrade: targetArtisan.trade,
              }
            );
          }
        }

        // 6. Server-Authoritative Pricing & Single-Use Promo Validation
        let categoryBasePrice: number | null = null;
        const effectiveCategoryId =
          data.categoryId || targetArtisan.categoryId || null;
        if (effectiveCategoryId) {
          const [catRow] = await tx
            .select({ basePrice: categories.basePrice })
            .from(categories)
            .where(eq(categories.id, effectiveCategoryId))
            .limit(1);
          categoryBasePrice = catRow?.basePrice ?? null;
        }

        const normalizedPromo = (data.promoCode || "").trim().toUpperCase();
        let promoAlreadyRedeemed = false;
        if (
          !isAdmin &&
          normalizedPromo &&
          normalizedPromo !== "NONE" &&
          resolvedClientId
        ) {
          const [existingRedemption] = await tx
            .select({ id: promoRedemptions.id })
            .from(promoRedemptions)
            .where(
              and(
                eq(promoRedemptions.promoCode, normalizedPromo),
                eq(promoRedemptions.userId, resolvedClientId)
              )
            )
            .limit(1);
          promoAlreadyRedeemed = Boolean(existingRedemption);
        }

        const priceRes = computeAuthoritativeBookingPrice({
          artisanHourlyRateNumeric: targetArtisan.hourlyRateNumeric,
          categoryBasePrice,
          bookingMode: slot.bookingMode,
          bringMaterials: data.bringMaterials,
          promoCode: normalizedPromo || null,
          promoAlreadyRedeemed,
          commissionPercent,
        });

        if (!priceRes.ok) {
          throw new BookingApiError(
            priceRes.status,
            priceRes.code,
            priceRes.error
          );
        }

        // Admins may explicitly override agreedAmount for manual dispatch; non-admins ALWAYS use server-computed total
        const authoritativeAmount =
          isAdmin && typeof data.agreedAmount === "number"
            ? data.agreedAmount
            : priceRes.breakdown.totalAmount;

        // Optional optimistic price check from mobile UI
        if (
          !isAdmin &&
          typeof data.expectedTotal === "number" &&
          Math.abs(data.expectedTotal - authoritativeAmount) > 0
        ) {
          throw new BookingApiError(
            409,
            "PRICE_CHANGED",
            `Pricing has been updated to ₦${authoritativeAmount.toLocaleString()}. Please review the updated total and confirm again.`,
            {
              authoritativeTotal: authoritativeAmount,
              pricingBreakdown: priceRes.breakdown,
            }
          );
        }

        // 7. Create booking with cryptographically secure Handshake PIN
        const id = `bk_${crypto.randomUUID()}`;
        const bookingCode = `S4U-${new Date().getFullYear()}-${crypto
          .randomBytes(3)
          .toString("hex")
          .toUpperCase()}`;
        const pinBundle = prepareHandshakePinStorage(id);

        const [created] = await tx
          .insert(bookings)
          .values({
            id,
            bookingCode,
            clientId: resolvedClientId,
            clientName: resolvedClientName,
            clientEmail: resolvedClientEmail,
            clientPhone:
              data.clientPhone || caller.phone || "+234 800 000 0000",
            artisanId: targetArtisan.id,
            artisanName: targetArtisan.name || data.artisanName || "Skilled4U Pro",
            categoryId: effectiveCategoryId,
            serviceTitle: data.serviceTitle,
            description: data.description || data.serviceTitle,
            status: "pending",
            bookingMode: slot.bookingMode,
            scheduledDate: slot.scheduledDate,
            scheduledTime: slot.scheduledTime,
            scheduledStartAt: slot.scheduledStartAt,
            scheduledEndAt: slot.scheduledEndAt,
            durationMinutes: slot.durationMinutes,
            bufferMinutes: slot.bufferMinutes,
            holdExpiresAt: slot.holdExpiresAt,
            offerExpiresAt: slot.offerExpiresAt,
            idempotencyKey,
            version: 1,
            address: data.address || caller.address || "Abuja (Wuse II)",
            agreedAmount: authoritativeAmount,
            pricingBreakdown: priceRes.breakdown,
            promoCode: priceRes.breakdown.promoCode,
            paymentStatus: "unpaid",
            handshakePinHash: pinBundle.handshakePinHash,
            handshakePinEncrypted: pinBundle.handshakePinEncrypted,
          })
          .returning();

        // 8. Record single-use promo redemption atomically inside the same transaction
        if (
          !isAdmin &&
          priceRes.breakdown.promoCode &&
          priceRes.breakdown.promoDiscount > 0 &&
          resolvedClientId
        ) {
          await tx.insert(promoRedemptions).values({
            id: `prm_${crypto.randomUUID().slice(0, 12)}`,
            promoCode: priceRes.breakdown.promoCode,
            userId: resolvedClientId,
            bookingId: created.id,
            discountAmount: priceRes.breakdown.promoDiscount,
          });
        }

        return {
          booking: created,
          idempotentHit: false,
          artisanUserId: targetArtisan.userId,
          artisanTrade: targetArtisan.trade,
        };
      });
    } catch (txError) {
      if (txError instanceof BookingApiError) {
        let extra = txError.extra || {};
        if (
          txError.code === "ARTISAN_SLOT_UNAVAILABLE" ||
          txError.code === "ARTISAN_BUSY_ON_JOB" ||
          txError.code === "ARTISAN_OFFLINE"
        ) {
          const alternatives = await findAlternativeArtisans(
            data.artisanId,
            String(extra.artisanTrade || ""),
            slot.scheduledStartAt,
            slot.scheduledEndAt,
            slot.bookingMode === "express"
          ).catch(() => []);
          extra = { ...extra, alternativeArtisans: alternatives };
        }
        return NextResponse.json(
          { error: txError.message, code: txError.code, ...extra },
          { status: txError.status }
        );
      }

      const pgCode = extractPgErrorCode(txError);
      const constraint = extractPgConstraintName(txError);

      // PostgreSQL GIST exclusion constraint violation (23P01) or single-express/live-job unique violation
      if (
        pgCode === "23P01" ||
        constraint === "bookings_no_overlapping_active_slots" ||
        constraint === "bookings_artisan_single_express_uidx" ||
        constraint === "bookings_artisan_single_live_job_uidx"
      ) {
        const alternatives = await findAlternativeArtisans(
          data.artisanId,
          "",
          slot.scheduledStartAt,
          slot.scheduledEndAt,
          slot.bookingMode === "express"
        ).catch(() => []);
        return NextResponse.json(
          {
            error:
              "This artisan was just booked by another customer for this time slot. Please pick another time or choose an available pro.",
            code: "ARTISAN_SLOT_UNAVAILABLE",
            alternativeArtisans: alternatives,
          },
          { status: 409 }
        );
      }

      // Concurrent idempotent retry collision on bookings_client_idempotency_uidx
      if (
        pgCode === "23505" &&
        constraint === "bookings_client_idempotency_uidx" &&
        idempotencyKey &&
        resolvedClientId
      ) {
        const [existing] = await db
          .select()
          .from(bookings)
          .where(
            and(
              eq(bookings.clientId, resolvedClientId),
              eq(bookings.idempotencyKey, idempotencyKey)
            )
          )
          .limit(1);
        if (existing) {
          return NextResponse.json(
            {
              data: serializeBookingForCaller(existing, {
                viewerRole: callerRole,
                viewerUserId: caller.id,
              }),
              idempotent: true,
            },
            { status: 200 }
          );
        }
      }

      if (
        pgCode === "23505" &&
        constraint === "promo_redemptions_code_user_uidx"
      ) {
        return NextResponse.json(
          {
            error: "This promo code has already been redeemed on your account.",
            code: "PROMO_ALREADY_REDEEMED",
          },
          { status: 409 }
        );
      }

      throw txError;
    }

    if (!result.idempotentHit) {
      void notifyBookingLifecycleEvent({
        event: "created",
        bookingId: result.booking.id,
        bookingCode: result.booking.bookingCode,
        serviceTitle: result.booking.serviceTitle,
        clientUserId: result.booking.clientId,
        clientName: result.booking.clientName,
        artisanUserId: result.artisanUserId,
        artisanName: result.booking.artisanName,
        amount: result.booking.agreedAmount,
      });
    }

    return NextResponse.json(
      {
        data: serializeBookingForCaller(result.booking, {
          viewerRole: callerRole,
          viewerUserId: caller.id,
        }),
        ...(result.idempotentHit ? { idempotent: true } : {}),
      },
      { status: result.idempotentHit ? 200 : 201 }
    );
  } catch (error) {
    console.error("POST /api/v1/bookings error:", error);
    return NextResponse.json(
      { error: "Failed to create booking" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const guard = await requireAuth(req);
    if (!guard.ok) return guard.response;

    const rawBody = await req.json().catch(() => ({}));
    const parsed = patchBookingSchema.safeParse(rawBody);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message || "Invalid booking update payload",
          code: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const caller = guard.auth.user;
    const callerRole = normalizeUserRole(caller.role);
    const isAdmin = callerRole === "admin";
    const lowerCallerEmail = caller.email.toLowerCase();

    let txResult: {
      updated: BookingRow;
      previousStatus: string;
      artisanUserId: string | null;
      escrowedPaymentIdToRefund: string | null;
    };

    try {
      txResult = await withTransaction(async (tx) => {
        // 1. Lock booking row to serialize concurrent cancel-vs-accept or double-transition races
        const [existingBooking] = await tx
          .select()
          .from(bookings)
          .where(eq(bookings.id, data.id))
          .for("update")
          .limit(1);

        if (!existingBooking) {
          throw new BookingApiError(404, "NOT_FOUND", "Booking not found");
        }

        // Optimistic concurrency guard
        if (
          typeof data.expectedVersion === "number" &&
          existingBooking.version !== data.expectedVersion
        ) {
          throw new BookingApiError(
            409,
            "VERSION_CONFLICT",
            "This booking was just updated by another party. Refresh to see the latest status.",
            {
              currentVersion: existingBooking.version,
              currentStatus: existingBooking.status,
            }
          );
        }

        // Resolve ownership
        const isBookingClient =
          existingBooking.clientId === caller.id ||
          (!existingBooking.clientId &&
            existingBooking.clientEmail.toLowerCase() === lowerCallerEmail);

        let isAssignedArtisan = false;
        let callerArtisanProfile: typeof artisans.$inferSelect | null = null;
        if (callerRole === "artisan") {
          const [artisanProfile] = await tx
            .select()
            .from(artisans)
            .where(
              or(
                eq(artisans.userId, caller.id),
                sql`lower(${artisans.email}) = ${lowerCallerEmail}`
              )
            )
            .limit(1);
          callerArtisanProfile = artisanProfile || null;
          isAssignedArtisan = Boolean(
            artisanProfile && existingBooking.artisanId === artisanProfile.id
          );
        }

        if (!isAdmin && !isBookingClient && !isAssignedArtisan) {
          throw new BookingApiError(
            403,
            "FORBIDDEN",
            "Forbidden: You do not have permission to modify this booking."
          );
        }

        // Check if this unpaid pending/accepted booking already expired before allowing accept/start
        const now = new Date();
        if (
          (existingBooking.status === "pending" ||
            existingBooking.status === "accepted") &&
          ((existingBooking.paymentStatus === "unpaid" &&
            existingBooking.holdExpiresAt &&
            existingBooking.holdExpiresAt.getTime() <= now.getTime()) ||
            (existingBooking.status === "pending" &&
              existingBooking.bookingMode === "express" &&
              existingBooking.offerExpiresAt &&
              existingBooking.offerExpiresAt.getTime() <= now.getTime())) &&
          data.status &&
          data.status !== "cancelled" &&
          data.status !== "expired"
        ) {
          await expireStaleBookingHolds(tx, existingBooking.artisanId);
          throw new BookingApiError(
            409,
            "BOOKING_EXPIRED",
            "This booking reservation window has already expired."
          );
        }

        // Verify KYC before artisan accepts or starts work
        if (
          isAssignedArtisan &&
          data.status &&
          ["accepted", "en_route", "arrived", "in_progress"].includes(
            data.status
          ) &&
          !isArtisanVerified(callerArtisanProfile, caller)
        ) {
          throw new BookingApiError(
            403,
            "KYC_NOT_VERIFIED",
            "Your artisan KYC verification must be approved before you can accept or start jobs."
          );
        }

        const effectiveActorRole: "admin" | "artisan" | "client" = isAdmin
          ? "admin"
          : isAssignedArtisan
            ? "artisan"
            : "client";

        const updateData: Partial<typeof bookings.$inferInsert> = {
          updatedAt: now,
          version: existingBooking.version + 1,
        };

        // 2. Validate strict state transition matrix
        if (data.status && data.status !== existingBooking.status) {
          const decision = validateBookingTransition({
            currentStatus: existingBooking.status,
            nextStatus: data.status as CanonicalBookingStatus,
            actorRole: effectiveActorRole,
            paymentStatus: existingBooking.paymentStatus,
          });

          if (!decision.ok) {
            throw new BookingApiError(
              decision.status,
              decision.code,
              decision.error
            );
          }

          // Server-side 4-digit Handshake PIN verification for artisan job completion
          if (decision.requiresPin) {
            if (
              existingBooking.pinLockedUntil &&
              existingBooking.pinLockedUntil.getTime() > now.getTime()
            ) {
              const minsLeft = Math.max(
                1,
                Math.ceil(
                  (existingBooking.pinLockedUntil.getTime() - now.getTime()) /
                    60_000
                )
              );
              throw new BookingApiError(
                429,
                "PIN_LOCKED",
                `Too many incorrect Handshake PIN attempts. Please wait ${minsLeft} minute(s) or ask the customer to confirm completion in their app.`
              );
            }

            const providedPin = (data.completionPin || "").trim();
            if (!providedPin) {
              throw new BookingApiError(
                403,
                "PIN_REQUIRED",
                "Enter the customer's 4-digit Handshake Security PIN to complete this job."
              );
            }

            const pinValid = verifyHandshakePin(
              existingBooking.id,
              providedPin,
              existingBooking.handshakePinHash
            );

            if (!pinValid) {
              const nextAttempts = (existingBooking.pinFailedAttempts || 0) + 1;
              const lockedUntil =
                nextAttempts >= MAX_PIN_FAILED_ATTEMPTS
                  ? new Date(now.getTime() + PIN_LOCKOUT_MS)
                  : null;
              // Persist failed attempt outside rollback by committing? Wait: if we throw inside tx it rolls back!
              // So we throw a special PinFailure signal handled after tx or update via outer db!
              throw new BookingApiError(
                lockedUntil ? 429 : 403,
                lockedUntil ? "PIN_LOCKED" : "INVALID_PIN",
                lockedUntil
                  ? "Incorrect Handshake PIN entered 5 times. Verification locked for 15 minutes."
                  : `Incorrect Handshake PIN. ${MAX_PIN_FAILED_ATTEMPTS - nextAttempts} attempt(s) remaining.`,
                {
                  _recordPinFailure: true,
                  bookingId: existingBooking.id,
                  nextAttempts,
                  lockedUntilIso: lockedUntil?.toISOString() ?? null,
                  remainingAttempts: Math.max(
                    0,
                    MAX_PIN_FAILED_ATTEMPTS - nextAttempts
                  ),
                }
              );
            }

            updateData.pinVerifiedAt = now;
            updateData.pinFailedAttempts = 0;
            updateData.pinLockedUntil = null;
          }

          updateData.status = data.status;

          // Milestone timestamps + side effects
          if (data.status === "accepted") {
            updateData.acceptedAt = now;
            updateData.holdExpiresAt = null;
            updateData.offerExpiresAt = null;
          } else if (data.status === "en_route") {
            updateData.enRouteAt = now;
          } else if (data.status === "arrived") {
            updateData.arrivedAt = now;
          } else if (data.status === "in_progress") {
            updateData.startedAt = now;
          } else if (data.status === "completed") {
            updateData.completedAt = now;
          } else if (data.status === "cancelled") {
            updateData.cancelledAt = now;
            updateData.cancelledByRole = effectiveActorRole;
            if (data.cancellationReason) {
              updateData.cancellationReason = data.cancellationReason;
            }
          }
        }

        // 3. Admin field mutations & artisan reassignment conflict protection
        let targetArtisanId = existingBooking.artisanId;
        let nextStartAt = existingBooking.scheduledStartAt;
        let nextEndAt = existingBooking.scheduledEndAt;
        let slotOrArtisanChanged = false;

        if (isAdmin) {
          if (data.paymentStatus) updateData.paymentStatus = data.paymentStatus;
          if (data.clientId !== undefined) updateData.clientId = data.clientId || null;
          if (data.clientName !== undefined) updateData.clientName = data.clientName;
          if (data.clientEmail !== undefined) {
            updateData.clientEmail = data.clientEmail.trim().toLowerCase();
          }
          if (data.clientPhone !== undefined) updateData.clientPhone = data.clientPhone;
          if (data.address !== undefined) updateData.address = data.address;
          if (data.categoryId !== undefined) updateData.categoryId = data.categoryId || null;
          if (data.serviceTitle !== undefined) updateData.serviceTitle = data.serviceTitle;
          if (data.agreedAmount !== undefined) updateData.agreedAmount = data.agreedAmount;

          if (data.artisanId && data.artisanId !== existingBooking.artisanId) {
            targetArtisanId = data.artisanId;
            slotOrArtisanChanged = true;
          }
          if (
            data.scheduledDate !== undefined ||
            data.scheduledTime !== undefined ||
            data.scheduledStartAt !== undefined
          ) {
            const win = parseBookingTimeWindow({
              bookingMode: data.bookingMode ?? existingBooking.bookingMode,
              scheduledDate: data.scheduledDate ?? existingBooking.scheduledDate,
              scheduledTime: data.scheduledTime ?? existingBooking.scheduledTime,
              scheduledStartAt: data.scheduledStartAt,
              durationMinutes: existingBooking.durationMinutes,
              allowPastForAdmin: true,
            });
            if (!win.ok) {
              throw new BookingApiError(win.status, win.code, win.error);
            }
            nextStartAt = win.window.scheduledStartAt;
            nextEndAt = win.window.scheduledEndAt;
            updateData.scheduledDate = win.window.scheduledDate;
            updateData.scheduledTime = win.window.scheduledTime;
            updateData.scheduledStartAt = nextStartAt;
            updateData.scheduledEndAt = nextEndAt;
            slotOrArtisanChanged = true;
          }
        }

        // Lock target artisan & verify no conflict when accepting, starting live execution, or reassigning
        const nextStatus = (updateData.status ?? existingBooking.status) as string;
        const needsArtisanLock =
          slotOrArtisanChanged ||
          (data.status !== undefined &&
            ["accepted", "en_route", "arrived", "in_progress"].includes(
              data.status
            ));

        const [targetArtisan] = needsArtisanLock
          ? await tx
              .select()
              .from(artisans)
              .where(eq(artisans.id, targetArtisanId))
              .for("update")
              .limit(1)
          : await tx
              .select()
              .from(artisans)
              .where(eq(artisans.id, targetArtisanId))
              .limit(1);

        if (!targetArtisan) {
          throw new BookingApiError(
            404,
            "ARTISAN_NOT_FOUND",
            "Target artisan not found."
          );
        }

        if (slotOrArtisanChanged) {
          if (!isArtisanVerified(targetArtisan)) {
            throw new BookingApiError(
              400,
              "ARTISAN_NOT_VERIFIED",
              "Cannot reassign booking to an unverified artisan."
            );
          }
          updateData.artisanId = targetArtisan.id;
          updateData.artisanName = data.artisanName || targetArtisan.name;
        }

        if (needsArtisanLock && ACTIVE_SLOT_STATUSES.includes(nextStatus as CanonicalBookingStatus)) {
          await expireStaleBookingHolds(tx, targetArtisan.id);

          const [conflict] = await tx
            .select({ id: bookings.id })
            .from(bookings)
            .where(
              and(
                eq(bookings.artisanId, targetArtisan.id),
                ne(bookings.id, existingBooking.id),
                inArray(bookings.status, ACTIVE_SLOT_STATUSES),
                lt(bookings.scheduledStartAt, nextEndAt),
                gt(bookings.scheduledEndAt, nextStartAt)
              )
            )
            .limit(1);

          if (conflict) {
            throw new BookingApiError(
              409,
              "ARTISAN_SLOT_UNAVAILABLE",
              `${targetArtisan.name} already has a conflicting active booking during this window.`
            );
          }

          if (LIVE_EXECUTION_STATUSES.includes(nextStatus as CanonicalBookingStatus)) {
            const [otherLive] = await tx
              .select({ id: bookings.id })
              .from(bookings)
              .where(
                and(
                  eq(bookings.artisanId, targetArtisan.id),
                  ne(bookings.id, existingBooking.id),
                  inArray(bookings.status, LIVE_EXECUTION_STATUSES)
                )
              )
              .limit(1);

            if (otherLive) {
              throw new BookingApiError(
                409,
                "ARTISAN_ALREADY_ON_LIVE_JOB",
                "Finish your current active job before starting another live job."
              );
            }
          }
        }

        // 4. Side effects on cancellation: void initialized checkout & queue real gateway refund for held escrow!
        let escrowedPaymentIdToRefund: string | null = null;
        if (data.status === "cancelled" && existingBooking.status !== "cancelled") {
          await tx
            .update(payments)
            .set({ status: "failed" })
            .where(
              and(
                eq(payments.bookingId, existingBooking.id),
                eq(payments.status, "initialized")
              )
            );

          const [heldPay] = await tx
            .update(payments)
            .set({
              status: "refund_pending",
              escrowStatus: "refunded",
            })
            .where(
              and(
                eq(payments.bookingId, existingBooking.id),
                eq(payments.status, "escrowed"),
                eq(payments.escrowStatus, "held")
              )
            )
            .returning({ id: payments.id });

          if (heldPay) {
            escrowedPaymentIdToRefund = heldPay.id;
            updateData.paymentStatus = "refund_pending";
          }
        }

        // 5. Perform atomic conditional update
        const [updated] = await tx
          .update(bookings)
          .set(updateData)
          .where(
            and(
              eq(bookings.id, existingBooking.id),
              eq(bookings.version, existingBooking.version)
            )
          )
          .returning();

        if (!updated) {
          throw new BookingApiError(
            409,
            "VERSION_CONFLICT",
            "Booking was modified concurrently. Please refresh and retry."
          );
        }

        // 6. Increment artisan completedJobs counter atomically on first transition to completed
        if (
          data.status === "completed" &&
          existingBooking.status !== "completed"
        ) {
          await tx
            .update(artisans)
            .set({
              completedJobs: sql`${artisans.completedJobs} + 1`,
              updatedAt: now,
            })
            .where(eq(artisans.id, updated.artisanId));
        }

        return {
          updated,
          previousStatus: existingBooking.status,
          artisanUserId: targetArtisan.userId,
          escrowedPaymentIdToRefund,
        };
      });
    } catch (txError) {
      if (txError instanceof BookingApiError) {
        // Persist failed PIN attempts outside the rolled-back transaction so brute-force lockout sticks!
        if (txError.extra?._recordPinFailure && typeof txError.extra.bookingId === "string") {
          const lockedIso = txError.extra.lockedUntilIso as string | null;
          await db
            .update(bookings)
            .set({
              pinFailedAttempts: Number(txError.extra.nextAttempts) || 1,
              pinLockedUntil: lockedIso ? new Date(lockedIso) : null,
              updatedAt: new Date(),
            })
            .where(eq(bookings.id, txError.extra.bookingId))
            .catch(() => {});
        }
        const safeExtra = { ...(txError.extra || {}) };
        delete safeExtra._recordPinFailure;
        delete safeExtra.bookingId;
        delete safeExtra.nextAttempts;
        delete safeExtra.lockedUntilIso;

        return NextResponse.json(
          { error: txError.message, code: txError.code, ...safeExtra },
          { status: txError.status }
        );
      }

      const pgCode = extractPgErrorCode(txError);
      if (pgCode === "23P01" || pgCode === "23505") {
        return NextResponse.json(
          {
            error:
              "Schedule conflict: artisan is already committed to another active job in this window.",
            code: "ARTISAN_SLOT_UNAVAILABLE",
          },
          { status: 409 }
        );
      }

      throw txError;
    }

    // Trigger real gateway refund if an escrowed booking was cancelled
    if (txResult.escrowedPaymentIdToRefund) {
      await executePaymentRefund({
        paymentId: txResult.escrowedPaymentIdToRefund,
        reason:
          txResult.updated.cancellationReason ||
          `Booking ${txResult.updated.bookingCode} cancelled`,
      }).catch((refundErr) => {
        console.error("Booking cancellation refund error:", refundErr);
      });
    }

    // Arm the 48h DISPUTE_HOLD_WINDOW auto-release timer when booking transitions to completed
    if (
      data.status === "completed" &&
      txResult.previousStatus !== "completed"
    ) {
      await scheduleAutoReleaseForCompletedBooking(
        txResult.updated.id,
        txResult.updated.completedAt ?? new Date()
      );
    }

    // Dispatch counterparty notification when status changes
    if (data.status && data.status !== txResult.previousStatus) {
      const eventMap: Record<
        string,
        | "accepted"
        | "en_route"
        | "arrived"
        | "in_progress"
        | "completed"
        | "cancelled"
        | "expired"
        | "disputed"
        | undefined
      > = {
        accepted: "accepted",
        en_route: "en_route",
        arrived: "arrived",
        in_progress: "in_progress",
        completed: "completed",
        cancelled: "cancelled",
        expired: "expired",
        disputed: "disputed",
      };
      const event = eventMap[data.status];
      if (event) {
        void notifyBookingLifecycleEvent({
          event,
          bookingId: txResult.updated.id,
          bookingCode: txResult.updated.bookingCode,
          serviceTitle: txResult.updated.serviceTitle,
          clientUserId: txResult.updated.clientId,
          clientName: txResult.updated.clientName,
          artisanUserId: txResult.artisanUserId,
          artisanName: txResult.updated.artisanName,
          amount: txResult.updated.agreedAmount,
          reason: txResult.updated.cancellationReason,
        });
      }
    }

    return NextResponse.json({
      data: serializeBookingForCaller(txResult.updated, {
        viewerRole: callerRole,
        viewerUserId: caller.id,
      }),
    });
  } catch (error) {
    console.error("PATCH /api/v1/bookings error:", error);
    return NextResponse.json(
      { error: "Failed to update booking" },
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
    const singleId = searchParams.get("id")?.trim();
    const multiIds = searchParams
      .get("ids")
      ?.split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const targetIds =
      multiIds && multiIds.length > 0 ? multiIds : singleId ? [singleId] : [];
    if (targetIds.length === 0) {
      return NextResponse.json(
        { error: "Booking id or ids query parameter is required" },
        { status: 400 }
      );
    }

    // Prevent deleting bookings that have linked payment records to preserve financial audit trail
    const linkedPayments = await db
      .select({ bookingId: payments.bookingId })
      .from(payments)
      .where(inArray(payments.bookingId, targetIds))
      .limit(1);

    if (linkedPayments.length > 0) {
      return NextResponse.json(
        {
          error:
            "Cannot delete booking(s) with linked payment or escrow records. Cancel the booking instead.",
          code: "BOOKING_HAS_PAYMENTS",
        },
        { status: 409 }
      );
    }

    const deleted = await db
      .delete(bookings)
      .where(inArray(bookings.id, targetIds))
      .returning({ id: bookings.id });

    if (deleted.length === 0) {
      return NextResponse.json(
        { error: "No matching booking found to delete" },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      deletedIds: deleted.map((d) => d.id),
    });
  } catch (error) {
    console.error("DELETE /api/v1/bookings error:", error);
    return NextResponse.json(
      { error: "Failed to delete booking" },
      { status: 500 }
    );
  }
}
