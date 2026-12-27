import { NextRequest, NextResponse, connection } from "next/server";
import { protectAuthLogin } from "@/lib/arcjet";
import {
  completeGoogleAuthentication,
  GOOGLE_OAUTH_STATE_COOKIE,
  verifyGoogleIdToken,
  verifyOAuthStatePayload,
} from "@/lib/google-oauth";

function isMobileDeepLinkUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  return (
    url.startsWith("skilled4u://") ||
    url.startsWith("skilled4uapp://") ||
    url.startsWith("skilled4u-artisan://") ||
    url.startsWith("skilled4u-customer://") ||
    url.startsWith("exp://")
  );
}

function redirectWithOAuthError(
  req: NextRequest,
  errorCode: string,
  options?: {
    reason?: string;
    message?: string;
    callbackUrl?: string | null;
  }
) {
  if (isMobileDeepLinkUrl(options?.callbackUrl)) {
    const deepLinkUrl = new URL(options!.callbackUrl!);
    deepLinkUrl.searchParams.set("error", errorCode);
    if (options?.message) {
      deepLinkUrl.searchParams.set("error_description", options.message);
    }
    const response = NextResponse.redirect(deepLinkUrl.toString(), {
      status: 302,
    });
    response.cookies.delete(GOOGLE_OAUTH_STATE_COOKIE);
    return response;
  }

  const loginUrl = new URL("/login", req.url);
  if (options?.reason) {
    loginUrl.searchParams.set("reason", options.reason);
  }
  loginUrl.searchParams.set("error", errorCode);
  const response = NextResponse.redirect(loginUrl, { status: 302 });
  response.cookies.delete(GOOGLE_OAUTH_STATE_COOKIE);
  return response;
}

/**
 * GET /api/v1/auth/google/callback (also reachable at /v1/auth/google/callback)
 * Handles Google OAuth 2.0 Authorization Code callback:
 * - Verifies HMAC-signed CSRF state cookie in constant time
 * - Exchanges authorization code with PKCE `code_verifier`
 * - Validates Google `id_token` (`aud`, `iss`, `email_verified === true`)
 * - Enforces Admin Portal RBAC (prevents unauthorized Google accounts from accessing /admin)
 * - Stamps role-based session timeout (Admin: 8h max / 30m idle; Artisan: 7d max / 24h idle; Customer: 30d max / 7d idle)
 */
export async function GET(req: NextRequest) {
  try {
    await connection();
  } catch {
    // Direct invocation outside Next.js request store
  }

  try {
    const blocked = await protectAuthLogin(req);
    if (blocked) return blocked;

    const { searchParams } = req.nextUrl;
    const oauthError = searchParams.get("error");
    const code = searchParams.get("code");
    const queryState = searchParams.get("state");
    const stateCookie = req.cookies.get(GOOGLE_OAUTH_STATE_COOKIE)?.value;

    const stateCheck = verifyOAuthStatePayload(stateCookie, queryState);
    const mobileCallback = stateCheck.ok ? stateCheck.payload.callbackUrl : null;

    if (oauthError) {
      return redirectWithOAuthError(req, "google_cancelled", {
        message: "Google sign-in was cancelled.",
        callbackUrl: mobileCallback,
      });
    }

    if (!stateCheck.ok || !code) {
      return redirectWithOAuthError(req, "google_state_invalid", {
        message: stateCheck.ok
          ? "Missing Google authorization code."
          : stateCheck.error,
        callbackUrl: mobileCallback,
      });
    }

    const statePayload = stateCheck.payload;
    const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();

    if (!clientId || !clientSecret) {
      return redirectWithOAuthError(req, "google_not_configured", {
        message: "Google OAuth is not configured on the server.",
        callbackUrl: statePayload.callbackUrl,
      });
    }

    // Exchange authorization code + PKCE code_verifier for Google tokens
    const tokenParams = new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: statePayload.redirectUri,
      grant_type: "authorization_code",
      code_verifier: statePayload.codeVerifier,
    });

    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: tokenParams.toString(),
      cache: "no-store",
    });

    if (!tokenRes.ok) {
      return redirectWithOAuthError(req, "google_token_exchange_failed", {
        message: "Failed to exchange Google authorization code.",
        callbackUrl: statePayload.callbackUrl,
      });
    }

    const tokenData = (await tokenRes.json()) as {
      access_token?: string;
      id_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };

    if (!tokenData.id_token) {
      return redirectWithOAuthError(req, "google_missing_id_token", {
        message: "Google did not return an identity token.",
        callbackUrl: statePayload.callbackUrl,
      });
    }

    // Cryptographically verify id_token claims and email_verified === true
    const verified = await verifyGoogleIdToken(tokenData.id_token);
    if (!verified.ok) {
      return redirectWithOAuthError(req, "google_unverified_email", {
        message: verified.error,
        callbackUrl: statePayload.callbackUrl,
      });
    }

    const ipAddress =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "127.0.0.1";
    const userAgent = req.headers.get("user-agent") || "Skilled4U-Web/1.0";

    const accessTokenExpiresAt = tokenData.expires_in
      ? new Date(Date.now() + tokenData.expires_in * 1000)
      : undefined;

    const authResult = await completeGoogleAuthentication({
      profile: verified.profile,
      portal: statePayload.portal,
      requestedRole: statePayload.role,
      ipAddress,
      userAgent,
      tokens: {
        accessToken: tokenData.access_token,
        refreshToken: tokenData.refresh_token,
        idToken: tokenData.id_token,
        accessTokenExpiresAt,
        scope: tokenData.scope,
      },
    });

    if (!authResult.ok) {
      if (authResult.code === "FORBIDDEN_ADMIN_PORTAL") {
        return redirectWithOAuthError(req, "google_not_admin", {
          reason: "unauthorized",
          message: authResult.error,
          callbackUrl: statePayload.callbackUrl,
        });
      }
      if (authResult.code === "ACCOUNT_SUSPENDED") {
        return redirectWithOAuthError(req, "account_suspended", {
          reason: "unauthorized",
          message: authResult.error,
          callbackUrl: statePayload.callbackUrl,
        });
      }
      if (authResult.code === "ROLE_MISMATCH") {
        return redirectWithOAuthError(req, "role_mismatch", {
          reason: "unauthorized",
          message: authResult.error,
          callbackUrl: statePayload.callbackUrl,
        });
      }
      return redirectWithOAuthError(req, "google_oauth_failed", {
        message: authResult.error,
        callbackUrl: statePayload.callbackUrl,
      });
    }

    // Determine redirect target (support mobile custom deep links or internal web routes)
    const targetCallback = statePayload.callbackUrl || "/admin";
    const isMobileDeepLink = isMobileDeepLinkUrl(targetCallback);

    let redirectDestination: string;
    if (isMobileDeepLink) {
      const deepLinkUrl = new URL(targetCallback);
      deepLinkUrl.searchParams.set("token", authResult.rawToken);
      deepLinkUrl.searchParams.set("role", authResult.sessionPolicy.role);
      redirectDestination = deepLinkUrl.toString();
    } else {
      redirectDestination = new URL(targetCallback, req.url).toString();
    }

    const response = NextResponse.redirect(redirectDestination, {
      status: 302,
    });

    const isHttps = req.nextUrl.protocol === "https:";
    response.cookies.delete(GOOGLE_OAUTH_STATE_COOKIE);
    response.cookies.set(
      "better-auth.session_token",
      authResult.signedCookieToken,
      {
        httpOnly: true,
        sameSite: "lax",
        secure: isHttps,
        path: "/",
        maxAge: authResult.sessionPolicy.maxAgeSeconds,
      }
    );

    return response;
  } catch (error) {
    if (
      (error as { digest?: string })?.digest === "NEXT_PRERENDER_INTERRUPTED"
    ) {
      throw error;
    }
    console.error("GET /api/v1/auth/google/callback error:", error);
    return redirectWithOAuthError(req, "google_oauth_failed");
  }
}

