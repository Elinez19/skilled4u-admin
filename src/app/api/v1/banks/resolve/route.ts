import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { protectMutationApi } from "@/lib/arcjet";
import { requireAuth } from "@/lib/auth-guard";
import {
  formatBachsErrorMessage,
  resolveBachsBankAccount,
} from "@/lib/bachs";

const resolveBankSchema = z.object({
  bankCode: z.string().trim().min(2, "bankCode is required").max(20),
  accountNumber: z
    .string()
    .trim()
    .regex(/^\d{10}$/, "Bank account number (NUBAN) must be exactly 10 digits"),
});

/**
 * POST /api/v1/banks/resolve
 * Verifies a 10-digit Nigerian NUBAN account number against Bachs.io and returns the account holder's name.
 */
export async function POST(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const guard = await requireAuth(req, ["artisan", "admin"]);
    if (!guard.ok) return guard.response;

    const rawBody = await req.json().catch(() => ({}));
    const parsed = resolveBankSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ||
            "Valid bankCode and 10-digit accountNumber are required",
          code: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const result = await resolveBachsBankAccount(parsed.data);
    return NextResponse.json({ data: result });
  } catch (error) {
    console.error("POST /api/v1/banks/resolve error:", error);
    return NextResponse.json(
      { error: formatBachsErrorMessage(error) },
      { status: 502 }
    );
  }
}
