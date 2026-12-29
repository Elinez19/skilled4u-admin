import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { user } from "./auth";
import { categories } from "./categories";

export const artisans = pgTable(
  "artisans",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    email: text("email").notNull(),
    phone: text("phone").notNull().default(""),
    trade: text("trade").notNull().default(""),
    categoryId: text("category_id").references(() => categories.id, {
      onDelete: "set null",
    }),
    serviceKey: text("service_key").notNull().default("general"),
    profileImage: text("profile_image").notNull(),
    hourlyRate: text("hourly_rate").notNull(),
    hourlyRateNumeric: integer("hourly_rate_numeric").notNull().default(15000),
    about: text("about").notNull().default(""),
    skills: jsonb("skills").$type<string[]>().notNull().default([]),
    portfolioImages: jsonb("portfolio_images").$type<string[]>().notNull().default([]),
    yearsOfExperience: text("years_of_experience"),
    serviceRadiusKm: integer("service_radius_km").notNull().default(10),
    rating: doublePrecision("rating").notNull().default(5.0),
    reviewsCount: integer("reviews_count").notNull().default(0),
    completedJobs: integer("completed_jobs").notNull().default(0),
    distance: text("distance").notNull().default("2.0 km"),
    city: text("city").notNull().default("Abuja (Wuse II)"),
    address: text("address").notNull().default(""),
    latitude: doublePrecision("latitude").notNull().default(9.0765),
    longitude: doublePrecision("longitude").notNull().default(7.3986),
    isOnline: boolean("is_online").notNull().default(false),
    // Canonical Uber-style KYC lifecycle:
    // "not_submitted" | "draft" | "pending_review" | "under_review" | "resubmission_required" | "verified" | "reverification_required" | "permanently_rejected" | "suspended"
    // (Legacy values "pending" | "rejected" are handled gracefully by src/lib/kyc-lifecycle.ts)
    kycStatus: text("kyc_status").notNull().default("not_submitted"),
    ninNumber: text("nin_number"), // Stores masked NIN at rest ("*******4519")
    ninEncrypted: text("nin_encrypted"), // AES-256-GCM encrypted 11-digit NIN
    ninHash: text("nin_hash"), // HMAC-SHA256 blind index for duplicate NIN detection
    kycSelfieUrl: text("kyc_selfie_url"),
    kycSelfieSource: text("kyc_selfie_source"), // "camera" | "gallery"
    kycIdDocumentUrl: text("kyc_id_document_url"),
    kycIdBackUrl: text("kyc_id_back_url"),
    kycIdType: text("kyc_id_type"),
    kycProofOfAddressUrl: text("kyc_proof_of_address_url"),
    tradeCertificateUrl: text("trade_certificate_url"),
    kycRejectionReason: text("kyc_rejection_reason"),
    kycRejectedFields: jsonb("kyc_rejected_fields").$type<string[]>().notNull().default([]),
    kycSubmissionCount: integer("kyc_submission_count").notNull().default(0),
    kycSubmittedAt: timestamp("kyc_submitted_at"),
    kycReviewedAt: timestamp("kyc_reviewed_at"),
    kycReviewedBy: text("kyc_reviewed_by").references(() => user.id, {
      onDelete: "set null",
    }),
    kycClaimedBy: text("kyc_claimed_by").references(() => user.id, {
      onDelete: "set null",
    }),
    kycClaimedAt: timestamp("kyc_claimed_at"),
    guarantorName: text("guarantor_name"),
    guarantorPhone: text("guarantor_phone"),
    guarantorRelationship: text("guarantor_relationship"),
    termsAcceptedAt: timestamp("terms_accepted_at"),
    termsVersion: text("terms_version"),
    bankName: text("bank_name"),
    bankCode: text("bank_code"),
    bankAccountNumber: text("bank_account_number"),
    bankAccountName: text("bank_account_name"),
    bankAccountVerifiedName: text("bank_account_verified_name"),
    bachsPayoutDestinationId: text("bachs_payout_destination_id"),
    bankVerified: boolean("bank_verified").notNull().default(false),
    bankChangedAt: timestamp("bank_changed_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("artisans_user_id_unique").on(table.userId),
    uniqueIndex("artisans_email_unique").on(table.email),
    uniqueIndex("artisans_nin_hash_unique").on(table.ninHash),
    index("artisans_category_id_idx").on(table.categoryId),
    index("artisans_kyc_status_idx").on(table.kycStatus),
    index("artisans_city_idx").on(table.city),
    index("artisans_online_verified_idx").on(table.kycStatus, table.isOnline),
  ]
);

export type ArtisanRow = typeof artisans.$inferSelect;
export type NewArtisanRow = typeof artisans.$inferInsert;
