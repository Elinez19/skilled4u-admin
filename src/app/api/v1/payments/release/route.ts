import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { protectMutationApi } from "@/lib/arcjet";
import { recordAdminAudit } from "@/lib/audit";
import { normalizeUserRole, requireAuth } from "@/lib/auth-guard";
import { executeEscrowRelease } from "@/lib/payment-settlement";

const releasePaymentSchema = z.object({
  paymentId: z.string().trim().min(1, "paymentId is required"),
});

export async function POST(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const guard = await requireAuth(req);
    if (!guard.ok) return guard.response;

    const rawBody = await req.json().catch(() => ({}));
    const parsed = releasePaymentSchema.safeParse(rawBody);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "paymentId is required",
          code: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const caller = guard.auth.user;
    const callerRole = normalizeUserRole(caller.role);

    if (callerRole !== "admin" && callerRole !== "client") {
      return NextResponse.json(
        {
          error:
            "Forbidden: Only an Administrator or the booking customer can authorize an escrow release.",
          code: "FORBIDDEN",
        },
        { status: 403 }
      );
    }

    const result = await executeEscrowRelease({
      paymentId: parsed.data.paymentId,
      actorRole: callerRole,
      actorUserId: caller.id,
      actorEmail: caller.email,
    });

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error, code: result.code },
        { status: result.status }
      );
    }

    if (callerRole === "admin") {
      await recordAdminAudit({
        actorId: caller.id,
        actorEmail: caller.email,
        action: "release_escrow",
        details: {
          paymentId: result.payment.id,
          reference: result.payment.reference,
          payoutId: result.payout.payoutId,
          payoutStatus: result.payout.payoutStatus,
          artisanPayout: result.payment.artisanPayout,
          mode: result.payout.mode,
        },
      });
    }

    return NextResponse.json(
      {
        data: result.payment,
        payout: result.payout,
      },
      { status: result.payment.status === "settling" ? 202 : 200 }
    );
  } catch (error) {
    console.error("POST /api/v1/payments/release error:", error);
    return NextResponse.json(
      { error: "Failed to release escrow via Bachs.io" },
      { status: 500 }
    );
  }
}
