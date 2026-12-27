import { index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { artisans } from "./artisans";
import { user } from "./auth";
import { categories } from "./categories";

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
    status: text("status").notNull().default("pending"), // "pending" | "accepted" | "in_progress" | "completed" | "cancelled" | "disputed"
    scheduledDate: text("scheduled_date").notNull(),
    scheduledTime: text("scheduled_time").notNull(),
    address: text("address").notNull(),
    agreedAmount: integer("agreed_amount").notNull(),
    paymentStatus: text("payment_status").notNull().default("unpaid"), // "unpaid" | "escrowed" | "released" | "refunded"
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
  ]
);

export type BookingRow = typeof bookings.$inferSelect;
export type NewBookingRow = typeof bookings.$inferInsert;

