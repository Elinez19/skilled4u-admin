import { asc } from "drizzle-orm";
import { db } from "@/db";
import {
  platformSettings,
  type NewPlatformSettingRow,
  type PlatformSettingRow,
} from "@/db/schema";
import type {
  GlobalMarketplaceParameters,
  PolicyGroup,
  PolicySettingItem,
  PolicyStatus,
} from "@/components/admin/settings/types";

export const CORE_SETTING_KEYS = new Set([
  "ESCROW_COMMISSION_SPLIT",
  "MAX_DISPATCH_RADIUS_KM",
  "DISPUTE_HOLD_WINDOW",
  "MANDATORY_NIN_NUBAN_KYC",
  "SUPPORT_EMAIL",
  "SUPPORT_PHONE",
]);

export const DEFAULT_PLATFORM_SETTINGS: NewPlatformSettingRow[] = [
  {
    id: "pol_escrow_split",
    keyCode: "ESCROW_COMMISSION_SPLIT",
    title: "Booking Escrow Commission Split (Artisan / Platform)",
    category: "financials",
    value: "90% / 10%",
    defaultValue: "90% / 10%",
    description:
      "Artisans receive 90% upon customer completion sign-off; 10% platform service fee.",
    status: "active",
    isCore: true,
  },
  {
    id: "pol_dispatch_radius",
    keyCode: "MAX_DISPATCH_RADIUS_KM",
    title: "Maximum Artisan Dispatch Radius",
    category: "dispatch",
    value: "15 km",
    defaultValue: "15 km",
    description:
      "Maximum distance for automatic pro matching across Abuja and Lagos zones.",
    status: "active",
    isCore: true,
  },
  {
    id: "pol_dispute_window",
    keyCode: "DISPUTE_HOLD_WINDOW",
    title: "Customer Escrow Dispute Protection Window",
    category: "governance",
    value: "48 Hours",
    defaultValue: "48 Hours",
    description:
      "Window after service completion during which customers can request arbitration.",
    status: "active",
    isCore: true,
  },
  {
    id: "pol_mandatory_kyc",
    keyCode: "MANDATORY_NIN_NUBAN_KYC",
    title: "Mandatory Artisan NIN & Bank Account Verification",
    category: "governance",
    value: "Required before payout",
    defaultValue: "Required before payout",
    description:
      "Requires verified NIN and NUBAN settlement account before escrow release.",
    status: "active",
    isCore: true,
  },
  {
    id: "pol_support_email",
    keyCode: "SUPPORT_EMAIL",
    title: "Primary Marketplace Support Email",
    category: "governance",
    value: "support@skilled4u.ng",
    defaultValue: "support@skilled4u.ng",
    description:
      "Official support email shown in customer notifications and helpdesk communications.",
    status: "active",
    isCore: true,
  },
  {
    id: "pol_support_phone",
    keyCode: "SUPPORT_PHONE",
    title: "Primary Marketplace Support Hotline",
    category: "dispatch",
    value: "+234 800 754 5533",
    defaultValue: "+234 800 754 5533",
    description:
      "24/7 emergency dispatch and trust hotline for customers and artisans.",
    status: "active",
    isCore: true,
  },
];

export async function ensureDefaultPlatformSettings(): Promise<void> {
  await db
    .insert(platformSettings)
    .values(DEFAULT_PLATFORM_SETTINGS)
    .onConflictDoNothing({ target: platformSettings.keyCode });
}

function formatUpdatedAt(date: Date | string | null | undefined): string {
  if (!date) return "Active policy";
  const parsed = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(parsed.getTime())) return "Active policy";
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "2-digit",
    year: "numeric",
  });
}

export function serializeSettingRow(row: PlatformSettingRow): PolicySettingItem {
  const category: PolicyGroup =
    row.category === "financials" ||
    row.category === "dispatch" ||
    row.category === "governance"
      ? row.category
      : "governance";
  const status: PolicyStatus = row.status === "pending" ? "pending" : "active";

  return {
    id: row.id,
    keyCode: row.keyCode,
    title: row.title,
    category,
    value: row.value,
    defaultValue: row.defaultValue,
    description: row.description,
    status,
    updatedAt: formatUpdatedAt(row.updatedAt),
  };
}

export function extractCoreMarketplaceParameters(
  rows: Array<{ keyCode: string; value: string }>
): GlobalMarketplaceParameters {
  const map = new Map(rows.map((r) => [r.keyCode, r.value]));

  let artisanSharePercent = "90";
  let platformFeePercent = "10";
  const splitRaw = map.get("ESCROW_COMMISSION_SPLIT") || "90% / 10%";
  const splitMatch = splitRaw.match(/(\d+)\s*%?\s*\/\s*(\d+)/);
  if (splitMatch) {
    artisanSharePercent = splitMatch[1];
    platformFeePercent = splitMatch[2];
  }

  const radiusRaw = map.get("MAX_DISPATCH_RADIUS_KM") || "15 km";
  const radiusMatch = radiusRaw.match(/(\d+)/);
  const dispatchRadiusKm = radiusMatch ? radiusMatch[1] : "15";

  const disputeRaw = map.get("DISPUTE_HOLD_WINDOW") || "48 Hours";
  const disputeMatch = disputeRaw.match(/(\d+)/);
  const disputeWindowHours = disputeMatch ? disputeMatch[1] : "48";

  const supportEmail = map.get("SUPPORT_EMAIL") || "support@skilled4u.ng";
  const supportPhone = map.get("SUPPORT_PHONE") || "+234 800 754 5533";

  return {
    artisanSharePercent,
    platformFeePercent,
    dispatchRadiusKm,
    disputeWindowHours,
    supportEmail,
    supportPhone,
  };
}

export async function loadPlatformSettingsState(): Promise<{
  policies: PolicySettingItem[];
  coreRules: GlobalMarketplaceParameters;
}> {
  await ensureDefaultPlatformSettings();
  const rows = await db
    .select()
    .from(platformSettings)
    .orderBy(asc(platformSettings.createdAt), asc(platformSettings.title));

  return {
    policies: rows.map(serializeSettingRow),
    coreRules: extractCoreMarketplaceParameters(rows),
  };
}
