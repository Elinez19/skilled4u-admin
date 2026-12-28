import type { ArtisanRow, UserRow } from "@/db/schema";

export const CANONICAL_KYC_STATUSES = [
  "not_submitted",
  "draft",
  "pending_review",
  "under_review",
  "resubmission_required",
  "verified",
  "reverification_required",
  "permanently_rejected",
  "suspended",
] as const;

export type CanonicalKycStatus = (typeof CANONICAL_KYC_STATUSES)[number];

export const KYC_REJECTABLE_FIELDS = [
  { key: "nin", label: "11-Digit NIN" },
  { key: "id_document", label: "Government ID Photo" },
  { key: "selfie", label: "Live KYC Selfie" },
  { key: "bank_account", label: "Settlement Bank / NUBAN" },
  { key: "guarantor", label: "Emergency Contact / Guarantor" },
  { key: "trade_certificate", label: "Trade Certificate / License" },
  { key: "proof_of_address", label: "Proof of Address" },
  { key: "profile_details", label: "Profile Name / Trade / Bio" },
] as const;

export type KycRejectableFieldKey = (typeof KYC_REJECTABLE_FIELDS)[number]["key"];

export const REGULATED_TRADES = [
  "electrical",
  "electrician",
  "solar",
  "inverter",
  "ac",
  "refrigeration",
  "hvac",
  "gas",
];

export const MAX_KYC_ATTEMPTS = 3;
export const CURRENT_TERMS_VERSION = "2026.1";

const PLACEHOLDER_PHONE_PATTERNS = [
  /^\+?234\s*80[03]\s*000\s*0000$/,
  /^\+?234\s*000\s*000\s*0000$/,
  /^0{7,}$/,
];

export function isPlaceholderPhone(phone?: string | null): boolean {
  if (!phone) return true;
  const trimmed = phone.trim();
  if (trimmed.length < 7) return true;
  return PLACEHOLDER_PHONE_PATTERNS.some((re) => re.test(trimmed));
}

/**
 * Normalizes Nigerian and international phone strings into a clean E.164-like form.
 * Returns null if the input is empty or looks like a fake placeholder.
 */
export function normalizePhoneE164(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (isPlaceholderPhone(trimmed)) return null;

  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return null;

  // Nigerian local format e.g. 08031234567 -> +2348031234567
  if (digits.length === 11 && digits.startsWith("0")) {
    return `+234${digits.slice(1)}`;
  }
  // Nigerian 10-digit without leading 0 e.g. 8031234567 -> +2348031234567
  if (digits.length === 10 && /^[789]/.test(digits)) {
    return `+234${digits}`;
  }
  if (trimmed.startsWith("+")) {
    return `+${digits}`;
  }
  return `+${digits}`;
}

export function isRegulatedTrade(trade?: string | null): boolean {
  if (!trade) return false;
  const lower = trade.toLowerCase();
  return REGULATED_TRADES.some((kw) => lower.includes(kw));
}

export function hasArtisanNin(artisan: Partial<ArtisanRow> | null | undefined): boolean {
  if (!artisan) return false;
  return Boolean(artisan.ninEncrypted || artisan.ninHash || artisan.ninNumber);
}

export function hasArtisanKycDocs(
  artisan: Partial<ArtisanRow> | null | undefined
): boolean {
  if (!artisan) return false;
  return Boolean(artisan.kycSelfieUrl && artisan.kycIdDocumentUrl);
}

export function hasArtisanBankDetails(
  artisan: Partial<ArtisanRow> | null | undefined
): boolean {
  if (!artisan) return false;
  return Boolean(
    artisan.bankName?.trim() &&
      artisan.bankAccountNumber?.trim() &&
      /^\d{10}$/.test(artisan.bankAccountNumber.trim())
  );
}

export function hasArtisanGuarantor(
  artisan: Partial<ArtisanRow> | null | undefined
): boolean {
  if (!artisan) return false;
  return Boolean(
    artisan.guarantorName?.trim() &&
      artisan.guarantorPhone &&
      !isPlaceholderPhone(artisan.guarantorPhone)
  );
}

/**
 * Resolves legacy and canonical `artisans.kycStatus` strings into a canonical lifecycle state.
 */
export function resolveCanonicalKycStatus(
  artisan: Partial<ArtisanRow> | null | undefined,
  user?: Pick<UserRow, "accountStatus" | "banned"> | null
): CanonicalKycStatus {
  if (user?.banned || user?.accountStatus === "suspended") {
    return "suspended";
  }

  if (!artisan) {
    return "not_submitted";
  }

  const raw = (artisan.kycStatus || "").toLowerCase().trim();

  if (raw === "suspended") return "suspended";
  if (raw === "verified") return "verified";
  if (raw === "permanently_rejected") return "permanently_rejected";
  if (raw === "reverification_required") return "reverification_required";
  if (raw === "under_review") return "under_review";
  if (raw === "pending_review") return "pending_review";
  if (raw === "resubmission_required" || raw === "rejected") {
    return "resubmission_required";
  }
  if (raw === "not_submitted") return "not_submitted";
  if (raw === "draft") return "draft";

  // Legacy "pending": only treat as pending_review if KYC credentials were actually submitted
  if (raw === "pending") {
    if (hasArtisanNin(artisan) && hasArtisanKycDocs(artisan) && hasArtisanBankDetails(artisan)) {
      return "pending_review";
    }
    if (artisan.trade && artisan.trade !== "General Skilled Specialist") {
      return "draft";
    }
    return "not_submitted";
  }

  return "not_submitted";
}

export function isArtisanVerified(
  artisan: Partial<ArtisanRow> | null | undefined,
  user?: Pick<UserRow, "accountStatus" | "banned"> | null
): boolean {
  return resolveCanonicalKycStatus(artisan, user) === "verified";
}

export function isArtisanInReviewQueue(
  artisan: Partial<ArtisanRow> | null | undefined,
  user?: Pick<UserRow, "accountStatus" | "banned"> | null
): boolean {
  const status = resolveCanonicalKycStatus(artisan, user);
  return (
    status === "pending_review" ||
    status === "under_review" ||
    status === "reverification_required"
  );
}

export function getMissingKycRequirements(
  artisan: Partial<ArtisanRow> | null | undefined,
  user?: Pick<UserRow, "emailVerified" | "phone" | "name"> | null
): string[] {
  const missing: string[] = [];

  if (user && !user.emailVerified) {
    missing.push("Verify your email address with the 6-digit OTP");
  }
  const effectivePhone = artisan?.phone || user?.phone;
  if (isPlaceholderPhone(effectivePhone)) {
    missing.push("Add a valid personal phone number");
  }
  if (
    !artisan?.trade ||
    artisan.trade.trim().length < 2 ||
    artisan.trade === "General Skilled Specialist"
  ) {
    missing.push("Select your primary trade category");
  }
  if (!artisan?.address?.trim()) {
    missing.push("Set your base workshop or service area address");
  }
  if (!hasArtisanNin(artisan)) {
    missing.push("Submit your 11-digit National Identification Number (NIN)");
  }
  if (!artisan?.kycSelfieUrl) {
    missing.push("Capture a clear live KYC selfie");
  }
  if (!artisan?.kycIdDocumentUrl) {
    missing.push("Upload a valid government-issued photo ID");
  }
  if (!hasArtisanBankDetails(artisan)) {
    missing.push("Add your 10-digit NUBAN settlement bank account");
  }
  if (!hasArtisanGuarantor(artisan)) {
    missing.push("Provide an emergency contact / guarantor");
  }
  if (!artisan?.termsAcceptedAt) {
    missing.push("Accept the Skilled4U Partner Terms & 90/10 Escrow Policy");
  }

  return missing;
}

/**
 * Checks whether the bank account holder name reasonably matches the artisan's legal name
 * to surface third-party/mule payout risks to KYC moderators.
 */
export function evaluateBankNameMatch(
  legalName?: string | null,
  bankAccountName?: string | null
): { status: "match" | "partial" | "mismatch" | "unknown"; score: number } {
  if (!legalName?.trim() || !bankAccountName?.trim()) {
    return { status: "unknown", score: 0 };
  }

  const tokenize = (str: string) =>
    str
      .toLowerCase()
      .replace(/[^a-z\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 2);

  const legalTokens = tokenize(legalName);
  const bankTokens = new Set(tokenize(bankAccountName));

  if (legalTokens.length === 0 || bankTokens.size === 0) {
    return { status: "unknown", score: 0 };
  }

  let matches = 0;
  for (const token of legalTokens) {
    if (bankTokens.has(token)) matches += 1;
  }

  const score = matches / Math.max(legalTokens.length, 1);
  if (score >= 0.8 || (legalTokens.length >= 2 && matches >= 2)) {
    return { status: "match", score };
  }
  if (matches >= 1) {
    return { status: "partial", score };
  }
  return { status: "mismatch", score: 0 };
}

export function formatRejectedFieldLabels(keys: string[] | null | undefined): string[] {
  if (!Array.isArray(keys) || keys.length === 0) return [];
  const labelMap = new Map<string, string>(
    KYC_REJECTABLE_FIELDS.map((f) => [f.key, f.label])
  );
  return keys.map((k) => labelMap.get(k) || k);
}
