import arcjet, {
  detectBot,
  shield,
  slidingWindow,
  validateEmail,
  type ArcjetMode,
} from "@arcjet/next";
import { NextRequest, NextResponse } from "next/server";

const rawArcjetKey = process.env.ARCJET_KEY?.trim() || "";
const hasLiveArcjetKey =
  rawArcjetKey.startsWith("ajkey_") &&
  !rawArcjetKey.includes("placeholder") &&
  rawArcjetKey.length > 16;

const arcjetMode: ArcjetMode = hasLiveArcjetKey ? "LIVE" : "DRY_RUN";
export const ajBase = hasLiveArcjetKey
  ? arcjet({
      key: rawArcjetKey,
      characteristics: ["ip.src"],
      rules: [
        shield({ mode: arcjetMode }),
        detectBot({
          mode: arcjetMode,
          allow: ["CATEGORY:SEARCH_ENGINE", "CURL"],
        }),
      ],
    })
  : null;

const ajBaseMobile = hasLiveArcjetKey
  ? arcjet({
      key: rawArcjetKey,
      characteristics: ["ip.src"],
      rules: [shield({ mode: arcjetMode })],
    })
  : null;

function isMobileAppRequest(req: NextRequest): boolean {
  const clientHeader = req.headers.get("x-skilled4u-client")?.toLowerCase();
  if (clientHeader === "mobile") return true;
  const authHeader = req.headers.get("authorization");
  if (authHeader?.toLowerCase().startsWith("bearer ")) return true;
  return false;
}

const ajLogin = ajBase
  ? ajBase.withRule(
      slidingWindow({
        mode: arcjetMode,
        interval: "10m",
        max: 10,
      })
    )
  : null;

const ajLoginMobile = ajBaseMobile
  ? ajBaseMobile.withRule(
      slidingWindow({
        mode: arcjetMode,
        interval: "10m",
        max: 10,
      })
    )
  : null;

const ajOtp = ajBase
  ? ajBase.withRule(
      slidingWindow({
        mode: arcjetMode,
        interval: "10m",
        max: 5,
      })
    )
  : null;

const ajOtpMobile = ajBaseMobile
  ? ajBaseMobile.withRule(
      slidingWindow({
        mode: arcjetMode,
        interval: "10m",
        max: 5,
      })
    )
  : null;

const ajRegister = ajBase
  ? ajBase
      .withRule(
        slidingWindow({
          mode: arcjetMode,
          interval: "15m",
          max: 5,
        })
      )
      .withRule(
        validateEmail({
          mode: arcjetMode,
          deny: ["DISPOSABLE", "INVALID", "NO_MX_RECORDS"],
        })
      )
  : null;

const ajRegisterMobile = ajBaseMobile
  ? ajBaseMobile
      .withRule(
        slidingWindow({
          mode: arcjetMode,
          interval: "15m",
          max: 5,
        })
      )
      .withRule(
        validateEmail({
          mode: arcjetMode,
          deny: ["DISPOSABLE", "INVALID", "NO_MX_RECORDS"],
        })
      )
  : null;

const ajMutation = ajBase
  ? ajBase.withRule(
      slidingWindow({
        mode: arcjetMode,
        interval: "1m",
        max: 60,
      })
    )
  : null;

const ajMutationMobile = ajBaseMobile
  ? ajBaseMobile.withRule(
      slidingWindow({
        mode: arcjetMode,
        interval: "1m",
        max: 60,
      })
    )
  : null;

// ---------------------------------------------------------------------------
// Deterministic In-Memory Sliding Window & Disposable Email Fallback
// (Ensures brute-force rate limits are always enforced even before ARCJET_KEY is set)
// ---------------------------------------------------------------------------
const slidingBuckets = new Map<string, number[]>();

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  "mailinator.com",
  "tempmail.com",
  "10minutemail.com",
  "guerrillamail.com",
  "yopmail.com",
  "trashmail.com",
  "sharklasers.com",
  "getnada.com",
  "maildrop.cc",
]);

function extractClientKey(req: NextRequest, suffix?: string): string {
  const forwarded = req.headers.get("x-forwarded-for");
  const realIp = req.headers.get("x-real-ip");
  const ip =
    forwarded?.split(",")[0]?.trim() ||
    realIp?.trim() ||
    "127.0.0.1";
  return suffix ? `${ip}:${suffix.toLowerCase().trim()}` : ip;
}

function checkLocalSlidingWindow(
  bucketKey: string,
  windowMs: number,
  maxRequests: number
): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const windowStart = now - windowMs;
  const timestamps = (slidingBuckets.get(bucketKey) || []).filter(
    (ts) => ts > windowStart
  );

  if (timestamps.length >= maxRequests) {
    const oldest = timestamps[0] ?? now;
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldest + windowMs - now) / 1000)
    );
    slidingBuckets.set(bucketKey, timestamps);
    return { allowed: false, retryAfterSeconds };
  }

  timestamps.push(now);
  slidingBuckets.set(bucketKey, timestamps);
  return { allowed: true, retryAfterSeconds: 0 };
}

/**
 * Protects POST /api/v1/auth/login against credential stuffing and brute force.
 * Dual-layer protection:
 * 1. Account-level rate limit: max 10 attempts per 10 minutes per email (immune to IP rotation)
 * 2. IP-level rate limit: max 30 attempts per 10 minutes per IP (blocks credential spraying)
 */
export async function protectAuthLogin(
  req: NextRequest,
  email?: string
): Promise<NextResponse | null> {
  const normEmail = email?.trim().toLowerCase();

  // 1. Account-level brute force protection
  if (normEmail) {
    const acctCheck = checkLocalSlidingWindow(
      `login:acct:${normEmail}`,
      10 * 60 * 1000,
      10
    );
    if (!acctCheck.allowed) {
      return NextResponse.json(
        {
          error: `Too many sign-in attempts for this account. Please wait ${acctCheck.retryAfterSeconds} seconds before trying again.`,
          code: "RATE_LIMITED",
        },
        {
          status: 429,
          headers: { "Retry-After": String(acctCheck.retryAfterSeconds) },
        }
      );
    }
  }

  // 2. IP-level spray protection
  const clientIp = extractClientKey(req);
  const ipCheck = checkLocalSlidingWindow(
    `login:ip:${clientIp}`,
    10 * 60 * 1000,
    30
  );
  if (!ipCheck.allowed) {
    return NextResponse.json(
      {
        error: `Too many sign-in attempts from this network. Please wait ${ipCheck.retryAfterSeconds} seconds before trying again.`,
        code: "RATE_LIMITED",
      },
      {
        status: 429,
        headers: { "Retry-After": String(ipCheck.retryAfterSeconds) },
      }
    );
  }

  const activeAjLogin = isMobileAppRequest(req) ? ajLoginMobile : ajLogin;
  if (activeAjLogin) {
    try {
      const decision = await activeAjLogin.protect(req);
      if (decision.isDenied()) {
        return NextResponse.json(
          {
            error: decision.reason.isRateLimit()
              ? "Too many sign-in attempts. Please wait a few minutes and try again."
              : "Sign-in request blocked by security policy.",
            code: decision.reason.isRateLimit() ? "RATE_LIMITED" : "FORBIDDEN",
          },
          { status: decision.reason.isRateLimit() ? 429 : 403 }
        );
      }
    } catch (err) {
      console.warn("[Arcjet] Login protection check warning:", err);
    }
  }

  return null;
}

/**
 * Protects POST /api/v1/auth/verify-otp against 6-digit OTP brute-forcing and email spam.
 * Dual-layer protection:
 * 1. Target account limit: max 5 attempts per 10 minutes per email (immune to IP rotation)
 * 2. Network limit: max 20 attempts per 10 minutes per IP
 */
export async function protectOtpEndpoint(
  req: NextRequest,
  email?: string,
  action?: string
): Promise<NextResponse | null> {
  const normEmail = email?.trim().toLowerCase();
  const act = action || "verify";

  // 1. Account-level OTP brute-force defense
  if (normEmail) {
    const acctCheck = checkLocalSlidingWindow(
      `otp:${act}:acct:${normEmail}`,
      10 * 60 * 1000,
      5
    );
    if (!acctCheck.allowed) {
      return NextResponse.json(
        {
          error: `Too many OTP requests or verification attempts for this account. Please wait ${acctCheck.retryAfterSeconds} seconds.`,
          code: "RATE_LIMITED",
        },
        {
          status: 429,
          headers: { "Retry-After": String(acctCheck.retryAfterSeconds) },
        }
      );
    }
  }

  // 2. IP-level spray defense
  const clientIp = extractClientKey(req);
  const ipCheck = checkLocalSlidingWindow(
    `otp:${act}:ip:${clientIp}`,
    10 * 60 * 1000,
    20
  );
  if (!ipCheck.allowed) {
    return NextResponse.json(
      {
        error: `Too many OTP requests from this network. Please wait ${ipCheck.retryAfterSeconds} seconds.`,
        code: "RATE_LIMITED",
      },
      {
        status: 429,
        headers: { "Retry-After": String(ipCheck.retryAfterSeconds) },
      }
    );
  }

  const activeAjOtp = isMobileAppRequest(req) ? ajOtpMobile : ajOtp;
  if (activeAjOtp) {
    try {
      const decision = await activeAjOtp.protect(req);
      if (decision.isDenied()) {
        return NextResponse.json(
          {
            error: decision.reason.isRateLimit()
              ? "Too many OTP attempts. Please wait 10 minutes before trying again."
              : "OTP request blocked by security policy.",
            code: decision.reason.isRateLimit() ? "RATE_LIMITED" : "FORBIDDEN",
          },
          { status: decision.reason.isRateLimit() ? 429 : 403 }
        );
      }
    } catch (err) {
      console.warn("[Arcjet] OTP protection check warning:", err);
    }
  }

  return null;
}

/**
 * Protects POST /api/v1/auth/register with rate limiting and disposable email blocking.
 * Limit: 5 registrations per 15 minutes per IP.
 */
export async function protectRegistration(
  req: NextRequest,
  email: string
): Promise<NextResponse | null> {
  const normalizedEmail = email.trim().toLowerCase();
  const domain = normalizedEmail.split("@")[1] || "";

  if (!domain || DISPOSABLE_EMAIL_DOMAINS.has(domain)) {
    return NextResponse.json(
      {
        error:
          "Disposable or temporary email addresses are not permitted on Skilled4U.",
        code: "INVALID_EMAIL_DOMAIN",
      },
      { status: 400 }
    );
  }

  const key = `register:${extractClientKey(req)}`;
  const local = checkLocalSlidingWindow(key, 15 * 60 * 1000, 10);
  if (!local.allowed) {
    return NextResponse.json(
      {
        error: `Too many account registration attempts. Please wait ${local.retryAfterSeconds} seconds.`,
        code: "RATE_LIMITED",
      },
      {
        status: 429,
        headers: { "Retry-After": String(local.retryAfterSeconds) },
      }
    );
  }

  const activeAjRegister = isMobileAppRequest(req)
    ? ajRegisterMobile
    : ajRegister;
  if (activeAjRegister) {
    try {
      const decision = await activeAjRegister.protect(req, { email: normalizedEmail });
      if (decision.isDenied()) {
        if (decision.reason.isEmail()) {
          return NextResponse.json(
            {
              error:
                "Please provide a valid, non-disposable email address with active mail records.",
              code: "INVALID_EMAIL",
            },
            { status: 400 }
          );
        }
        return NextResponse.json(
          {
            error: decision.reason.isRateLimit()
              ? "Too many registration attempts. Please wait before trying again."
              : "Registration blocked by security policy.",
            code: decision.reason.isRateLimit() ? "RATE_LIMITED" : "FORBIDDEN",
          },
          { status: decision.reason.isRateLimit() ? 429 : 403 }
        );
      }
    } catch (err) {
      console.warn("[Arcjet] Registration protection check warning:", err);
    }
  }

  return null;
}

/**
 * Protects general mutation API endpoints (/api/v1/*) against flood attacks.
 */
export async function protectMutationApi(
  req: NextRequest
): Promise<NextResponse | null> {
  const key = `mutation:${extractClientKey(req)}`;
  const local = checkLocalSlidingWindow(key, 60 * 1000, 90);
  if (!local.allowed) {
    return NextResponse.json(
      {
        error: "Rate limit exceeded. Please slow down your requests.",
        code: "RATE_LIMITED",
      },
      { status: 429 }
    );
  }

  const activeAjMutation = isMobileAppRequest(req)
    ? ajMutationMobile
    : ajMutation;
  if (activeAjMutation) {
    try {
      const decision = await activeAjMutation.protect(req);
      if (decision.isDenied()) {
        return NextResponse.json(
          {
            error: "Request blocked by security shield or rate limit.",
            code: "SECURITY_BLOCKED",
          },
          { status: decision.reason.isRateLimit() ? 429 : 403 }
        );
      }
    } catch (err) {
      console.warn("[Arcjet] Mutation protection check warning:", err);
    }
  }

  return null;
}

/**
 * Tight per-user + per-IP anti-abuse guard specifically for booking creation.
 * Prevents slot-squatting / DoS attacks against artisans.
 */
export async function protectBookingCreation(
  req: NextRequest,
  userId: string
): Promise<NextResponse | null> {
  const userCheck = checkLocalSlidingWindow(
    `booking-create:user:${userId}`,
    10 * 60 * 1000,
    12
  );
  if (!userCheck.allowed) {
    return NextResponse.json(
      {
        error: `Too many booking requests in a short period. Please wait ${userCheck.retryAfterSeconds} seconds before booking again.`,
        code: "BOOKING_RATE_LIMITED",
      },
      {
        status: 429,
        headers: { "Retry-After": String(userCheck.retryAfterSeconds) },
      }
    );
  }

  const ipCheck = checkLocalSlidingWindow(
    `booking-create:ip:${extractClientKey(req)}`,
    10 * 60 * 1000,
    30
  );
  if (!ipCheck.allowed) {
    return NextResponse.json(
      {
        error: `Too many booking requests from this network. Please wait ${ipCheck.retryAfterSeconds} seconds.`,
        code: "BOOKING_RATE_LIMITED",
      },
      {
        status: 429,
        headers: { "Retry-After": String(ipCheck.retryAfterSeconds) },
      }
    );
  }

  return null;
}

