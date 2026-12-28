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
import { user } from "./auth";

export const notifications = pgTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    recipientUserId: text("recipient_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    recipientRole: text("recipient_role").notNull(), // "admin" | "artisan" | "client"
    type: text("type").notNull(), // "kyc_submitted" | "kyc_resubmitted" | "kyc_approved" | "kyc_resubmission_required" | "kyc_rejected" | "kyc_reverification_required" | "account_suspended" | "booking_update"
    title: text("title").notNull(),
    body: text("body").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    isRead: boolean("is_read").notNull().default(false),
    readAt: timestamp("read_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    index("notifications_recipient_idx").on(table.recipientUserId, table.isRead),
    index("notifications_created_at_idx").on(table.createdAt),
    index("notifications_type_idx").on(table.type),
  ]
);

export type NotificationRow = typeof notifications.$inferSelect;
export type NewNotificationRow = typeof notifications.$inferInsert;

export const pushTokens = pgTable(
  "push_tokens",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    platform: text("platform").notNull().default("unknown"), // "ios" | "android" | "web" | "unknown"
    deviceId: text("device_id"),
    lastActiveAt: timestamp("last_active_at").notNull().defaultNow(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("push_tokens_token_unique").on(table.token),
    index("push_tokens_user_id_idx").on(table.userId),
  ]
);

export type PushTokenRow = typeof pushTokens.$inferSelect;
export type NewPushTokenRow = typeof pushTokens.$inferInsert;

/**
 * Private KYC document storage table (kept separate from `artisans` so directory queries stay fast
 * and documents are only ever served through authenticated `/api/v1/uploads/kyc/[id]`).
 * Swappable to Vercel Blob / S3 / Cloudflare R2 via `src/lib/kyc-storage.ts`.
 */
export const kycDocuments = pgTable(
  "kyc_documents",
  {
    id: text("id").primaryKey(),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    documentType: text("document_type").notNull(), // "selfie" | "id_front" | "id_back" | "proof_of_address" | "trade_certificate" | "portfolio" | "avatar"
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    base64Data: text("base64_data").notNull(),
    captureSource: text("capture_source"), // "camera" | "gallery"
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    index("kyc_documents_owner_idx").on(table.ownerUserId),
    index("kyc_documents_type_idx").on(table.documentType),
  ]
);

export type KycDocumentRow = typeof kycDocuments.$inferSelect;
export type NewKycDocumentRow = typeof kycDocuments.$inferInsert;
