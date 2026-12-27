import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { toNextJsHandler } from "better-auth/next-js";

const handlers = toNextJsHandler(auth);


const ALLOWED_GET_EXACT = new Set([
  "/api/auth/get-session",
  "/api/auth/ok",
  "/api/auth/verify-email",
  "/api/auth/error",
]);

const ALLOWED_GET_PREFIXES = ["/api/auth/callback/"];

const ALLOWED_POST_EXACT = new Set(["/api/auth/sign-out"]);

function directAuthDisabledResponse() {
  return NextResponse.json(
    {
      error:
        "Direct authentication via /api/auth is disabled. Please use /api/v1/auth/* endpoints.",
      code: "DIRECT_AUTH_DISABLED",
    },
    { status: 403 }
  );
}

export async function GET(req: NextRequest) {
  const pathname = req.nextUrl.pathname;
  const isAllowed =
    ALLOWED_GET_EXACT.has(pathname) ||
    ALLOWED_GET_PREFIXES.some((prefix) => pathname.startsWith(prefix));

  if (!isAllowed) {
    return directAuthDisabledResponse();
  }

  return handlers.GET(req);
}

export async function POST(req: NextRequest) {
  const pathname = req.nextUrl.pathname;
  if (!ALLOWED_POST_EXACT.has(pathname)) {
    return directAuthDisabledResponse();
  }

  return handlers.POST(req);
}
