import { NextRequest, NextResponse, after, connection } from "next/server";
import { protectAuthLogin } from "@/lib/arcjet";
import {
  completeGoogleAuthentication,
  GOOGLE_OAUTH_STATE_COOKIE,
  storeMobileOAuthHandoff,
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
    url.startsWith("exp://") ||
    url.startsWith("exps://")
  );
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function shouldUseHtmlDeepLinkHandoff(req: NextRequest): boolean {
  const ua = req.headers.get("user-agent") || "";
  // Android Chrome Custom Tabs frequently stalls on bare HTTP 302 redirects to custom URL schemes
  // after cross-origin OAuth hops (leaving the tab frozen on accounts.google.com).
  // Serving a lightweight 200 OK HTML handoff page commits the navigation immediately,
  // auto-triggers the deep link, and provides a 1-tap button with a real user gesture as fallback.
  // iOS ASWebAuthenticationSession intercepts 302 custom-scheme redirects natively without flicker.
  return /android/i.test(ua);
}

function buildAndroidIntentUrl(deepLinkUrl: string): string | null {
  try {
    const parsed = new URL(deepLinkUrl);
    const scheme = parsed.protocol.replace(/:$/, "").toLowerCase();
    const withoutScheme = deepLinkUrl.slice(parsed.protocol.length + 2);
    let pkg = "";
    if (scheme === "skilled4uapp") {
      pkg = "com.elinez.skilled4uapp";
    } else if (scheme === "exp" || scheme === "exps") {
      pkg = "host.exp.exponent";
    }
    const intentParts = [
      `scheme=${scheme}`,
      "action=android.intent.action.VIEW",
      "category=android.intent.category.BROWSABLE",
    ];
    if (pkg) {
      intentParts.push(`package=${pkg}`);
    }
    return `intent://${withoutScheme}#Intent;${intentParts.join(";")};end`;
  } catch {
    return null;
  }
}

function buildMobileDeepLinkResponse(
  req: NextRequest,
  deepLinkUrl: string,
  options: {
    status: "success" | "error";
    title: string;
    subtitle: string;
    buttonLabel?: string;
    hasMobileNonce?: boolean;
  }
): NextResponse {
  if (!shouldUseHtmlDeepLinkHandoff(req)) {
    return NextResponse.redirect(deepLinkUrl, { status: 302 });
  }

  const intentUrl = buildAndroidIntentUrl(deepLinkUrl);
  const primaryHref = intentUrl || deepLinkUrl;
  const safePrimaryHref = escapeHtml(primaryHref);
  const safeDirectHref = escapeHtml(deepLinkUrl);
  const safeTitle = escapeHtml(options.title);
  const safeSubtitle = escapeHtml(options.subtitle);
  const safeButtonLabel = escapeHtml(
    options.buttonLabel || "Return to Skilled4U"
  );
  const jsPrimaryTarget = JSON.stringify(primaryHref).replace(/</g, "\\u003c");
  const isError = options.status === "error";
  const badgeBg = isError ? "#FEF2F2" : "#EFF6FF";
  const badgeColor = isError ? "#DC2626" : "#1664F6";
  const badgeText = isError ? "Sign-In Notice" : "Google Verified";
  const closeHint = options.hasMobileNonce
    ? isError
      ? "Or tap ✕ at the top-left to return to Skilled4U."
      : "Or tap ✕ at the top-left to return — you&apos;re already signed in!"
    : "If Skilled4U didn&apos;t open automatically, tap the button above.";

  const html = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="referrer" content="no-referrer" />
    <title>${safeTitle} — Skilled4U</title>
    <style>
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-height: 100vh;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 24px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
        background: linear-gradient(160deg, #eff6ff 0%, #dbeafe 50%, #e0f2fe 100%);
        color: #071a38;
      }
      .card {
        width: 100%;
        max-width: 390px;
        background: rgba(255, 255, 255, 0.96);
        border: 1.5px solid #bfdbfe;
        border-radius: 28px;
        padding: 32px 24px 28px;
        text-align: center;
        box-shadow: 0 20px 50px rgba(15, 50, 120, 0.12);
      }
      .logo {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 56px;
        height: 56px;
        border-radius: 18px;
        background: linear-gradient(180deg, #478bff 0%, #1664f6 60%, #0a35c7 100%);
        color: #ffffff;
        font-size: 22px;
        font-weight: 900;
        letter-spacing: -0.02em;
        margin-bottom: 16px;
        box-shadow: 0 10px 24px rgba(22, 100, 246, 0.28);
      }
      .badge {
        display: inline-block;
        padding: 5px 12px;
        border-radius: 999px;
        background: ${badgeBg};
        color: ${badgeColor};
        font-size: 12px;
        font-weight: 700;
        letter-spacing: 0.02em;
        margin-bottom: 12px;
      }
      h1 {
        margin: 0 0 8px;
        font-size: 21px;
        line-height: 1.3;
        font-weight: 800;
        color: #071a38;
      }
      p {
        margin: 0 0 24px;
        font-size: 14px;
        line-height: 1.55;
        color: #4b6587;
      }
      .btn {
        display: block;
        width: 100%;
        padding: 15px 20px;
        border-radius: 999px;
        background: linear-gradient(180deg, #478bff 0%, #1664f6 55%, #0a35c7 100%);
        color: #ffffff;
        font-size: 15px;
        font-weight: 700;
        text-decoration: none;
        box-shadow: 0 10px 24px rgba(22, 100, 246, 0.28);
      }
      .alt-link {
        display: inline-block;
        margin-top: 14px;
        font-size: 13px;
        font-weight: 600;
        color: #1664f6;
        text-decoration: underline;
      }
      .hint {
        margin-top: 14px;
        margin-bottom: 0;
        font-size: 12px;
        line-height: 1.5;
        color: #64748b;
      }
    </style>
  </head>
  <body>
    <main class="card">
      <div class="logo">S4</div>
      <div><span class="badge">${badgeText}</span></div>
      <h1>${safeTitle}</h1>
      <p>${safeSubtitle}</p>
      <a id="return-app-btn" class="btn" href="${safePrimaryHref}">${safeButtonLabel}</a>
      ${intentUrl ? `<a id="direct-link-btn" class="alt-link" href="${safeDirectHref}">Try direct app link</a>` : ""}
      <p id="fallback-hint" class="hint">${closeHint}</p>
    </main>
    <script>
      (function () {
        var target = ${jsPrimaryTarget};
        setTimeout(function () {
          try {
            window.location.href = target;
          } catch (e) {}
        }, 60);
      })();
    </script>
  </body>
</html>`;

  return new NextResponse(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate, private",
      Pragma: "no-cache",
      "Referrer-Policy": "no-referrer",
    },
  });
}

function scheduleOAuthBackgroundTask(task: () => Promise<void>) {
  try {
    after(async () => {
      try {
        await task();
      } catch (err) {
        console.error("Google OAuth background task error:", err);
      }
    });
  } catch {
    void task().catch((err) => {
      console.error("Google OAuth background task fallback error:", err);
    });
  }
}

async function redirectWithOAuthError(
  req: NextRequest,
  errorCode: string,
  options?: {
    reason?: string;
    message?: string;
    callbackUrl?: string | null;
    mobileNonce?: string;
  }
) {
  if (options?.mobileNonce) {
    await storeMobileOAuthHandoff(options.mobileNonce, {
      status: "error",
      error: errorCode,
      errorDescription: options.message,
    });
  }

  if (isMobileDeepLinkUrl(options?.callbackUrl)) {
    const deepLinkUrl = new URL(options!.callbackUrl!);
    deepLinkUrl.searchParams.set("error", errorCode);
    if (options?.message) {
      deepLinkUrl.searchParams.set("error_description", options.message);
    }
    const response = buildMobileDeepLinkResponse(req, deepLinkUrl.toString(), {
      status: "error",
      title:
        errorCode === "google_cancelled"
          ? "Google Sign-In Cancelled"
          : "Could Not Complete Sign-In",
      subtitle:
        options?.message ||
        "Tap below to return to the Skilled4U app and try again.",
      buttonLabel: "Return to Skilled4U",
      hasMobileNonce: Boolean(options?.mobileNonce),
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
    const { searchParams } = req.nextUrl;
    const oauthError = searchParams.get("error");
    const code = searchParams.get("code");
    const queryState = searchParams.get("state");
    const stateCookie = req.cookies.get(GOOGLE_OAUTH_STATE_COOKIE)?.value;

    const stateCheck = verifyOAuthStatePayload(stateCookie, queryState);
    const mobileCallback = stateCheck.ok ? stateCheck.payload.callbackUrl : null;
    const mobileNonce = stateCheck.ok ? stateCheck.payload.mobileNonce : undefined;

    // Rate-limit invalid/unauthenticated callback hits without double-counting valid OAuth sessions
    // that already passed protectAuthLogin on GET /v1/auth/google.
    if (!stateCheck.ok) {
      const blocked = await protectAuthLogin(req);
      if (blocked) {
        return await redirectWithOAuthError(req, "rate_limited", {
          message: "Too many sign-in attempts. Please wait a minute and try again.",
          callbackUrl: mobileCallback,
          mobileNonce,
        });
      }
    }

    if (oauthError) {
      return await redirectWithOAuthError(req, "google_cancelled", {
        message: "Google sign-in was cancelled.",
        callbackUrl: mobileCallback,
        mobileNonce,
      });
    }

    if (!stateCheck.ok || !code) {
      return await redirectWithOAuthError(req, "google_state_invalid", {
        message: stateCheck.ok
          ? "Missing Google authorization code."
          : stateCheck.error,
        callbackUrl: mobileCallback,
        mobileNonce,
      });
    }

    const statePayload = stateCheck.payload;
    const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();

    if (!clientId || !clientSecret) {
      return await redirectWithOAuthError(req, "google_not_configured", {
        message: "Google OAuth is not configured on the server.",
        callbackUrl: statePayload.callbackUrl,
        mobileNonce: statePayload.mobileNonce,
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
      return await redirectWithOAuthError(req, "google_token_exchange_failed", {
        message: "Failed to exchange Google authorization code.",
        callbackUrl: statePayload.callbackUrl,
        mobileNonce: statePayload.mobileNonce,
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
      return await redirectWithOAuthError(req, "google_missing_id_token", {
        message: "Google did not return an identity token.",
        callbackUrl: statePayload.callbackUrl,
        mobileNonce: statePayload.mobileNonce,
      });
    }

    // Cryptographically verify id_token claims and email_verified === true
    const verified = await verifyGoogleIdToken(tokenData.id_token);
    if (!verified.ok) {
      return await redirectWithOAuthError(req, "google_unverified_email", {
        message: verified.error,
        callbackUrl: statePayload.callbackUrl,
        mobileNonce: statePayload.mobileNonce,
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
      scheduleBackgroundTask: scheduleOAuthBackgroundTask,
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
        return await redirectWithOAuthError(req, "google_not_admin", {
          reason: "unauthorized",
          message: authResult.error,
          callbackUrl: statePayload.callbackUrl,
          mobileNonce: statePayload.mobileNonce,
        });
      }
      if (authResult.code === "ACCOUNT_SUSPENDED") {
        return await redirectWithOAuthError(req, "account_suspended", {
          reason: "unauthorized",
          message: authResult.error,
          callbackUrl: statePayload.callbackUrl,
          mobileNonce: statePayload.mobileNonce,
        });
      }
      if (authResult.code === "ROLE_MISMATCH") {
        return await redirectWithOAuthError(req, "role_mismatch", {
          reason: "unauthorized",
          message: authResult.error,
          callbackUrl: statePayload.callbackUrl,
          mobileNonce: statePayload.mobileNonce,
        });
      }
      return await redirectWithOAuthError(req, "google_oauth_failed", {
        message: authResult.error,
        callbackUrl: statePayload.callbackUrl,
        mobileNonce: statePayload.mobileNonce,
      });
    }

    if (statePayload.mobileNonce) {
      await storeMobileOAuthHandoff(statePayload.mobileNonce, {
        status: "success",
        token: authResult.rawToken,
        role: authResult.sessionPolicy.role,
      });
    }

    // Determine redirect target (support mobile custom deep links or internal web routes)
    const targetCallback = statePayload.callbackUrl || "/admin";
    const isMobileDeepLink = isMobileDeepLinkUrl(targetCallback);

    let response: NextResponse;
    if (isMobileDeepLink) {
      const deepLinkUrl = new URL(targetCallback);
      deepLinkUrl.searchParams.set("token", authResult.rawToken);
      deepLinkUrl.searchParams.set("role", authResult.sessionPolicy.role);
      response = buildMobileDeepLinkResponse(req, deepLinkUrl.toString(), {
        status: "success",
        title: `Welcome, ${authResult.user.name}!`,
        subtitle: "Your Google account is verified. Returning you to the Skilled4U app…",
        buttonLabel: "Open Skilled4U App",
        hasMobileNonce: Boolean(statePayload.mobileNonce),
      });
    } else {
      const redirectDestination = new URL(targetCallback, req.url).toString();
      response = NextResponse.redirect(redirectDestination, {
        status: 302,
      });
    }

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

