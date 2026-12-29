import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { artisans } from "./artisans";
import { user } from "./auth";
import { categories } from "./categories";

export type BookingMode = "express" | "scheduled";

export type CanonicalBookingStatus =
  | "pending"
  | "accepted"
  | "en_route"
  | "arrived"
  | "in_progress"
  | "completed"
  | "cancelled"
  | "expired"
  | "disputed";

export interface StoredBookingPricingBreakdown {
  baseLabor: number;
  diagnosticFee: number;
  expressFee: number;
  materialsAllowance: number;
  promoCode: string | null;
  promoDiscount: number;
  subtotal: number;
  totalAmount: number;
  commissionPercent: number;
  platformFee: number;
  artisanPayout: number;
}

export const bookings = pgTable(
  "bookings",
  {
    id: text("id").primaryKey(),
    bookingCode: text("booking_code").notNull().unique(),
    clientId: text("client_id").references(() => user.id, {
      onDelete: "set null",
    }),
    clientName: text("client_name").notNull(),
    clientEmail: text("client_email").notNull(),
    clientPhone: text("client_phone").notNull(),
    artisanId: text("artisan_id")
      .notNull()
      .references(() => artisans.id, { onDelete: "restrict" }),
    artisanName: text("artisan_name").notNull(),
    categoryId: text("category_id").references(() => categories.id, {
      onDelete: "set null",
    }),
    serviceTitle: text("service_title").notNull(),
    description: text("description").notNull(),
    // "pending" | "accepted" | "en_route" | "arrived" | "in_progress" | "completed" | "cancelled" | "expired" | "disputed"
    status: text("status").notNull().default("pending"),
    bookingMode: text("booking_mode").notNull().default("scheduled"), // "express" | "scheduled"
    scheduledDate: text("scheduled_date").notNull(),
    scheduledTime: text("scheduled_time").notNull(),
    scheduledStartAt: timestamp("scheduled_start_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    scheduledEndAt: timestamp("scheduled_end_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    durationMinutes: integer("duration_minutes").notNull().default(120),
    bufferMinutes: integer("buffer_minutes").notNull().default(30),
    holdExpiresAt: timestamp("hold_expires_at", { withTimezone: true }),
    offerExpiresAt: timestamp("offer_expires_at", { withTimezone: true }),
    idempotencyKey: text("idempotency_key"),
    version: integer("version").notNull().default(1),
    address: text("address").notNull(),
    agreedAmount: integer("agreed_amount").notNull(),
    pricingBreakdown: jsonb("pricing_breakdown").$type<StoredBookingPricingBreakdown | null>(),
    promoCode: text("promo_code"),
    paymentStatus: text("payment_status").notNull().default("unpaid"), // "unpaid" | "escrowed" | "released" | "refunded" | "refund_pending"
    handshakePinHash: text("handshake_pin_hash"),
    handshakePinEncrypted: text("handshake_pin_encrypted"),
    pinVerifiedAt: timestamp("pin_verified_at", { withTimezone: true }),
    pinFailedAttempts: integer("pin_failed_attempts").notNull().default(0),
    pinLockedUntil: timestamp("pin_locked_until", { withTimezone: true }),
    cancellationReason: text("cancellation_reason"),
    cancelledByRole: text("cancelled_by_role"), // "client" | "artisan" | "admin" | "system"
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    enRouteAt: timestamp("en_route_at", { withTimezone: true }),
    arrivedAt: timestamp("arrived_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("bookings_client_id_idx").on(table.clientId),
    index("bookings_client_email_idx").on(table.clientEmail),
    index("bookings_artisan_id_idx").on(table.artisanId),
    index("bookings_category_id_idx").on(table.categoryId),
    index("bookings_status_idx").on(table.status),
    index("bookings_payment_status_idx").on(table.paymentStatus),
    index("bookings_created_at_idx").on(table.createdAt),
    index("bookings_artisan_slot_idx").on(
      table.artisanId,
      table.scheduledStartAt,
      table.scheduledEndAt
    ),
    index("bookings_hold_expires_idx").on(table.status, table.holdExpiresAt),
  ]
);

export const promoRedemptions = pgTable(
  "promo_redemptions",
  {
    id: text("id").primaryKey(),
    promoCode: text("promo_code").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    bookingId: text("booking_id")
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    discountAmount: integer("discount_amount").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("promo_redemptions_code_user_uidx").on(
      table.promoCode,
      table.userId
    ),
    index("promo_redemptions_booking_idx").on(table.bookingId),
  ]
);

export type BookingRow = typeof bookings.$inferSelect;
export type NewBookingRow = typeof bookings.$inferInsert;
export type PromoRedemptionRow = typeof promoRedemptions.$inferSelect;

