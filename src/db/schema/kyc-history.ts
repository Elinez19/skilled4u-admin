import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { artisans } from "./artisans";
import { user } from "./auth";

export const kycReviewHistory = pgTable(
  "kyc_review_history",
  {
    id: text("id").primaryKey(),
    artisanId: text("artisan_id")
      .notNull()
      .references(() => artisans.id, { onDelete: "cascade" }),
    attemptNumber: integer("attempt_number").notNull().default(1),
    action: text("action").notNull(), // "submitted" | "resubmitted" | "claimed" | "approved" | "resubmission_required" | "permanently_rejected" | "reverification_triggered" | "suspended" | "reinstated"
    actorUserId: text("actor_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    actorEmail: text("actor_email"),
    rejectedFields: jsonb("rejected_fields").$type<string[]>().notNull().default([]),
    reason: text("reason"),
    internalNotes: text("internal_notes"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    index("kyc_review_history_artisan_idx").on(table.artisanId),
    index("kyc_review_history_created_at_idx").on(table.createdAt),
  ]
);

export type KycReviewHistoryRow = typeof kycReviewHistory.$inferSelect;
export type NewKycReviewHistoryRow = typeof kycReviewHistory.$inferInsert;
