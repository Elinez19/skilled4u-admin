import { eq } from "drizzle-orm";
import { db } from "@/db";
import {
  platformSettings,
  type BookingMode,
  type StoredBookingPricingBreakdown,
} from "@/db/schema";

export const DIAGNOSTIC_FEE_NGN = 1500;
export const EXPRESS_DISPATCH_FEE_NGN = 2000;
export const MATERIALS_ALLOWANCE_NGN = 3500;
export const MIN_BOOKING_TOTAL_NGN = 5000;
export const DEFAULT_COMMISSION_PERCENT = 10;

export interface PromoCodeRule {
  code: string;
  discount: number;
  minSubtotal: number;
  maxUsesPerUser: number;
  active: boolean;
  description: string;
}

export const SERVER_PROMO_CATALOG: Record<string, PromoCodeRule> = {
  FIRSTFIX20: {
    code: "FIRSTFIX20",
    discount: 2500,
    minSubtotal: 8000,
    maxUsesPerUser: 1,
    active: true,
    description: "First repair discount (₦2,500 off)",
  },
  WEEKEND10: {
    code: "WEEKEND10",
    discount: 1500,
    minSubtotal: 8000,
    maxUsesPerUser: 1,
    active: true,
    description: "Weekend dispatch discount (₦1,500 off)",
  },
  LOYALTY5K: {
    code: "LOYALTY5K",
    discount: 5000,
    minSubtotal: 15000,
    maxUsesPerUser: 1,
    active: true,
    description: "Loyalty reward credit (₦5,000 off)",
  },
  SKILLED25: {
    code: "SKILLED25",
    discount: 3000,
    minSubtotal: 10000,
    maxUsesPerUser: 1,
    active: true,
    description: "Skilled4U promo credit (₦3,000 off)",
  },
};

let cachedCommission: { percent: number; expiresAt: number } | null = null;

/**
 * Reads the canonical platform commission percentage from platform_settings
 * (ESCROW_COMMISSION_SPLIT, e.g. "90% / 10%" -> 10%), cached for 60 seconds.
 */
export async function getPlatformCommissionPercent(): Promise<number> {
  const now = Date.now();
  if (cachedCommission && cachedCommission.expiresAt > now) {
    return cachedCommission.percent;
  }

  try {
    const [row] = await db
      .select({ value: platformSettings.value })
      .from(platformSettings)
      .where(eq(platformSettings.keyCode, "ESCROW_COMMISSION_SPLIT"))
      .limit(1);

    let percent = DEFAULT_COMMISSION_PERCENT;
    if (row?.value) {
      const match = row.value.match(/(\d+)\s*%?\s*\/\s*(\d+)/);
      if (match) {
        const parsed = Number(match[2]);
        if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 50) {
          percent = parsed;
        }
      }
    }

    cachedCommission = { percent, expiresAt: now + 60_000 };
    return percent;
  } catch {
    return DEFAULT_COMMISSION_PERCENT;
  }
}

export function calculateCommissionSplit(
  amount: number,
  commissionPercent = DEFAULT_COMMISSION_PERCENT
): { platformFee: number; artisanPayout: number; commissionPercent: number } {
  const safePercent = Math.min(50, Math.max(0, commissionPercent));
  const platformFee = Math.round((amount * safePercent) / 100);
  const artisanPayout = Math.max(0, amount - platformFee);
  return { platformFee, artisanPayout, commissionPercent: safePercent };
}

export interface ComputePriceInput {
  artisanHourlyRateNumeric: number | null | undefined;
  categoryBasePrice?: number | null;
  bookingMode: BookingMode;
  bringMaterials?: boolean;
  promoCode?: string | null;
  promoAlreadyRedeemed?: boolean;
  commissionPercent?: number;
}

export type ComputePriceResult =
  | {
      ok: true;
      breakdown: StoredBookingPricingBreakdown;
    }
  | {
      ok: false;
      code: string;
      error: string;
      status: number;
    };

/**
 * Computes authoritative server-side booking pricing.
 * Never trusts client-submitted agreedAmount or client-calculated discounts.
 */
export function computeAuthoritativeBookingPrice(
  input: ComputePriceInput
): ComputePriceResult {
  const rawBase =
    Number.isFinite(input.artisanHourlyRateNumeric) &&
    (input.artisanHourlyRateNumeric ?? 0) > 0
      ? Math.round(input.artisanHourlyRateNumeric!)
      : Number.isFinite(input.categoryBasePrice) &&
          (input.categoryBasePrice ?? 0) > 0
        ? Math.round(input.categoryBasePrice!)
        : 15000;

  const baseLabor = Math.max(MIN_BOOKING_TOTAL_NGN, rawBase);
  const diagnosticFee = DIAGNOSTIC_FEE_NGN;
  const expressFee =
    input.bookingMode === "express" ? EXPRESS_DISPATCH_FEE_NGN : 0;
  const materialsAllowance = input.bringMaterials ? MATERIALS_ALLOWANCE_NGN : 0;
  const subtotal = baseLabor + diagnosticFee + expressFee + materialsAllowance;

  const normalizedPromo = (input.promoCode || "").trim().toUpperCase();
  let appliedPromoCode: string | null = null;
  let promoDiscount = 0;

  if (normalizedPromo && normalizedPromo !== "NONE") {
    const rule = SERVER_PROMO_CATALOG[normalizedPromo];
    if (!rule || !rule.active) {
      return {
        ok: false,
        status: 400,
        code: "INVALID_PROMO_CODE",
        error: `Promo code "${normalizedPromo}" is invalid or expired.`,
      };
    }
    if (input.promoAlreadyRedeemed) {
      return {
        ok: false,
        status: 409,
        code: "PROMO_ALREADY_REDEEMED",
        error: `You have already used promo code "${normalizedPromo}".`,
      };
    }
    if (subtotal < rule.minSubtotal) {
      return {
        ok: false,
        status: 400,
        code: "PROMO_MINIMUM_NOT_MET",
        error: `Promo code "${normalizedPromo}" requires a minimum subtotal of ₦${rule.minSubtotal.toLocaleString()}.`,
      };
    }
    appliedPromoCode = rule.code;
    promoDiscount = rule.discount;
  }

  const totalAmount = Math.max(MIN_BOOKING_TOTAL_NGN, subtotal - promoDiscount);
  const split = calculateCommissionSplit(
    totalAmount,
    input.commissionPercent ?? DEFAULT_COMMISSION_PERCENT
  );

  return {
    ok: true,
    breakdown: {
      baseLabor,
      diagnosticFee,
      expressFee,
      materialsAllowance,
      promoCode: appliedPromoCode,
      promoDiscount,
      subtotal,
      totalAmount,
      commissionPercent: split.commissionPercent,
      platformFee: split.platformFee,
      artisanPayout: split.artisanPayout,
    },
  };
}
