import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { normalizeUserRole, requireAuth } from "@/lib/auth-guard";
import { protectMutationApi } from "@/lib/arcjet";
import { db } from "@/db";
import { bookings, payments } from "@/db/schema";
import {
  initializeBachsPayment,
  type BachsCurrency,
  type BachsPaymentMethod,
} from "@/lib/bachs";

const initializePaymentSchema = z.object({
  bookingId: z.string().trim().min(1).optional().nullable(),
  clientName: z.string().trim().min(1).max(120).optional(),
  clientEmail: z.string().trim().email().optional(),
  artisanId: z.string().trim().min(1).optional().nullable(),
  artisanName: z.string().trim().min(1).max(120).optional(),
  amount: z.coerce
    .number()
    .int("Payment amount must be a whole number")
    .positive("Payment amount must be greater than zero")
    .max(50_000_000, "Payment amount exceeds maximum allowed limit")
    .optional(),
  currency: z.enum(["NGN", "USD", "GHS", "KES", "USDT"]).optional().default("NGN"),
  paymentMethod: z
    .enum(["card", "bank_transfer", "mobile_money", "usdt"])
    .optional()
    .default("card"),
  callbackUrl: z.string().trim().max(500).optional(),
  simulateEscrowed: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const guard = await requireAuth(req);
    if (!guard.ok) return guard.response;

    const rawBody = await req.json().catch(() => ({}));
    const parsed = initializePaymentSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ||
            "Invalid payment initialization payload",
          code: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const {
      bookingId,
      clientName,
      clientEmail,
      artisanId,
      artisanName,
      amount,
      currency,
      paymentMethod,
      callbackUrl,
      simulateEscrowed,
    } = parsed.data;

    const isAdmin = normalizeUserRole(guard.auth.user.role) === "admin";
    let resolvedClientName = clientName || guard.auth.user.name;
    let resolvedClientEmail =
      isAdmin && clientEmail ? clientEmail : guard.auth.user.email;
    let resolvedArtisanId = artisanId || null;
    let resolvedArtisanName = artisanName || "";
    let resolvedAmount = amount;

    // Derive authoritative amount & booking details server-side when bookingId is supplied
    if (bookingId) {
      const [booking] = await db
        .select()
        .from(bookings)
        .where(eq(bookings.id, bookingId))
        .limit(1);

      if (!booking) {
        return NextResponse.json(
          { error: "Referenced booking not found" },
          { status: 404 }
        );
      }

      const isBookingOwner =
        booking.clientId === guard.auth.user.id ||
        booking.clientEmail.toLowerCase() ===
          guard.auth.user.email.toLowerCase();

      if (!isAdmin && !isBookingOwner) {
        return NextResponse.json(
          {
            error:
              "Forbidden: You can only initialize payment for your own booking.",
            code: "FORBIDDEN",
          },
          { status: 403 }
        );
      }

      if (!Number.isInteger(booking.agreedAmount) || booking.agreedAmount <= 0) {
        return NextResponse.json(
          { error: "Booking has an invalid agreed amount." },
          { status: 400 }
        );
      }

      resolvedAmount = booking.agreedAmount;
      resolvedArtisanId = booking.artisanId;
      resolvedArtisanName = booking.artisanName;
      resolvedClientName = booking.clientName;
      resolvedClientEmail = booking.clientEmail;
    }

    if (
      !resolvedAmount ||
      !resolvedClientEmail ||
      !resolvedClientName ||
      !resolvedArtisanName
    ) {
      return NextResponse.json(
        {
          error:
            "amount, clientName, clientEmail, and artisanName (or a valid bookingId) are required",
        },
        { status: 400 }
      );
    }

    const reference = `BCHS-S4U-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
    const isAllowedCallback =
      typeof callbackUrl === "string" &&
      (callbackUrl.startsWith("skilled4u://") ||
        callbackUrl.startsWith("skilled4uapp://") ||
        callbackUrl.startsWith("skilled4u-customer://") ||
        callbackUrl.startsWith("exp://") ||
        callbackUrl.startsWith(appUrl));
    const resolvedCallbackUrl = isAllowedCallback
      ? callbackUrl
      : isAdmin
        ? `${appUrl}/admin/payments`
        : appUrl;

    const bachsResult = await initializeBachsPayment({
      amount: resolvedAmount,
      currency: currency as BachsCurrency,
      customerEmail: resolvedClientEmail,
      customerName: resolvedClientName,
      reference,
      callbackUrl: resolvedCallbackUrl,
      paymentMethods: [paymentMethod as BachsPaymentMethod],
      metadata: {
        bookingId: bookingId || null,
        artisanId: resolvedArtisanId,
        artisanName: resolvedArtisanName,
      },
    });

    // Only mark "escrowed"/"held" immediately if an Admin creates a manual escrow entry;
    // customer checkout initializations start as "initialized" / "pending" until confirmed by webhook.
    const initialStatus =
      isAdmin && simulateEscrowed ? "escrowed" : "initialized";
    const initialEscrowStatus =
      isAdmin && simulateEscrowed ? "held" : "pending";

    const [createdPayment] = await db
      .insert(payments)
      .values({
        id: `pay_${crypto.randomUUID()}`,
        reference,
        bachsTransactionId: bachsResult.data.transactionId,
        bookingId: bookingId || null,
        clientName: resolvedClientName,
        clientEmail: resolvedClientEmail,
        artisanId: resolvedArtisanId,
        artisanName: resolvedArtisanName,
        amount: resolvedAmount,
        platformFee: bachsResult.data.platformFee,
        artisanPayout: bachsResult.data.artisanPayout,
        currency,
        paymentMethod,
        status: initialStatus,
        escrowStatus: initialEscrowStatus,
        checkoutUrl: bachsResult.data.checkoutUrl,
        paidAt: initialStatus === "escrowed" ? new Date() : null,
      })
      .returning();

    if (bookingId && initialStatus === "escrowed") {
      await db
        .update(bookings)
        .set({
          paymentStatus: "escrowed",
          updatedAt: new Date(),
        })
        .where(eq(bookings.id, bookingId));
    }

    return NextResponse.json(
      {
        data: createdPayment,
        checkout: bachsResult.data,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("POST /api/v1/payments/initialize error:", error);
    return NextResponse.json(
      { error: "Failed to initialize Bachs.io payment" },
      { status: 500 }
    );
  }
}
