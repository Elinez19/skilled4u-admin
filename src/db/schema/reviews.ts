import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { bookings } from "./bookings";
import { artisans } from "./artisans";
import { user } from "./auth";

export const reviews = pgTable(
  "reviews",
  {
    id: text("id").primaryKey(),
    bookingId: text("booking_id").references(() => bookings.id, {
      onDelete: "set null",
    }),
    artisanId: text("artisan_id")
      .notNull()
      .references(() => artisans.id, { onDelete: "restrict" }),
    clientId: text("client_id").references(() => user.id, {
      onDelete: "set null",
    }),
    clientName: text("client_name").notNull(),
    clientAvatar: text("client_avatar"),
    rating: integer("rating").notNull().default(5),
    comment: text("comment").notNull().default(""),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    images: jsonb("images").$type<string[]>().notNull().default([]),
    wouldHireAgain: text("would_hire_again"), // "definitely" | "probably" | "maybe" | "no"
    isPublic: boolean("is_public").notNull().default(true),
    tipAmount: integer("tip_amount").notNull().default(0),
    artisanReply: text("artisan_reply"),
    artisanRepliedAt: timestamp("artisan_replied_at"),
    serviceTitle: text("service_title").notNull(),
    isVerified: boolean("is_verified").notNull().default(true),
    status: text("status").notNull().default("verified"), // "verified" | "pending" | "rejected"
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("reviews_booking_id_unique").on(table.bookingId),
    index("reviews_artisan_id_idx").on(table.artisanId),
    index("reviews_client_id_idx").on(table.clientId),
  ]
);

export type ReviewRow = typeof reviews.$inferSelect;
export type NewReviewRow = typeof reviews.$inferInsert;

