import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { withTransaction } from "@/db";
import { artisans, bookings, jobPostings, jobQuotes } from "@/db/schema";
import { protectMutationApi } from "@/lib/arcjet";
import { normalizeUserRole, requireAuth } from "@/lib/auth-guard";
import {
  DEFAULT_BUFFER_MINUTES,
  DEFAULT_DURATION_MINUTES,
  SCHEDULED_HOLD_TTL_MINUTES,
  parseBookingTimeWindow,
  serializeBookingForCaller,
} from "@/lib/booking-lifecycle";
import { prepareHandshakePinStorage } from "@/lib/booking-pin";
import {
  calculateCommissionSplit,
  getPlatformCommissionPercent,
} from "@/lib/booking-pricing";
import { isArtisanVerified } from "@/lib/kyc-lifecycle";
import { createNotification, sendExpoPushToUser } from "@/lib/notifications";

const acceptQuoteSchema = z.object({
  quoteId: z.string().trim().min(1, "quoteId is required"),
  scheduledDate: z.string().trim().max(40).optional(),
  scheduledTime: z.string().trim().max(40).optional(),
  timezoneOffsetMinutes: z.coerce.number().int().min(-720).max(840).optional(),
});

/**
 * POST /api/v1/job-postings/[id]/accept-quote
 * Atomically accepts a winning artisan quote on a customer's job posting:
 * 1. Locks the posting (`status === "open"`).
 * 2. Marks the winning quote `accepted` and all other quotes `rejected`.
 * 3. Closes the posting (`status = "assigned"`).
 * 4. Creates an authoritative `accepted` Booking using the quote's `totalAmount` + encrypted Handshake PIN + 15-min escrow payment window.
 * 5. Notifies the winning artisan!
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const guard = await requireAuth(req);
    if (!guard.ok) return guard.response;

    const { id: jobPostingId } = await context.params;
    const rawBody = await req.json().catch(() => ({}));
    const parsed = acceptQuoteSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "quoteId is required" },
        { status: 400 }
      );
    }

    const caller = guard.auth.user;
    const role = normalizeUserRole(caller.role);
    const commissionPercent = await getPlatformCommissionPercent();

    const txRes = await withTransaction(async (tx) => {
      const [posting] = await tx
        .select()
        .from(jobPostings)
        .where(eq(jobPostings.id, jobPostingId))
        .for("update")
        .limit(1);

      if (!posting) {
        throw Object.assign(new Error("Job posting not found."), {
          status: 404,
          code: "NOT_FOUND",
        });
      }

      if (role !== "admin" && posting.clientId !== caller.id) {
        throw Object.assign(
          new Error("Only the customer who posted this job can accept a quote."),
          { status: 403, code: "FORBIDDEN" }
        );
      }

      if (posting.status !== "open") {
        throw Object.assign(
          new Error(`This job posting is already "${posting.status}".`),
          { status: 409, code: "JOB_POSTING_CLOSED" }
        );
      }

      const [quote] = await tx
        .select()
        .from(jobQuotes)
        .where(
          and(
            eq(jobQuotes.id, parsed.data.quoteId),
            eq(jobQuotes.jobPostingId, posting.id)
          )
        )
        .for("update")
        .limit(1);

      if (!quote || quote.status !== "pending") {
        throw Object.assign(
          new Error("Selected quote not found or no longer pending."),
          { status: 409, code: "QUOTE_UNAVAILABLE" }
        );
      }

      const [artisan] = await tx
        .select()
        .from(artisans)
        .where(eq(artisans.id, quote.artisanId))
        .for("update")
        .limit(1);

      if (!artisan || !isArtisanVerified(artisan)) {
        throw Object.assign(
          new Error("The selected artisan is no longer verified for bookings."),
          { status: 409, code: "ARTISAN_NOT_VERIFIED" }
        );
      }

      const now = new Date();
      const fallbackStart = new Date(now.getTime() + 60 * 60_000);
      const winRes = parseBookingTimeWindow({
        bookingMode: "scheduled",
        scheduledDate: parsed.data.scheduledDate || posting.preferredDate || undefined,
        scheduledTime: parsed.data.scheduledTime || posting.preferredTime || undefined,
        scheduledStartAt:
          !parsed.data.scheduledDate && !posting.preferredDate
            ? fallbackStart.toISOString()
            : undefined,
        timezoneOffsetMinutes: parsed.data.timezoneOffsetMinutes,
        now,
      });

      const slot = winRes.ok
        ? winRes.window
        : {
            bookingMode: "scheduled" as const,
            scheduledDate: fallbackStart.toISOString().split("T")[0],
            scheduledTime: "10:00 AM",
            scheduledStartAt: fallbackStart,
            scheduledEndAt: new Date(
              fallbackStart.getTime() +
                (DEFAULT_DURATION_MINUTES + DEFAULT_BUFFER_MINUTES) * 60_000
            ),
            durationMinutes: DEFAULT_DURATION_MINUTES,
            bufferMinutes: DEFAULT_BUFFER_MINUTES,
            holdExpiresAt: new Date(
              now.getTime() + SCHEDULED_HOLD_TTL_MINUTES * 60_000
            ),
            offerExpiresAt: null,
          };

      const split = calculateCommissionSplit(quote.totalAmount, commissionPercent);
      const bookingId = `bk_${crypto.randomUUID()}`;
      const bookingCode = `S4U-${new Date().getFullYear()}-${crypto
        .randomBytes(3)
        .toString("hex")
        .toUpperCase()}`;
      const pinBundle = prepareHandshakePinStorage(bookingId);

      const [createdBooking] = await tx
        .insert(bookings)
        .values({
          id: bookingId,
          bookingCode,
          clientId: posting.clientId,
          clientName: posting.clientName,
          clientEmail: posting.clientEmail,
          clientPhone: posting.clientPhone || caller.phone || "+234 800 000 0000",
          artisanId: artisan.id,
          artisanName: artisan.name,
          categoryId: posting.categoryId || artisan.categoryId || null,
          serviceTitle: posting.title,
          description: `${posting.description}${quote.note ? `\n\nAccepted Quote Note: ${quote.note}` : ""}`,
          status: "accepted",
          acceptedAt: now,
          bookingMode: "scheduled",
          scheduledDate: slot.scheduledDate,
          scheduledTime: slot.scheduledTime,
          scheduledStartAt: slot.scheduledStartAt,
          scheduledEndAt: slot.scheduledEndAt,
          durationMinutes: slot.durationMinutes,
          bufferMinutes: slot.bufferMinutes,
          holdExpiresAt: new Date(
            now.getTime() + SCHEDULED_HOLD_TTL_MINUTES * 60_000
          ),
          offerExpiresAt: null,
          version: 1,
          address: posting.address,
          agreedAmount: quote.totalAmount,
          pricingBreakdown: {
            baseLabor: quote.laborFee,
            diagnosticFee: 0,
            expressFee: 0,
            materialsAllowance: quote.materialsFee,
            promoCode: null,
            promoDiscount: 0,
            subtotal: quote.totalAmount,
            totalAmount: quote.totalAmount,
            commissionPercent: split.commissionPercent,
            platformFee: split.platformFee,
            artisanPayout: split.artisanPayout,
          },
          paymentStatus: "unpaid",
          handshakePinHash: pinBundle.handshakePinHash,
          handshakePinEncrypted: pinBundle.handshakePinEncrypted,
        })
        .returning();

      const [acceptedQuote] = await tx
        .update(jobQuotes)
        .set({ status: "accepted", updatedAt: now })
        .where(eq(jobQuotes.id, quote.id))
        .returning();

      await tx
        .update(jobQuotes)
        .set({ status: "rejected", updatedAt: now })
        .where(
          and(
            eq(jobQuotes.jobPostingId, posting.id),
            ne(jobQuotes.id, quote.id),
            eq(jobQuotes.status, "pending")
          )
        );

      const [updatedPosting] = await tx
        .update(jobPostings)
        .set({
          status: "assigned",
          acceptedQuoteId: quote.id,
          bookingId: createdBooking.id,
          updatedAt: now,
        })
        .where(eq(jobPostings.id, posting.id))
        .returning();

      return {
        booking: createdBooking,
        quote: acceptedQuote,
        jobPosting: updatedPosting,
        artisanUserId: artisan.userId,
      };
    });

    if (txRes.artisanUserId) {
      const title = "Your Quote Was Accepted!";
      const body = `${txRes.booking.clientName} accepted your ₦${txRes.booking.agreedAmount.toLocaleString()} quote for "${txRes.booking.serviceTitle}". Booking ${txRes.booking.bookingCode} is confirmed!`;
      await Promise.allSettled([
        createNotification({
          recipientUserId: txRes.artisanUserId,
          recipientRole: "artisan",
          type: "job_quote_accepted",
          title,
          body,
          data: {
            bookingId: txRes.booking.id,
            jobPostingId: txRes.jobPosting.id,
            route: `/job/${txRes.booking.id}`,
          },
        }),
        sendExpoPushToUser({
          userId: txRes.artisanUserId,
          title,
          body,
          data: {
            bookingId: txRes.booking.id,
            jobPostingId: txRes.jobPosting.id,
            route: `/job/${txRes.booking.id}`,
          },
        }),
      ]);
    }

    return NextResponse.json(
      {
        data: {
          booking: serializeBookingForCaller(txRes.booking, {
            viewerRole: role,
            viewerUserId: caller.id,
          }),
          quote: txRes.quote,
          jobPosting: txRes.jobPosting,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    const status = (error as { status?: number })?.status;
    const code = (error as { code?: string })?.code;
    if (status && code) {
      return NextResponse.json(
        { error: (error as Error).message, code },
        { status }
      );
    }
    console.error("POST /api/v1/job-postings/[id]/accept-quote error:", error);
    return NextResponse.json(
      { error: "Failed to accept quote" },
      { status: 500 }
    );
  }
}
