import type { NextRequest } from "next/server";

const FALLBACK_PRODUCTION_URL = "https://www.skilled4u.com";
const FALLBACK_LOCAL_URL = "http://localhost:3000";

function normalizeOrigin(raw: string | null | undefined): string | null {
  const trimmed = (raw || "").trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  try {
    const withProtocol = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    const parsed = new URL(withProtocol);
    return parsed.origin;
  } catch {
    return null;
  }
}

export function isLocalhostOrigin(origin: string | null | undefined): boolean {
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return (
      origin.includes("localhost") ||
      origin.includes("127.0.0.1")
    );
  }
}

function getRequestOrigin(req?: NextRequest): string | null {
  if (!req) return null;
  const forwardedHost = req.headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim();
  const host = forwardedHost || req.headers.get("host")?.trim();
  if (host) {
    const forwardedProto = req.headers
      .get("x-forwarded-proto")
      ?.split(",")[0]
      ?.trim();
    const proto =
      forwardedProto ||
      (host.startsWith("localhost") || host.startsWith("127.0.0.1")
        ? "http"
        : "https");
    const derived = normalizeOrigin(`${proto}://${host}`);
    if (derived) return derived;
  }
  return normalizeOrigin(req.nextUrl?.origin);
}

/**
 * Resolves the canonical public origin for redirects and payment callbacks.
 * In production/Vercel deployments, localhost values are ignored so a deployed
 * server never emits `http://localhost:3000/...` links to customers.
 */
export function resolvePublicAppUrl(req?: NextRequest): string {
  const isHostedProduction =
    process.env.NODE_ENV === "production" || process.env.VERCEL === "1";

  const envAppUrl = normalizeOrigin(process.env.NEXT_PUBLIC_APP_URL);
  const vercelProdUrl = normalizeOrigin(
    process.env.VERCEL_PROJECT_PRODUCTION_URL
  );
  const vercelPreviewUrl = normalizeOrigin(process.env.VERCEL_URL);
  const reqOrigin = getRequestOrigin(req);

  if (isHostedProduction) {
    const prodCandidates = [
      envAppUrl,
      reqOrigin,
      vercelProdUrl,
      vercelPreviewUrl,
      FALLBACK_PRODUCTION_URL,
    ];
    for (const candidate of prodCandidates) {
      if (candidate && !isLocalhostOrigin(candidate)) {
        return candidate.replace(/^http:\/\//i, "https://");
      }
    }
    return FALLBACK_PRODUCTION_URL;
  }

  // In local development, prefer the actual incoming request origin (supports LAN IPs for physical phones)
  if (reqOrigin) return reqOrigin;
  if (envAppUrl) return envAppUrl;
  return FALLBACK_LOCAL_URL;
}

export function isMobileDeepLinkUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  return (
    url.startsWith("skilled4u://") ||
    url.startsWith("skilled4uapp://") ||
    url.startsWith("skilled4u-artisan://") ||
    url.startsWith("skilled4u-customer://") ||
    url.startsWith("exp://") ||
    url.startsWith("exps://")
  );
}

export function isSafePaymentReturnUrl(
  url: string | null | undefined,
  publicOrigin: string
): url is string {
  if (!url) return false;
  if (isMobileDeepLinkUrl(url)) return true;
  const normalizedPublic = normalizeOrigin(publicOrigin);
  if (!normalizedPublic) return false;
  try {
    const parsed = new URL(url);
    return parsed.origin === normalizedPublic;
  } catch {
    return false;
  }
}

export function isStaleOrBrokenCheckoutUrl(
  checkoutUrl: string | null | undefined,
  options: { isLiveOrRealSandbox: boolean }
): boolean {
  const trimmed = (checkoutUrl || "").trim();
  if (!trimmed) return true;
  // Never serve legacy admin-route mock URLs to customers
  if (trimmed.includes("/admin/payments")) return true;
  // When running real Bachs (live or bachs_sandbox), reject mock/localhost URLs
  if (options.isLiveOrRealSandbox) {
    if (isLocalhostOrigin(trimmed) || trimmed.includes("/checkout/sandbox")) {
      return true;
    }
  }
  return false;
}
