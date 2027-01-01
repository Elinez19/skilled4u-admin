import { and, eq, inArray, lte, or, sql } from "drizzle-orm";
import type { DbTransaction } from "@/db";
import { db } from "@/db";
import {
  bookings,
  payments,
  type BookingMode,
  type BookingRow,
  type CanonicalBookingStatus,
} from "@/db/schema";
import type { NormalizedRole } from "@/lib/auth-guard";
import { decryptHandshakePin } from "@/lib/booking-pin";

export const DEFAULT_DURATION_MINUTES = 120; // 2 hours
export const DEFAULT_BUFFER_MINUTES = 30; // 30-min travel / turnaround buffer
export const EXPRESS_HOLD_TTL_MINUTES = 10;
export const SCHEDULED_HOLD_TTL_MINUTES = 15;
export const EXPRESS_OFFER_TTL_MINUTES = 5;
export const MAX_CONCURRENT_PENDING_PER_CLIENT = 2;
export const MAX_BOOKING_ADVANCE_DAYS = 60;
export const MIN_SCHEDULED_LEAD_MINUTES = 15;
export const DEFAULT_TIMEZONE_OFFSET_MINUTES = 60; // WAT (UTC+1, Abuja/Lagos)

export const ACTIVE_SLOT_STATUSES: CanonicalBookingStatus[] = [
  "pending",
  "accepted",
  "en_route",
  "arrived",
  "in_progress",
];

export const LIVE_EXECUTION_STATUSES: CanonicalBookingStatus[] = [
  "en_route",
  "arrived",
  "in_progress",
];

export const TERMINAL_BOOKING_STATUSES: CanonicalBookingStatus[] = [
  "completed",
  "cancelled",
  "expired",
];

export const STANDARD_DAY_SLOTS = [
  "9:00 AM",
  "10:00 AM",
  "11:30 AM",
  "1:00 PM",
  "2:30 PM",
  "4:00 PM",
] as const;

export interface ParsedBookingWindow {
  bookingMode: BookingMode;
  scheduledDate: string; // YYYY-MM-DD
  scheduledTime: string; // e.g. "10:00 AM" or "Express Now"
  scheduledStartAt: Date;
  scheduledEndAt: Date;
  durationMinutes: number;
  bufferMinutes: number;
  holdExpiresAt: Date;
  offerExpiresAt: Date | null;
}

function parseClockTimeToMinutes(timeInput: string): {
  hours: number;
  minutes: number;
  normalizedLabel: string;
} | null {
  const cleaned = timeInput.trim();
  if (!cleaned) return null;

  // Match 12-hour format: "9:00 AM", "10:30 PM", "1:00PM"
  const m12 = cleaned.match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/i);
  if (m12) {
    const rawHour = Number(m12[1]);
    const mins = Number(m12[2] ?? "0");
    const period = m12[3].toUpperCase();
    if (rawHour < 1 || rawHour > 12 || mins < 0 || mins > 59) return null;
    let hours24 = rawHour % 12;
    if (period === "PM") hours24 += 12;
    const labelHour = rawHour;
    const labelMin = String(mins).padStart(2, "0");
    return {
      hours: hours24,
      minutes: mins,
      normalizedLabel: `${labelHour}:${labelMin} ${period}`,
    };
  }

  // Match 24-hour format: "09:00", "14:30"
  const m24 = cleaned.match(/^(\d{1,2}):(\d{2})$/);
  if (m24) {
    const hours24 = Number(m24[1]);
    const mins = Number(m24[2]);
    if (hours24 < 0 || hours24 > 23 || mins < 0 || mins > 59) return null;
    const period = hours24 >= 12 ? "PM" : "AM";
    const h12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
    return {
      hours: hours24,
      minutes: mins,
      normalizedLabel: `${h12}:${String(mins).padStart(2, "0")} ${period}`,
    };
  }

  return null;
}

function formatDateYmdInOffset(date: Date, offsetMinutes: number): string {
  const shifted = new Date(date.getTime() + offsetMinutes * 60_000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function buildSlotUtcDate(
  ymd: string,
  hours24: number,
  minutes: number,
  offsetMinutes = DEFAULT_TIMEZONE_OFFSET_MINUTES
): Date | null {
  const match = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const utcMs =
    Date.UTC(year, month - 1, day, hours24, minutes, 0, 0) -
    offsetMinutes * 60_000;
  const result = new Date(utcMs);
  if (Number.isNaN(result.getTime())) return null;

  // Verify no calendar rollover (e.g., 2026-02-31 -> March 3)
  if (formatDateYmdInOffset(result, offsetMinutes) !== ymd) return null;
  return result;
}

export type ParseBookingWindowResult =
  | { ok: true; window: ParsedBookingWindow }
  | { ok: false; code: string; error: string; status: number };

/**
 * Parses and validates booking scheduling inputs into canonical timezone-aware timestamps.
 * Rejects malformed or past dates (for non-admins) and computes turnaround buffer & hold TTLs.
 */
export function parseBookingTimeWindow(params: {
  bookingMode?: string | null;
  scheduledDate?: string | null;
  scheduledTime?: string | null;
  scheduledStartAt?: string | null;
  durationMinutes?: number | null;
  timezoneOffsetMinutes?: number | null;
  allowPastForAdmin?: boolean;
  now?: Date;
}): ParseBookingWindowResult {
  const now = params.now ?? new Date();
  const tzOffset =
    typeof params.timezoneOffsetMinutes === "number" &&
    Number.isFinite(params.timezoneOffsetMinutes) &&
    params.timezoneOffsetMinutes >= -720 &&
    params.timezoneOffsetMinutes <= 840
      ? params.timezoneOffsetMinutes
      : DEFAULT_TIMEZONE_OFFSET_MINUTES;

  const rawTime = (params.scheduledTime || "").trim();
  const inferredExpress =
    params.bookingMode === "express" ||
    (!params.bookingMode && /express|instant|now/i.test(rawTime));
  const bookingMode: BookingMode = inferredExpress ? "express" : "scheduled";

  const durationMinutes =
    typeof params.durationMinutes === "number" &&
    Number.isInteger(params.durationMinutes) &&
    params.durationMinutes >= 30 &&
    params.durationMinutes <= 480
      ? params.durationMinutes
      : DEFAULT_DURATION_MINUTES;
  const bufferMinutes = DEFAULT_BUFFER_MINUTES;
  const totalBlockedMs = (durationMinutes + bufferMinutes) * 60_000;

  if (bookingMode === "express") {
    const startAt = new Date(now.getTime());
    const endAt = new Date(startAt.getTime() + totalBlockedMs);
    const holdExpiresAt = new Date(
      now.getTime() + EXPRESS_HOLD_TTL_MINUTES * 60_000
    );
    // Keep offerExpiresAt null until escrow is funded so customers aren't expired mid-checkout;
    // Pay-After-Accept dispatch waves explicitly set offerExpiresAt in POST /api/v1/bookings/dispatch.
    return {
      ok: true,
      window: {
        bookingMode: "express",
        scheduledDate: formatDateYmdInOffset(startAt, tzOffset),
        scheduledTime: "Express (Next 15 mins)",
        scheduledStartAt: startAt,
        scheduledEndAt: endAt,
        durationMinutes,
        bufferMinutes,
        holdExpiresAt,
        offerExpiresAt: null,
      },
    };
  }

  let startAt: Date | null = null;
  let resolvedDate = (params.scheduledDate || "").trim();
  let resolvedTime = rawTime || "10:00 AM";

  if (params.scheduledStartAt) {
    const parsedIso = new Date(params.scheduledStartAt);
    if (Number.isNaN(parsedIso.getTime())) {
      return {
        ok: false,
        status: 400,
        code: "INVALID_SCHEDULE_TIMESTAMP",
        error: "scheduledStartAt must be a valid ISO-8601 timestamp.",
      };
    }
    startAt = parsedIso;
    resolvedDate = formatDateYmdInOffset(startAt, tzOffset);
    const shifted = new Date(startAt.getTime() + tzOffset * 60_000);
    const h24 = shifted.getUTCHours();
    const m = shifted.getUTCMinutes();
    const period = h24 >= 12 ? "PM" : "AM";
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    resolvedTime = `${h12}:${String(m).padStart(2, "0")} ${period}`;
  } else {
    if (!resolvedDate) {
      resolvedDate = formatDateYmdInOffset(now, tzOffset);
    }
    const parsedClock = parseClockTimeToMinutes(resolvedTime);
    if (!parsedClock) {
      return {
        ok: false,
        status: 400,
        code: "INVALID_SCHEDULE_TIME",
        error:
          'Invalid scheduledTime format. Use a valid time slot such as "10:00 AM" or "14:30".',
      };
    }
    resolvedTime = parsedClock.normalizedLabel;
    startAt = buildSlotUtcDate(
      resolvedDate,
      parsedClock.hours,
      parsedClock.minutes,
      tzOffset
    );
    if (!startAt) {
      return {
        ok: false,
        status: 400,
        code: "INVALID_SCHEDULE_DATE",
        error:
          'Invalid scheduledDate. Use YYYY-MM-DD format for a valid calendar date.',
      };
    }
  }

  if (!params.allowPastForAdmin) {
    const minLeadMs = now.getTime() + MIN_SCHEDULED_LEAD_MINUTES * 60_000;
    if (startAt.getTime() < minLeadMs) {
      return {
        ok: false,
        status: 400,
        code: "PAST_SCHEDULE_NOT_ALLOWED",
        error:
          "Scheduled bookings must be at least 15 minutes in the future. Pick a later time slot or choose Express Now.",
      };
    }
    const maxFutureMs =
      now.getTime() + MAX_BOOKING_ADVANCE_DAYS * 24 * 60 * 60_000;
    if (startAt.getTime() > maxFutureMs) {
      return {
        ok: false,
        status: 400,
        code: "SCHEDULE_TOO_FAR_IN_FUTURE",
        error: `Bookings can only be scheduled up to ${MAX_BOOKING_ADVANCE_DAYS} days in advance.`,
      };
    }
  }

  const endAt = new Date(startAt.getTime() + totalBlockedMs);
  const holdExpiresAt = new Date(
    now.getTime() + SCHEDULED_HOLD_TTL_MINUTES * 60_000
  );

  return {
    ok: true,
    window: {
      bookingMode: "scheduled",
      scheduledDate: resolvedDate,
      scheduledTime: resolvedTime,
      scheduledStartAt: startAt,
      scheduledEndAt: endAt,
      durationMinutes,
      bufferMinutes,
      holdExpiresAt,
      offerExpiresAt: null,
    },
  };
}

export interface TransitionDecision {
  ok: true;
  requiresPin: boolean;
}

export interface TransitionRejection {
  ok: false;
  status: number;
  code: string;
  error: string;
}

type TransitionRule = {
  roles: NormalizedRole[];
  requiresPinForArtisan?: boolean;
};

const TRANSITION_MATRIX: Record<
  CanonicalBookingStatus,
  Partial<Record<CanonicalBookingStatus, TransitionRule>>
> = {
  pending: {
    accepted: { roles: ["artisan", "admin"] },
    cancelled: { roles: ["client", "artisan", "admin"] },
    expired: { roles: ["admin"] },
  },
  accepted: {
    en_route: { roles: ["artisan", "admin"] },
    arrived: { roles: ["artisan", "admin"] },
    in_progress: { roles: ["artisan", "admin"] },
    cancelled: { roles: ["client", "artisan", "admin"] },
  },
  en_route: {
    arrived: { roles: ["artisan", "admin"] },
    in_progress: { roles: ["artisan", "admin"] },
    cancelled: { roles: ["client", "artisan", "admin"] },
  },
  arrived: {
    in_progress: { roles: ["artisan", "admin"] },
    cancelled: { roles: ["artisan", "admin"] },
  },
  in_progress: {
    completed: {
      roles: ["client", "artisan", "admin"],
      requiresPinForArtisan: true,
    },
    disputed: { roles: ["client", "artisan", "admin"] },
    cancelled: { roles: ["admin"] },
  },
  completed: {
    disputed: { roles: ["client", "admin"] },
  },
  disputed: {
    completed: { roles: ["admin"] },
    cancelled: { roles: ["admin"] },
  },
  cancelled: {},
  expired: {},
};

/**
 * Validates whether `actorRole` may transition a booking from `currentStatus` -> `nextStatus`.
 */
export function validateBookingTransition(params: {
  currentStatus: string;
  nextStatus: CanonicalBookingStatus;
  actorRole: NormalizedRole;
  paymentStatus?: string;
}): TransitionDecision | TransitionRejection {
  const current = params.currentStatus as CanonicalBookingStatus;
  const next = params.nextStatus;

  if (current === next) {
    return { ok: true, requiresPin: false };
  }

  if (current === "cancelled" || current === "expired") {
    return {
      ok: false,
      status: 409,
      code: "BOOKING_ALREADY_TERMINAL",
      error: `This booking is already "${current}" and cannot be transitioned to "${next}".`,
    };
  }

  const allowedFromCurrent = TRANSITION_MATRIX[current];
  const rule = allowedFromCurrent?.[next];

  if (!rule) {
    return {
      ok: false,
      status: 409,
      code: "INVALID_STATE_TRANSITION",
      error: `Cannot transition booking from "${current}" to "${next}".`,
    };
  }

  if (!rule.roles.includes(params.actorRole)) {
    if (current === "in_progress" && next === "cancelled" && params.actorRole === "client") {
      return {
        ok: false,
        status: 409,
        code: "CANNOT_CANCEL_IN_PROGRESS",
        error:
          "Cannot cancel a job that is already in progress. Please open a dispute if there is an issue.",
      };
    }
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN_STATUS_TRANSITION",
      error: `Your role (${params.actorRole}) is not permitted to transition a booking from "${current}" to "${next}".`,
    };
  }

  if (
    current === "completed" &&
    next === "disputed" &&
    params.actorRole === "client" &&
    params.paymentStatus === "released"
  ) {
    return {
      ok: false,
      status: 409,
      code: "ESCROW_ALREADY_RELEASED",
      error:
        "Cannot open a booking dispute after escrow funds have already been released. Contact Skilled4U Support.",
    };
  }

  return {
    ok: true,
    requiresPin: Boolean(
      rule.requiresPinForArtisan && params.actorRole === "artisan"
    ),
  };
}

/**
 * Atomically expires stale pending/accepted unpaid bookings whose holdExpiresAt
 * (or pending express offerExpiresAt) has elapsed for a specific artisan (or globally).
 * Also voids any lingering "initialized" payment records on expired bookings.
 */
export async function expireStaleBookingHolds(
  executor: DbTransaction | typeof db,
  artisanId?: string
): Promise<BookingRow[]> {
  const now = new Date();
  const expiryCondition = or(
    and(
      inArray(bookings.status, ["pending", "accepted"]),
      eq(bookings.paymentStatus, "unpaid"),
      lte(bookings.holdExpiresAt, now)
    ),
    and(
      eq(bookings.status, "pending"),
      eq(bookings.bookingMode, "express"),
      lte(bookings.offerExpiresAt, now)
    )
  );

  const whereClause = artisanId
    ? and(eq(bookings.artisanId, artisanId), expiryCondition)
    : expiryCondition;

  const expiredRows = await executor
    .update(bookings)
    .set({
      status: "expired",
      cancellationReason: "Reservation hold or artisan offer window expired",
      cancelledByRole: "system",
      cancelledAt: now,
      updatedAt: now,
      version: sql`${bookings.version} + 1`,
    })
    .where(whereClause)
    .returning();

  if (expiredRows.length > 0) {
    const expiredIds = expiredRows.map((r) => r.id);
    // Void any unpaid initialized checkout records tied to expired bookings
    await executor
      .update(payments)
      .set({
        status: "failed",
      })
      .where(
        and(
          inArray(payments.bookingId, expiredIds),
          eq(payments.status, "initialized")
        )
      );

    // Flag any escrowed payments whose express offer expired without artisan acceptance for refund
    const paidExpiredIds = expiredRows
      .filter((r) => r.paymentStatus === "escrowed")
      .map((r) => r.id);
    if (paidExpiredIds.length > 0) {
      await executor
        .update(bookings)
        .set({ paymentStatus: "refund_pending", updatedAt: now })
        .where(inArray(bookings.id, paidExpiredIds));
      await executor
        .update(payments)
        .set({ escrowStatus: "refunded", status: "refund_pending" })
        .where(
          and(
            inArray(payments.bookingId, paidExpiredIds),
            eq(payments.status, "escrowed")
          )
        );
    }
  }

  return expiredRows;
}

/**
 * Strips sensitive PIN hashes/ciphertexts from a booking row and reveals the plaintext
 * 4-digit Handshake PIN ONLY to the owning client or a super admin (never to the artisan!).
 */
export function serializeBookingForCaller<T extends BookingRow>(
  row: T,
  options: {
    viewerRole: NormalizedRole;
    viewerUserId?: string;
    canRevealPin?: boolean;
  }
) {
  const { handshakePinHash: _h, handshakePinEncrypted, ...rest } = row;
  void _h;

  const isClientViewer =
    options.viewerRole === "client" &&
    (!row.clientId || !options.viewerUserId || row.clientId === options.viewerUserId);
  const reveal =
    options.canRevealPin ?? (isClientViewer || options.viewerRole === "admin");

  const handshakePin =
    reveal && handshakePinEncrypted
      ? decryptHandshakePin(handshakePinEncrypted)
      : null;

  return {
    ...rest,
    handshakePin,
    pinRequiredForCompletion: Boolean(handshakePinEncrypted),
  };
}

export interface DayAvailabilitySlot {
  time: string;
  startAt: string;
  endAt: string;
  available: boolean;
  reason?: "past" | "booked";
}

export function computeDayAvailabilitySlots(params: {
  dateYmd: string;
  activeBookings: Array<{
    scheduledStartAt: Date;
    scheduledEndAt: Date;
    status: string;
  }>;
  durationMinutes?: number;
  bufferMinutes?: number;
  timezoneOffsetMinutes?: number;
  now?: Date;
}): DayAvailabilitySlot[] {
  const now = params.now ?? new Date();
  const tzOffset =
    params.timezoneOffsetMinutes ?? DEFAULT_TIMEZONE_OFFSET_MINUTES;
  const totalBlockedMs =
    ((params.durationMinutes ?? DEFAULT_DURATION_MINUTES) +
      (params.bufferMinutes ?? DEFAULT_BUFFER_MINUTES)) *
    60_000;
  const minLeadMs = now.getTime() + MIN_SCHEDULED_LEAD_MINUTES * 60_000;

  const results: DayAvailabilitySlot[] = [];

  for (const label of STANDARD_DAY_SLOTS) {
    const parsed = parseClockTimeToMinutes(label);
    if (!parsed) continue;
    const startAt = buildSlotUtcDate(
      params.dateYmd,
      parsed.hours,
      parsed.minutes,
      tzOffset
    );
    if (!startAt) continue;
    const endAt = new Date(startAt.getTime() + totalBlockedMs);

    if (startAt.getTime() < minLeadMs) {
      results.push({
        time: label,
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
        available: false,
        reason: "past",
      });
      continue;
    }

    const overlaps = params.activeBookings.some(
      (b) =>
        b.scheduledStartAt.getTime() < endAt.getTime() &&
        b.scheduledEndAt.getTime() > startAt.getTime()
    );

    results.push({
      time: label,
      startAt: startAt.toISOString(),
      endAt: endAt.toISOString(),
      available: !overlaps,
      ...(overlaps ? { reason: "booked" as const } : {}),
    });
  }

  return results;
}

/**
 * Great-circle Haversine distance in kilometers.
 */
export function haversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}
