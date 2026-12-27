import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const ALLOWED_ORIGINS = new Set([
  "http://localhost:3000",
  "http://localhost:3001",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:3001",
  "http://localhost:8081",
  "http://127.0.0.1:8081",
  "https://backend.skilled4u.com",
  "https://skilled4u.com",
  "https://www.skilled4u.com",
  "https://skilled4u.ng",
  "https://www.skilled4u.ng",
  ...(process.env.NEXT_PUBLIC_APP_URL ? [process.env.NEXT_PUBLIC_APP_URL] : []),
  ...(process.env.BETTER_AUTH_URL ? [process.env.BETTER_AUTH_URL] : []),
]);

function isTrustedOrigin(origin: string): boolean {
  if (!origin) return false;
  return (
    ALLOWED_ORIGINS.has(origin) ||
    origin.startsWith("exp://") ||
    origin.startsWith("exps://") ||
    origin.startsWith("skilled4u://") ||
    origin.startsWith("skilled4uapp://")
  );
}

export function proxy(request: NextRequest) {
  const { pathname, searchParams } = request.nextUrl;
  const origin = request.headers.get("origin") || "";

  // 1. API CORS Handling (No wildcard '*' paired with Allow-Credentials)
  const isApiRoute =
    pathname.startsWith("/api/auth") ||
    pathname.startsWith("/api/v1") ||
    pathname.startsWith("/v1/");

  if (isApiRoute) {
    const trusted = isTrustedOrigin(origin);
    const corsHeaders: Record<string, string> = {
      "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers":
        "Content-Type, Authorization, X-Requested-With, Accept, X-Skilled4U-Client",
      "Access-Control-Expose-Headers": "set-auth-token",
    };

    if (trusted) {
      corsHeaders["Access-Control-Allow-Origin"] = origin;
      corsHeaders["Access-Control-Allow-Credentials"] = "true";
      corsHeaders["Vary"] = "Origin";
    }

    if (request.method === "OPTIONS") {
      return new NextResponse(null, {
        status: 204,
        headers: corsHeaders,
      });
    }

    const response = NextResponse.next();
    for (const [k, v] of Object.entries(corsHeaders)) {
      response.headers.set(k, v);
    }
    return response;
  }

  // 2. Web Admin Portal Route Protection
  const sessionCookie =
    request.cookies.get("better-auth.session_token")?.value ||
    request.cookies.get("__Secure-better-auth.session_token")?.value;

  const isLoginRoute = pathname === "/login" || pathname === "/admin/login";
  const isPublicAdminAuthRoute =
    isLoginRoute ||
    pathname === "/admin/forgot-password" ||
    pathname === "/admin/reset-password";
  const isProtectedAdminRoute =
    (pathname === "/admin" || pathname.startsWith("/admin/")) &&
    !isPublicAdminAuthRoute;

  if (isProtectedAdminRoute && !sessionCookie) {
    const loginUrl = new URL("/login", request.url);
    if (pathname !== "/admin") {
      loginUrl.searchParams.set("callbackUrl", pathname);
    }
    return NextResponse.redirect(loginUrl);
  }

  if (isLoginRoute && sessionCookie) {
    const reason = searchParams.get("reason");
    const oauthError = searchParams.get("error");
    if (
      reason === "timeout" ||
      reason === "unauthorized" ||
      reason === "signed_out" ||
      oauthError
    ) {
      // Fallback cookie cleanup (e.g. if the logout API call failed or timed out)
      const response = NextResponse.next();
      response.cookies.delete("better-auth.session_token");
      response.cookies.set("__Secure-better-auth.session_token", "", {
        httpOnly: true,
        sameSite: "lax",
        secure: true,
        path: "/",
        maxAge: 0,
      });
      return response;
    }
    return NextResponse.redirect(new URL("/admin", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/admin/:path*",
    "/login",
    "/api/auth/:path*",
    "/api/v1/:path*",
    "/v1/:path*",
  ],
};
