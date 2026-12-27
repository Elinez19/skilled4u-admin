import { NextRequest, NextResponse, connection } from "next/server";
import { z } from "zod";
import { consumeMobileOAuthHandoff } from "@/lib/google-oauth";

const exchangeSchema = z.object({
  nonce: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{24,128}$/, "Invalid OAuth handoff nonce"),
});

/**
 * POST /api/v1/auth/google/exchange (also reachable at /v1/auth/google/exchange)
 * Single-use fallback exchange for Mobile Google OAuth:
 * If Android Chrome Custom Tabs blocks custom-scheme / intent:// auto-return or the user
 * closes the browser tab after completing Google sign-in, the mobile app exchanges its
 * locally generated 256-bit `mobileNonce` for the completed session token (or error).
 */
export async function POST(req: NextRequest) {
  try {
    await connection();
  } catch {
    // Direct invocation outside Next.js request store
  }

  try {
    const rawBody = await req.json().catch(() => ({}));
    const parsed = exchangeSchema.safeParse(rawBody);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "Invalid OAuth nonce",
          code: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const handoff = await consumeMobileOAuthHandoff(parsed.data.nonce);
    if (!handoff) {
      return NextResponse.json(
        {
          data: {
            status: "pending",
          },
        },
        {
          headers: {
            "Cache-Control": "no-store, no-cache, must-revalidate, private",
          },
        }
      );
    }

    return NextResponse.json(
      {
        data: handoff,
      },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate, private",
        },
      }
    );
  } catch (error) {
    console.error("POST /api/v1/auth/google/exchange error:", error);
    return NextResponse.json(
      { error: "Failed to exchange Google OAuth session" },
      { status: 500 }
    );
  }
}
