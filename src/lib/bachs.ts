import crypto from "node:crypto";
import {
  Bachs,
  BachsApiError,
  BachsWebhookError,
  webhooks as bachsWebhooks,
  type Bank,
  type CheckoutSessionResponse,
  type JsonValue,
  type PaymentMethodCorridor,
  type PaymentResponse,
  type PayoutDestinationResponse,
  type PayoutResponse,
  type WebhookEvent,
  type WebhookHeaders,
} from "@bachs/sdk";
import {
  FALLBACK_NIGERIAN_BANKS,
  resolveFallbackBankCode,
} from "@/lib/nigerian-banks";

export type BachsCurrency = "NGN" | "USD" | "GHS" | "KES" | "USDT";
export type BachsPaymentMethod =
  | "card"
  | "bank_transfer"
  | "mobile_money"
  | "usdt";

export type BachsRuntimeMode = "live" | "bachs_sandbox" | "mock_sandbox";

export class BachsConfigError extends Error {
  code = "PAYMENT_GATEWAY_NOT_CONFIGURED";
  constructor(message: string) {
    super(message);
    this.name = "BachsConfigError";
  }
}

export interface InitializeBachsPaymentInput {
  amount: number;
  currency?: BachsCurrency;
  customerEmail: string;
  customerName: string;
  customerPhone?: string | null;
  reference: string;
  callbackUrl: string;
  cancelUrl?: string;
  publicOrigin?: string;
  paymentMethods?: BachsPaymentMethod[];
  expiresInMinutes?: number;
  metadata?: Record<string, unknown>;
}

export interface InitializeBachsPaymentResponse {
  status: boolean;
  message: string;
  data: {
    reference: string;
    checkoutUrl: string;
    checkoutSessionId: string;
    transactionId: string;
    currency: BachsCurrency;
    amount: number;
    platformFee: number;
    artisanPayout: number;
    mode: BachsRuntimeMode;
  };
}

export interface EnsureBachsDestinationInput {
  artisanId: string;
  currency?: BachsCurrency;
  bankCode: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
}

export interface InitiateBachsPayoutInput {
  amount: number;
  currency?: BachsCurrency;
  destinationId: string;
  recipientName: string;
  bankName: string;
  bankCode?: string | null;
  accountNumber: string;
  reference: string;
  narration?: string;
  metadata?: Record<string, unknown>;
}

export interface InitiateBachsPayoutResult {
  status: boolean;
  payoutId: string;
  payoutStatus: string;
  reference: string;
  fee: number;
  settledAt: string | null;
  mode: BachsRuntimeMode;
}

export interface InitiateBachsRefundInput {
  chargeId: string;
  reference: string;
  reason: string;
  amount?: number; // Omit for full refund
}

export interface InitiateBachsRefundResult {
  ok: boolean;
  refundId: string | null;
  status: "processing" | "paid" | "failed" | "manual_required";
  message: string;
  mode: BachsRuntimeMode;
}

const DEFAULT_SANDBOX_BASE_URL = "https://sandbox-api.bachs.io";
const DEFAULT_LIVE_BASE_URL = "https://api.bachs.io";

function readCleanEnv(name: string): string {
  const raw = (process.env[name] || "").replace(/[\r\n]+/g, "").trim();
  if (
    (raw.startsWith('"') && raw.endsWith('"')) ||
    (raw.startsWith("'") && raw.endsWith("'"))
  ) {
    return raw.slice(1, -1).trim();
  }
  return raw;
}

export function isPlaceholderBachsSecret(val: string | undefined): boolean {
  const trimmed = (val || "").replace(/[\r\n]+/g, "").trim();
  if (!trimmed) return true;
  return (
    trimmed.includes("placeholder") ||
    trimmed.includes("example") ||
    trimmed.includes("replace-with") ||
    trimmed.startsWith("your-") ||
    trimmed.startsWith("sk_test_bachs_skilled4u") ||
    trimmed.startsWith("whsec_bachs_skilled4u") ||
    trimmed.endsWith("...")
  );
}

/**
 * Resolves the active Bachs runtime mode strictly from the secret key prefix.
 * - `sk_live_*` -> `"live"` (https://api.bachs.io)
 * - `sk_sandbox_*` -> `"bachs_sandbox"` (https://sandbox-api.bachs.io)
 * - unset/placeholder -> `"mock_sandbox"` (ONLY allowed in non-production)
 */
export function getBachsRuntimeMode(): BachsRuntimeMode {
  const rawKey = readCleanEnv("BACHS_SECRET_KEY");
  if (isPlaceholderBachsSecret(rawKey)) {
    return "mock_sandbox";
  }
  if (rawKey.startsWith("sk_live_")) {
    return "live";
  }
  if (rawKey.startsWith("sk_sandbox_")) {
    return "bachs_sandbox";
  }
  // Respect BACHS_ENV if a non-standard key format is ever provided
  return readCleanEnv("BACHS_ENV").toLowerCase() === "live"
    ? "live"
    : "bachs_sandbox";
}

export function getBachsBaseUrl(mode = getBachsRuntimeMode()): string {
  const override = readCleanEnv("BACHS_API_URL");
  if (override) {
    // Strip trailing /v1 because @bachs/sdk appends /v1/... paths itself
    const normalized = override.replace(/\/+$/, "").replace(/\/v1$/, "");
    // Guard against accidentally pairing a sandbox key with live URL or live key with sandbox URL
    if (
      mode === "bachs_sandbox" &&
      normalized === DEFAULT_LIVE_BASE_URL
    ) {
      return DEFAULT_SANDBOX_BASE_URL;
    }
    if (
      mode === "live" &&
      normalized === DEFAULT_SANDBOX_BASE_URL
    ) {
      return DEFAULT_LIVE_BASE_URL;
    }
    return normalized;
  }
  return mode === "live" ? DEFAULT_LIVE_BASE_URL : DEFAULT_SANDBOX_BASE_URL;
}

export function getBachsConfigStatus() {
  const mode = getBachsRuntimeMode();
  const secretKeyConfigured = mode !== "mock_sandbox";
  const webhookSecretConfigured = !isPlaceholderBachsSecret(
    readCleanEnv("BACHS_WEBHOOK_SECRET")
  );
  return {
    mode,
    environment:
      mode === "live"
        ? ("production" as const)
        : mode === "bachs_sandbox"
          ? ("sandbox" as const)
          : ("mock_local" as const),
    baseUrl: getBachsBaseUrl(mode),
    secretKeyConfigured,
    webhookSecretConfigured,
    ready: secretKeyConfigured && webhookSecretConfigured,
  };
}

let cachedSdkClient: {
  keyHash: string;
  baseUrl: string;
  client: Bachs;
} | null = null;

export function getBachsClient(): Bachs | null {
  const mode = getBachsRuntimeMode();
  if (mode === "mock_sandbox") {
    if (process.env.NODE_ENV === "production") {
      throw new BachsConfigError(
        "BACHS_SECRET_KEY is not configured for production. Set a valid sk_live_ or sk_sandbox_ key."
      );
    }
    return null;
  }

  const apiKey = readCleanEnv("BACHS_SECRET_KEY");
  const baseUrl = getBachsBaseUrl(mode);
  const keyHash = crypto.createHash("sha256").update(apiKey).digest("hex").slice(0, 16);

  if (
    cachedSdkClient &&
    cachedSdkClient.keyHash === keyHash &&
    cachedSdkClient.baseUrl === baseUrl
  ) {
    return cachedSdkClient.client;
  }

  const client = new Bachs({
    apiKey,
    environment: mode === "live" ? "production" : "sandbox",
    baseURL: baseUrl,
    timeoutMs: 20_000,
    maxRetries: 2,
    logLevel: process.env.NODE_ENV === "production" ? "warn" : "info",
  });

  cachedSdkClient = { keyHash, baseUrl, client };
  return client;
}

export function toBachsAmountString(amount: number): string {
  return Number(amount).toFixed(2);
}

export function parseBachsAmount(
  amount: string | number | null | undefined
): number | null {
  if (amount === null || amount === undefined) return null;
  const parsed = typeof amount === "number" ? amount : Number(String(amount).trim());
  if (!Number.isFinite(parsed)) return null;
  return Math.round(parsed);
}

function sanitizeMetadata(
  metadata?: Record<string, unknown>
): Record<string, JsonValue> | undefined {
  if (!metadata) return undefined;
  const clean: Record<string, JsonValue> = {};
  for (const [k, v] of Object.entries(metadata)) {
    if (
      v === null ||
      typeof v === "string" ||
      typeof v === "number" ||
      typeof v === "boolean"
    ) {
      clean[k] = v;
    } else if (v !== undefined) {
      clean[k] = String(v);
    }
  }
  return clean;
}

function mapPaymentMethodCorridors(
  currency: BachsCurrency,
  methods?: BachsPaymentMethod[]
): PaymentMethodCorridor[] | undefined {
  const list = methods && methods.length > 0 ? methods : ["card", "bank_transfer"];
  const corridors = new Set<PaymentMethodCorridor>();

  for (const method of list) {
    if (method === "card") {
      if (currency === "NGN") {
        corridors.add("NGN_CARD");
        corridors.add("NGN_BANK_TRANSFER");
      } else {
        corridors.add("USD_CARD");
      }
    } else if (method === "bank_transfer") {
      if (currency === "NGN") {
        corridors.add("NGN_BANK_TRANSFER");
        corridors.add("NGN_CARD");
      }
    } else if (method === "mobile_money") {
      if (currency === "GHS") corridors.add("MOMO_GHS");
      if (currency === "KES") corridors.add("MOMO_KES");
    } else if (method === "usdt") {
      corridors.add("CRYPTO");
    }
  }

  return corridors.size > 0 ? Array.from(corridors) : undefined;
}

/**
 * Calculates the marketplace split using canonical platform commission percentage
 * (default 10% platform / 90% artisan).
 */
export function calculateMarketplaceSplit(
  amount: number,
  commissionPercent = 10
) {
  const safePercent = Math.min(50, Math.max(0, commissionPercent));
  const platformFee = Math.round((amount * safePercent) / 100);
  const artisanPayout = Math.max(0, amount - platformFee);
  return { platformFee, artisanPayout };
}

/**
 * Initializes a real Bachs.io hosted checkout session via POST /v1/checkout-sessions.
 * In local non-production without credentials, falls back to mock sandbox mode.
 */
export async function initializeBachsPayment(
  input: InitializeBachsPaymentInput & { commissionPercent?: number }
): Promise<InitializeBachsPaymentResponse> {
  const currency = input.currency || "NGN";
  const { platformFee, artisanPayout } = calculateMarketplaceSplit(
    input.amount,
    input.commissionPercent ?? 10
  );
  const mode = getBachsRuntimeMode();
  const client = getBachsClient();

  if (!client) {
    const appUrl = (
      input.publicOrigin ||
      process.env.NEXT_PUBLIC_APP_URL ||
      "http://localhost:3000"
    ).replace(/\/+$/, "");
    const mockCheckoutId = `chk_mock_${crypto.randomBytes(6).toString("hex")}`;
    const sandboxUrl = new URL(`${appUrl}/checkout/sandbox`);
    sandboxUrl.searchParams.set("ref", input.reference);
    if (input.callbackUrl) {
      sandboxUrl.searchParams.set("returnTo", input.callbackUrl);
    }
    return {
      status: true,
      message:
        "Bachs.io local mock checkout session initialized (set BACHS_SECRET_KEY=sk_sandbox_... for real sandbox)",
      data: {
        reference: input.reference,
        checkoutUrl: sandboxUrl.toString(),
        checkoutSessionId: mockCheckoutId,
        transactionId: mockCheckoutId,
        currency,
        amount: input.amount,
        platformFee,
        artisanPayout,
        mode: "mock_sandbox",
      },
    };
  }

  const corridors = mapPaymentMethodCorridors(currency, input.paymentMethods);
  const session = await client.checkoutSessions.create(
    {
      pricing: {
        currency,
        amount: toBachsAmountString(input.amount),
        price_type: "fixed",
      },
      customer: {
        email: input.customerEmail,
        name: input.customerName,
        ...(input.customerPhone ? { phone_number: input.customerPhone } : {}),
      },
      ...(corridors ? { payment_method_types: corridors } : {}),
      reference: input.reference,
      success_url: input.callbackUrl,
      cancel_url: input.cancelUrl || input.callbackUrl,
      expires_in_minutes: input.expiresInMinutes ?? 30,
      metadata: sanitizeMetadata({
        ...input.metadata,
        reference: input.reference,
        platformFee,
        artisanPayout,
      }),
    },
    { idempotencyKey: `chk_${input.reference}` }
  );

  return {
    status: true,
    message: "Bachs.io checkout session initialized",
    data: {
      reference: session.reference || input.reference,
      checkoutUrl: session.checkout_url,
      checkoutSessionId: session.checkout_id,
      transactionId: session.checkout_id,
      currency,
      amount: input.amount,
      platformFee,
      artisanPayout,
      mode,
    },
  };
}

export async function getBachsCheckoutSession(
  checkoutId: string
): Promise<CheckoutSessionResponse | null> {
  const client = getBachsClient();
  if (!client || !checkoutId || checkoutId.startsWith("chk_mock_")) {
    return null;
  }
  return client.checkoutSessions.get(checkoutId);
}

export async function getBachsPayment(
  paymentId: string
): Promise<PaymentResponse | null> {
  const client = getBachsClient();
  if (!client || !paymentId) return null;
  return client.payments.get(paymentId);
}

let cachedNgBanks: { banks: Bank[]; expiresAt: number } | null = null;

/**
 * Fetches Nigerian CBN/NIP bank directory from Bachs.io (GET /v1/reference/banks?country=NG),
 * cached for 24h with a static fallback catalog.
 */
export async function listBachsNigerianBanks(): Promise<{
  banks: Array<{ code: string; name: string }>;
  source: "bachs" | "fallback";
}> {
  const now = Date.now();
  if (cachedNgBanks && cachedNgBanks.expiresAt > now) {
    return {
      banks: cachedNgBanks.banks.map((b) => ({ code: b.code, name: b.name })),
      source: "bachs",
    };
  }

  try {
    const client = getBachsClient();
    if (client) {
      const res = await client.banks.list({ country: "NG" });
      if (Array.isArray(res.banks) && res.banks.length > 0) {
        cachedNgBanks = {
          banks: res.banks,
          expiresAt: now + 24 * 60 * 60 * 1000,
        };
        return {
          banks: res.banks.map((b) => ({ code: b.code, name: b.name })),
          source: "bachs",
        };
      }
    }
  } catch (err) {
    console.warn("Bachs list banks failed, using fallback catalog:", err);
  }

  return {
    banks: FALLBACK_NIGERIAN_BANKS.map((b) => ({ code: b.code, name: b.name })),
    source: "fallback",
  };
}

/**
 * Resolves a 10-digit NUBAN account number and CBN bank code to the verified bank account name
 * via Bachs.io (POST /v1/misc/bank-accounts/resolve).
 */
export async function resolveBachsBankAccount(input: {
  bankCode: string;
  accountNumber: string;
}): Promise<{
  resolved: boolean;
  accountName: string | null;
  accountNumber: string;
  message: string | null;
  mode: BachsRuntimeMode;
}> {
  const mode = getBachsRuntimeMode();
  const client = getBachsClient();
  if (!client) {
    return {
      resolved: false,
      accountName: null,
      accountNumber: input.accountNumber,
      message:
        "Live NUBAN account resolution requires BACHS_SECRET_KEY (sk_sandbox_ or sk_live_).",
      mode: "mock_sandbox",
    };
  }

  const res = await client.banks.resolveAccount({
    account_number: input.accountNumber,
    bank_code: input.bankCode,
    country: "NG",
  });

  return {
    resolved: Boolean(res.resolved && res.account_name),
    accountName: res.account_name ?? null,
    accountNumber: res.account_number || input.accountNumber,
    message: res.message ?? null,
    mode,
  };
}

/**
 * Registers an artisan's bank account as a Bachs.io payout destination
 * via POST /v1/payouts/destinations and returns its destination ID (`pd_...`).
 */
export async function createBachsPayoutDestination(
  input: EnsureBachsDestinationInput
): Promise<{
  destinationId: string;
  status: string;
  isUsable: boolean;
  mode: BachsRuntimeMode;
  raw?: PayoutDestinationResponse;
}> {
  const mode = getBachsRuntimeMode();
  const client = getBachsClient();
  const resolvedBankCode =
    input.bankCode?.trim() || resolveFallbackBankCode(input.bankName);

  if (!resolvedBankCode) {
    throw new Error(
      `Cannot register payout destination: missing CBN bank code for "${input.bankName}".`
    );
  }

  if (!client) {
    return {
      destinationId: `pd_mock_${input.artisanId}_${input.accountNumber.slice(-4)}`,
      status: "approved",
      isUsable: true,
      mode: "mock_sandbox",
    };
  }

  const dest = await client.payoutDestinations.create(
    {
      currency: input.currency || "NGN",
      type: "bank_account",
      bank_code: resolvedBankCode,
      bank_name: input.bankName,
      account_number: input.accountNumber,
      account_name: input.accountName,
      name: `${input.accountName} (${input.bankName})`,
      label: `Artisan ${input.artisanId}`,
      metadata: {
        artisanId: input.artisanId,
      },
    },
    {
      idempotencyKey: `dest_${input.artisanId}_${resolvedBankCode}_${input.accountNumber}`,
    }
  );

  return {
    destinationId: dest.id,
    status: dest.status,
    isUsable: dest.is_usable !== false && dest.status !== "rejected",
    mode,
    raw: dest,
  };
}

/**
 * Initiates an escrow payout to a registered Bachs.io payout destination
 * via POST /v1/payouts. Payouts are asynchronous; final bank confirmation arrives via `payout.paid`.
 */
export async function initiateBachsArtisanPayout(
  input: InitiateBachsPayoutInput
): Promise<InitiateBachsPayoutResult> {
  const mode = getBachsRuntimeMode();
  const client = getBachsClient();

  if (!client) {
    return {
      status: true,
      payoutId: `bch_payout_${crypto.randomBytes(5).toString("hex")}`,
      payoutStatus: "completed",
      reference: input.reference,
      fee: 0,
      settledAt: new Date().toISOString(),
      mode: "mock_sandbox",
    };
  }

  const payout = await client.payouts.create(
    {
      destination: input.destinationId,
      amount: toBachsAmountString(input.amount),
      reference: input.reference,
      metadata: sanitizeMetadata({
        ...input.metadata,
        recipientName: input.recipientName,
        bankName: input.bankName,
        narration: input.narration || "Skilled4U Artisan Escrow Payout",
      }),
    },
    { idempotencyKey: `payout_${input.reference}` }
  );

  const normalizedStatus = (payout.status || "pending").toLowerCase();
  const isCompleted = normalizedStatus === "completed" || normalizedStatus === "paid";

  return {
    status: normalizedStatus !== "failed" && normalizedStatus !== "rejected",
    payoutId: payout.id,
    payoutStatus: normalizedStatus,
    reference: payout.reference || input.reference,
    fee: parseBachsAmount(payout.fee) ?? 0,
    settledAt: isCompleted ? payout.completed_at || new Date().toISOString() : null,
    mode,
  };
}

export async function getBachsPayout(
  payoutId: string
): Promise<PayoutResponse | null> {
  const client = getBachsClient();
  if (!client || !payoutId || payoutId.startsWith("bch_payout_")) {
    return null;
  }
  return client.payouts.get(payoutId);
}

/**
 * Issues an asynchronous customer refund via Bachs.io REST API (POST /v1/refunds).
 * Note: Refunds are not yet exposed in @bachs/sdk@2.0.0, so we invoke the official REST endpoint directly.
 */
export async function initiateBachsRefund(
  input: InitiateBachsRefundInput
): Promise<InitiateBachsRefundResult> {
  const mode = getBachsRuntimeMode();
  if (mode === "mock_sandbox") {
    if (process.env.NODE_ENV === "production") {
      throw new Error("BACHS_SECRET_KEY is required for production refunds.");
    }
    return {
      ok: true,
      refundId: `ref_mock_${crypto.randomBytes(5).toString("hex")}`,
      status: "paid",
      message: "Mock sandbox refund completed",
      mode: "mock_sandbox",
    };
  }

  const secretKey = readCleanEnv("BACHS_SECRET_KEY");
  const baseUrl = getBachsBaseUrl(mode);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);

  try {
    const response = await fetch(`${baseUrl}/v1/refunds`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${secretKey}`,
        "Idempotency-Key": `refund_${input.reference}`,
      },
      body: JSON.stringify({
        charge_id: input.chargeId,
        reference: input.reference,
        reason: input.reason,
        ...(typeof input.amount === "number" && input.amount > 0
          ? { amount: toBachsAmountString(input.amount) }
          : {}),
      }),
      signal: controller.signal,
    });

    const json = (await response.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;

    if (!response.ok) {
      const errMsg =
        typeof json.message === "string"
          ? json.message
          : typeof json.detail === "string"
            ? json.detail
            : `Bachs refund API returned HTTP ${response.status}`;

      // 400/422 often indicates non-refundable rail (e.g., direct NGN bank transfer) -> flag for manual payout refund
      if (response.status === 400 || response.status === 422) {
        return {
          ok: false,
          refundId: null,
          status: "manual_required",
          message: errMsg,
          mode,
        };
      }

      return {
        ok: false,
        refundId: null,
        status: "failed",
        message: errMsg,
        mode,
      };
    }

    const dataObj =
      json.data && typeof json.data === "object"
        ? (json.data as Record<string, unknown>)
        : json;
    const refundId =
      typeof dataObj.id === "string"
        ? dataObj.id
        : typeof dataObj.refund_id === "string"
          ? dataObj.refund_id
          : null;
    const rawStatus =
      typeof dataObj.status === "string"
        ? dataObj.status.toLowerCase()
        : "processing";

    return {
      ok: true,
      refundId,
      status:
        rawStatus === "paid" || rawStatus === "succeeded" || rawStatus === "completed"
          ? "paid"
          : rawStatus === "failed"
            ? "failed"
            : "processing",
      message: "Bachs.io refund initiated",
      mode,
    };
  } catch (err) {
    return {
      ok: false,
      refundId: null,
      status: "failed",
      message: err instanceof Error ? err.message : "Network error calling Bachs refund API",
      mode,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Verifies Bachs.io webhook signatures (`X-Bachs-Signature-V2` with `t=...,v1=...` or legacy headers)
 * using the official `@bachs/sdk` cryptographic verifier (constant-time + 5-minute replay tolerance).
 */
export function verifyAndConstructBachsWebhookEvent(
  rawBody: string,
  headers: WebhookHeaders
): WebhookEvent {
  const secret = readCleanEnv("BACHS_WEBHOOK_SECRET");
  if (!secret || isPlaceholderBachsSecret(secret)) {
    throw new BachsWebhookError("BACHS_WEBHOOK_SECRET is not configured.");
  }
  return bachsWebhooks.constructEvent(rawBody, headers, secret, {
    toleranceSeconds: 300,
  });
}

export function formatBachsErrorMessage(error: unknown): string {
  if (error instanceof BachsApiError) {
    return `Bachs.io API error (${error.statusCode}): ${error.message}`;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return "Unexpected Bachs.io payment gateway error";
}

export { BachsApiError, BachsWebhookError };
