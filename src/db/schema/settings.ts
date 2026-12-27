import {
  boolean,
  index,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export const platformSettings = pgTable(
  "platform_settings",
  {
    id: text("id").primaryKey(),
    keyCode: text("key_code").notNull().unique(),
    title: text("title").notNull(),
    category: text("category").notNull().default("governance"), // "financials" | "dispatch" | "governance"
    value: text("value").notNull(),
    defaultValue: text("default_value").notNull(),
    description: text("description").notNull().default(""),
    status: text("status").notNull().default("active"), // "active" | "pending"
    isCore: boolean("is_core").notNull().default(false),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("platform_settings_category_idx").on(table.category),
    index("platform_settings_status_idx").on(table.status),
  ]
);

export type PlatformSettingRow = typeof platformSettings.$inferSelect;
export type NewPlatformSettingRow = typeof platformSettings.$inferInsert;
