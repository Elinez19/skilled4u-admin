import { NextRequest, NextResponse } from "next/server";
import { and, eq, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db, withTransaction } from "@/db";
import { artisans, bookings, type BookingRow } from "@/db/schema";
import { protectMutationApi } from "@/lib/arcjet";
import { normalizeUserRole, requireAuth } from "@/lib/auth-guard";
import { serializeBookingForCaller } from "@/lib/booking-lifecycle";
import {
  MAX_PIN_FAILED_ATTEMPTS,
  PIN_LOCKOUT_MS,
  verifyHandshakePin,
} from "@/lib/booking-pin";
import { notifyBookingLifecycleEvent } from "@/lib/notifications";
import { scheduleAutoReleaseForCompletedBooking } from "@/lib/payment-settlement";

const verifyPinSchema = z.object({
  pin: z
    .string()
    .trim()
    .regex(/^\d{4}$/, "Handshake PIN must be exactly 4 digits"),
});

/**
 * POST /api/v1/bookings/[id]/verify-pin
 * Verifies the customer's 4-digit Handshake Security PIN submitted by the assigned artisan
 * and atomically transitions the booking from `in_progress` -> `completed`.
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

    const { id: bookingId } = await context.params;
    if (!bookingId?.trim()) {
      return NextResponse.json(
        { error: "Booking id is required", code: "VALIDATION_ERROR" },
        { status: 400 }
      );
    }

    const rawBody = await req.json().catch(() => ({}));
    const parsed = verifyPinSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "Invalid 4-digit PIN",
          code: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const caller = guard.auth.user;
    const callerRole = normalizeUserRole(caller.role);
    const isAdmin = callerRole === "admin";
    const lowerEmail = caller.email.toLowerCase();

    let failurePayload: {
      status: number;
      code: string;
      error: string;
      remainingAttempts?: number;
      recordFailure?: {
        bookingId: string;
        nextAttempts: number;
        lockedUntil: Date | null;
      };
    } | null = null;

    let completedBooking: BookingRow | null = null;
    let artisanUserId: string | null = null;

    await withTransaction(async (tx) => {
      const [booking] = await tx
        .select()
        .from(bookings)
        .where(eq(bookings.id, bookingId))
        .for("update")
        .limit(1);

      if (!booking) {
        failurePayload = {
          status: 404,
          code: "NOT_FOUND",
          error: "Booking not found.",
        };
        return;
      }

      const [assignedArtisan] = await tx
        .select()
        .from(artisans)
        .where(eq(artisans.id, booking.artisanId))
        .limit(1);
      artisanUserId = assignedArtisan?.userId ?? null;

      if (!isAdmin) {
        const [callerArtisan] = await tx
          .select({ id: artisans.id })
          .from(artisans)
          .where(
            or(
              eq(artisans.userId, caller.id),
              sql`lower(${artisans.email}) = ${lowerEmail}`
            )
          )
          .limit(1);

        if (!callerArtisan || callerArtisan.id !== booking.artisanId) {
          failurePayload = {
            status: 403,
            code: "FORBIDDEN",
            error: "Forbidden: Only the assigned artisan can verify this job's PIN.",
          };
          return;
        }
      }

      if (booking.status === "completed") {
        completedBooking = booking;
        return;
      }

      if (booking.status !== "in_progress") {
        failurePayload = {
          status: 409,
          code: "INVALID_STATE_TRANSITION",
          error: `Job must be "in_progress" before verifying completion PIN (current status: "${booking.status}").`,
        };
        return;
      }

      const now = new Date();
      if (
        booking.pinLockedUntil &&
        booking.pinLockedUntil.getTime() > now.getTime()
      ) {
        const minsLeft = Math.max(
          1,
          Math.ceil((booking.pinLockedUntil.getTime() - now.getTime()) / 60_000)
        );
        failurePayload = {
          status: 429,
          code: "PIN_LOCKED",
          error: `PIN verification temporarily locked after too many failed attempts. Try again in ${minsLeft} minute(s).`,
        };
        return;
      }

      const valid = verifyHandshakePin(
        booking.id,
        parsed.data.pin,
        booking.handshakePinHash
      );

      if (!valid) {
        const nextAttempts = (booking.pinFailedAttempts || 0) + 1;
        const lockedUntil =
          nextAttempts >= MAX_PIN_FAILED_ATTEMPTS
            ? new Date(now.getTime() + PIN_LOCKOUT_MS)
            : null;
        failurePayload = {
          status: lockedUntil ? 429 : 403,
          code: lockedUntil ? "PIN_LOCKED" : "INVALID_PIN",
          error: lockedUntil
            ? "Incorrect Handshake PIN entered 5 times. Verification locked for 15 minutes."
            : `Incorrect Handshake PIN. ${MAX_PIN_FAILED_ATTEMPTS - nextAttempts} attempt(s) remaining.`,
          remainingAttempts: Math.max(0, MAX_PIN_FAILED_ATTEMPTS - nextAttempts),
          recordFailure: {
            bookingId: booking.id,
            nextAttempts,
            lockedUntil,
          },
        };
        return;
      }

      const [updated] = await tx
        .update(bookings)
        .set({
          status: "completed",
          completedAt: now,
          pinVerifiedAt: now,
          pinFailedAttempts: 0,
          pinLockedUntil: null,
          updatedAt: now,
          version: booking.version + 1,
        })
        .where(and(eq(bookings.id, booking.id), eq(bookings.version, booking.version)))
        .returning();

      if (updated) {
        await tx
          .update(artisans)
          .set({
            completedJobs: sql`${artisans.completedJobs} + 1`,
            updatedAt: now,
          })
          .where(eq(artisans.id, updated.artisanId));
        completedBooking = updated;
      }
    });

    if (failurePayload) {
      const fp = failurePayload as {
        status: number;
        code: string;
        error: string;
        remainingAttempts?: number;
        recordFailure?: {
          bookingId: string;
          nextAttempts: number;
          lockedUntil: Date | null;
        };
      };
      if (fp.recordFailure) {
        await db
          .update(bookings)
          .set({
            pinFailedAttempts: fp.recordFailure.nextAttempts,
            pinLockedUntil: fp.recordFailure.lockedUntil,
            updatedAt: new Date(),
          })
          .where(eq(bookings.id, fp.recordFailure.bookingId))
          .catch(() => {});
      }
      return NextResponse.json(
        {
          error: fp.error,
          code: fp.code,
          ...(fp.remainingAttempts !== undefined
            ? { remainingAttempts: fp.remainingAttempts }
            : {}),
        },
        { status: fp.status }
      );
    }

    if (!completedBooking) {
      return NextResponse.json(
        { error: "Could not complete booking", code: "CONFLICT" },
        { status: 409 }
      );
    }

    const done = completedBooking as BookingRow;
    await scheduleAutoReleaseForCompletedBooking(
      done.id,
      done.completedAt ?? new Date()
    );
    void notifyBookingLifecycleEvent({
      event: "completed",
      bookingId: done.id,
      bookingCode: done.bookingCode,
      serviceTitle: done.serviceTitle,
      clientUserId: done.clientId,
      clientName: done.clientName,
      artisanUserId,
      artisanName: done.artisanName,
      amount: done.agreedAmount,
    });

    return NextResponse.json({
      verified: true,
      data: serializeBookingForCaller(done, {
        viewerRole: callerRole,
        viewerUserId: caller.id,
      }),
    });
  } catch (error) {
    console.error("POST /api/v1/bookings/[id]/verify-pin error:", error);
    return NextResponse.json(
      { error: "Failed to verify completion PIN" },
      { status: 500 }
    );
  }
}
