import {
  doublePrecision,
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
import { bookings } from "./bookings";
import { categories } from "./categories";

export type JobPostingUrgency = "urgent" | "standard" | "flexible";
export type JobPostingStatus = "open" | "assigned" | "cancelled" | "expired";
export type JobQuoteStatus = "pending" | "accepted" | "rejected" | "withdrawn";
export type BookingOfferStatus =
  | "queued"
  | "offered"
  | "accepted"
  | "declined"
  | "expired"
  | "superseded";
export type BookingAdjustmentStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "paid";

export const jobPostings = pgTable(
  "job_postings",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    clientName: text("client_name").notNull(),
    clientEmail: text("client_email").notNull(),
    clientPhone: text("client_phone").notNull().default(""),
    categoryId: text("category_id").references(() => categories.id, {
      onDelete: "set null",
    }),
    trade: text("trade").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    requirements: jsonb("requirements").$type<string[]>().notNull().default([]),
    photos: jsonb("photos").$type<string[]>().notNull().default([]),
    address: text("address").notNull(),
    city: text("city").notNull().default("Abuja"),
    latitude: doublePrecision("latitude").notNull().default(9.0765),
    longitude: doublePrecision("longitude").notNull().default(7.4765),
    preferredDate: text("preferred_date"),
    preferredTime: text("preferred_time"),
    urgency: text("urgency").notNull().default("standard"), // "urgent" | "standard" | "flexible"
    budgetMin: integer("budget_min").notNull().default(10000),
    budgetMax: integer("budget_max").notNull().default(25000),
    status: text("status").notNull().default("open"), // "open" | "assigned" | "cancelled" | "expired"
    acceptedQuoteId: text("accepted_quote_id"),
    bookingId: text("booking_id").references(() => bookings.id, {
      onDelete: "set null",
    }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("job_postings_client_idx").on(table.clientId),
    index("job_postings_status_idx").on(table.status),
    index("job_postings_category_idx").on(table.categoryId),
    index("job_postings_created_idx").on(table.createdAt),
  ]
);

export const jobQuotes = pgTable(
  "job_quotes",
  {
    id: text("id").primaryKey(),
    jobPostingId: text("job_posting_id")
      .notNull()
      .references(() => jobPostings.id, { onDelete: "cascade" }),
    artisanId: text("artisan_id")
      .notNull()
      .references(() => artisans.id, { onDelete: "cascade" }),
    artisanName: text("artisan_name").notNull(),
    artisanTrade: text("artisan_trade").notNull(),
    artisanAvatar: text("artisan_avatar"),
    artisanRating: doublePrecision("artisan_rating").notNull().default(5.0),
    laborFee: integer("labor_fee").notNull(),
    materialsFee: integer("materials_fee").notNull().default(0),
    totalAmount: integer("total_amount").notNull(),
    estimatedDuration: text("estimated_duration").notNull().default("1-2 Hours"),
    warrantyDays: integer("warranty_days").notNull().default(14),
    note: text("note").notNull().default(""),
    status: text("status").notNull().default("pending"), // "pending" | "accepted" | "rejected" | "withdrawn"
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("job_quotes_posting_artisan_uidx").on(
      table.jobPostingId,
      table.artisanId
    ),
    index("job_quotes_posting_idx").on(table.jobPostingId),
    index("job_quotes_artisan_idx").on(table.artisanId),
    index("job_quotes_status_idx").on(table.status),
  ]
);

export const bookingOffers = pgTable(
  "booking_offers",
  {
    id: text("id").primaryKey(),
    bookingId: text("booking_id")
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    artisanId: text("artisan_id")
      .notNull()
      .references(() => artisans.id, { onDelete: "cascade" }),
    candidateRank: integer("candidate_rank").notNull(),
    distanceKm: doublePrecision("distance_km").notNull().default(2.0),
    etaMinutes: integer("eta_minutes").notNull().default(15),
    status: text("status").notNull().default("queued"), // "queued" | "offered" | "accepted" | "declined" | "expired" | "superseded"
    offeredAt: timestamp("offered_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    respondedAt: timestamp("responded_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("booking_offers_booking_artisan_uidx").on(
      table.bookingId,
      table.artisanId
    ),
    index("booking_offers_booking_idx").on(table.bookingId),
    index("booking_offers_artisan_status_idx").on(table.artisanId, table.status),
    index("booking_offers_status_expires_idx").on(table.status, table.expiresAt),
  ]
);

export const bookingAdjustments = pgTable(
  "booking_adjustments",
  {
    id: text("id").primaryKey(),
    bookingId: text("booking_id")
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    artisanId: text("artisan_id")
      .notNull()
      .references(() => artisans.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
    extraLabor: integer("extra_labor").notNull().default(0),
    extraMaterials: integer("extra_materials").notNull().default(0),
    deltaAmount: integer("delta_amount").notNull(),
    photoUrl: text("photo_url"),
    status: text("status").notNull().default("pending"), // "pending" | "approved" | "rejected" | "paid"
    respondedAt: timestamp("responded_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("booking_adjustments_booking_idx").on(table.bookingId),
    index("booking_adjustments_status_idx").on(table.status),
  ]
);

export type JobPostingRow = typeof jobPostings.$inferSelect;
export type NewJobPostingRow = typeof jobPostings.$inferInsert;
export type JobQuoteRow = typeof jobQuotes.$inferSelect;
export type NewJobQuoteRow = typeof jobQuotes.$inferInsert;
export type BookingOfferRow = typeof bookingOffers.$inferSelect;
export type BookingAdjustmentRow = typeof bookingAdjustments.$inferSelect;
