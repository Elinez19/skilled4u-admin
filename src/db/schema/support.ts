import {
  index,
  integer,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { bookings } from "./bookings";
import { user } from "./auth";

export const supportTickets = pgTable(
  "support_tickets",
  {
    id: text("id").primaryKey(),
    ticketCode: text("ticket_code").notNull().unique(),
    requesterUserId: text("requester_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    requesterName: text("requester_name").notNull(),
    requesterRole: text("requester_role").notNull().default("Client"), // "Client" | "Artisan Pro"
    subject: text("subject").notNull(),
    city: text("city").notNull().default("Abuja"),
    priority: text("priority").notNull().default("Normal"), // "High" | "Normal"
    status: text("status").notNull().default("pending"), // "pending" | "in_progress" | "completed"
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("support_tickets_status_idx").on(table.status),
    index("support_tickets_requester_user_id_idx").on(table.requesterUserId),
    index("support_tickets_created_at_idx").on(table.createdAt),
  ]
);

export const disputes = pgTable(
  "disputes",
  {
    id: text("id").primaryKey(),
    caseCode: text("case_code").notNull().unique(),
    bookingId: text("booking_id").references(() => bookings.id, {
      onDelete: "set null",
    }),
    bookingCode: text("booking_code").notNull(),
    clientName: text("client_name").notNull(),
    artisanName: text("artisan_name").notNull(),
    serviceTitle: text("service_title").notNull(),
    escrowAmount: integer("escrow_amount").notNull().default(0),
    reason: text("reason").notNull(),
    status: text("status").notNull().default("disputed"), // "disputed" | "held" | "resolved"
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("disputes_booking_id_idx").on(table.bookingId),
    index("disputes_status_idx").on(table.status),
    index("disputes_created_at_idx").on(table.createdAt),
  ]
);

export type SupportTicketRow = typeof supportTickets.$inferSelect;
export type NewSupportTicketRow = typeof supportTickets.$inferInsert;
export type DisputeRow = typeof disputes.$inferSelect;
export type NewDisputeRow = typeof disputes.$inferInsert;
