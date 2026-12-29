import { NextRequest, NextResponse, connection } from "next/server";
import { desc, eq, or } from "drizzle-orm";
import { db } from "@/db";
import { artisans, bookings, payments } from "@/db/schema";
import { normalizeUserRole, requireAuth } from "@/lib/auth-guard";
import { syncPaymentWithBachs } from "@/lib/payment-settlement";

/**
 * GET /api/v1/payments/[id]/verify
 * Actively verifies a payment (by payment.id, payment.reference, or bookingId)
 * directly against Bachs.io so mobile apps and admins get immediate status confirmation
 * even if asynchronous webhook delivery lags.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await connection();
  } catch {
    // Direct invocation outside Next.js request store
  }

  try {
    const guard = await requireAuth(req);
    if (!guard.ok) return guard.response;

    const { id } = await context.params;
    const lookupKey = (id || "").trim();
    if (!lookupKey) {
      return NextResponse.json(
        { error: "Payment id, reference, or bookingId is required" },
        { status: 400 }
      );
    }

    const [payment] = await db
      .select()
      .from(payments)
      .where(
        or(
          eq(payments.id, lookupKey),
          eq(payments.reference, lookupKey),
          eq(payments.bookingId, lookupKey)
        )
      )
      .orderBy(desc(payments.createdAt))
      .limit(1);

    if (!payment) {
      return NextResponse.json(
        { error: "Payment record not found", code: "NOT_FOUND" },
        { status: 404 }
      );
    }

    const caller = guard.auth.user;
    const callerRole = normalizeUserRole(caller.role);
    const isAdmin = callerRole === "admin";
    const isCustomer =
      caller.email.toLowerCase() === payment.clientEmail.toLowerCase();

    let isAssignedArtisan = false;
    if (callerRole === "artisan" && payment.artisanId) {
      const [art] = await db
        .select({ id: artisans.id })
        .from(artisans)
        .where(
          or(eq(artisans.userId, caller.id), eq(artisans.email, caller.email))
        )
        .limit(1);
      isAssignedArtisan = Boolean(art && art.id === payment.artisanId);
    }

    if (!isAdmin && !isCustomer && !isAssignedArtisan) {
      return NextResponse.json(
        { error: "Forbidden: You cannot verify this payment.", code: "FORBIDDEN" },
        { status: 403 }
      );
    }

    const syncResult = await syncPaymentWithBachs(payment);

    let bookingPaymentStatus: string | null = null;
    if (syncResult.payment.bookingId) {
      const [bk] = await db
        .select({ paymentStatus: bookings.paymentStatus })
        .from(bookings)
        .where(eq(bookings.id, syncResult.payment.bookingId))
        .limit(1);
      bookingPaymentStatus = bk?.paymentStatus ?? null;
    }

    return NextResponse.json({
      data: syncResult.payment,
      synced: syncResult.synced,
      gatewayStatus: syncResult.gatewayStatus,
      bookingPaymentStatus,
    });
  } catch (error) {
    console.error("GET /api/v1/payments/[id]/verify error:", error);
    return NextResponse.json(
      { error: "Failed to verify payment with Bachs.io" },
      { status: 500 }
    );
  }
}
