import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { and, eq, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { artisans, jobPostings, jobQuotes } from "@/db/schema";
import { protectMutationApi } from "@/lib/arcjet";
import { requireAuth } from "@/lib/auth-guard";
import { isArtisanVerified } from "@/lib/kyc-lifecycle";
import { createNotification, sendExpoPushToUser } from "@/lib/notifications";

const submitQuoteSchema = z.object({
  laborFee: z.coerce.number().int().min(3000).max(50_000_000),
  materialsFee: z.coerce.number().int().min(0).max(50_000_000).default(0),
  estimatedDuration: z.string().trim().min(2).max(60).default("1-2 Hours"),
  warrantyDays: z.coerce.number().int().min(0).max(365).default(14),
  note: z.string().trim().max(1000).default(""),
});

/**
 * POST /api/v1/job-postings/[id]/quotes
 * Verified artisan submits (or updates while pending) an itemized quote on an open job posting.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const guard = await requireAuth(req, ["artisan", "admin"]);
    if (!guard.ok) return guard.response;

    const { id: jobPostingId } = await context.params;
    const rawBody = await req.json().catch(() => ({}));
    const parsed = submitQuoteSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid quote details" },
        { status: 400 }
      );
    }

    const caller = guard.auth.user;
    const [artisan] = await db
      .select()
      .from(artisans)
      .where(
        or(
          eq(artisans.userId, caller.id),
          sql`lower(${artisans.email}) = ${caller.email.toLowerCase()}`
        )
      )
      .limit(1);

    if (!artisan || !isArtisanVerified(artisan, caller)) {
      return NextResponse.json(
        {
          error:
            "Only NIN-verified artisans can submit quotes on customer job postings.",
          code: "KYC_NOT_VERIFIED",
        },
        { status: 403 }
      );
    }

    const [posting] = await db
      .select()
      .from(jobPostings)
      .where(eq(jobPostings.id, jobPostingId))
      .limit(1);

    if (!posting) {
      return NextResponse.json(
        { error: "Job posting not found", code: "NOT_FOUND" },
        { status: 404 }
      );
    }

    if (posting.status !== "open" || posting.expiresAt.getTime() <= Date.now()) {
      return NextResponse.json(
        {
          error: "This job posting is no longer open for quotes.",
          code: "JOB_POSTING_CLOSED",
        },
        { status: 409 }
      );
    }

    if (posting.clientId === caller.id) {
      return NextResponse.json(
        { error: "You cannot submit a quote on your own job posting." },
        { status: 403 }
      );
    }

    const totalAmount = parsed.data.laborFee + parsed.data.materialsFee;
    if (totalAmount < 5000) {
      return NextResponse.json(
        { error: "Minimum total quote amount is ₦5,000." },
        { status: 400 }
      );
    }

    const now = new Date();
    const [existing] = await db
      .select()
      .from(jobQuotes)
      .where(
        and(
          eq(jobQuotes.jobPostingId, posting.id),
          eq(jobQuotes.artisanId, artisan.id)
        )
      )
      .limit(1);

    let savedQuote;
    if (existing) {
      if (existing.status !== "pending") {
        return NextResponse.json(
          {
            error: `Cannot update a quote that is already "${existing.status}".`,
            code: "QUOTE_ALREADY_DECIDED",
          },
          { status: 409 }
        );
      }
      const [updated] = await db
        .update(jobQuotes)
        .set({
          laborFee: parsed.data.laborFee,
          materialsFee: parsed.data.materialsFee,
          totalAmount,
          estimatedDuration: parsed.data.estimatedDuration,
          warrantyDays: parsed.data.warrantyDays,
          note: parsed.data.note,
          updatedAt: now,
        })
        .where(eq(jobQuotes.id, existing.id))
        .returning();
      savedQuote = updated;
    } else {
      const [inserted] = await db
        .insert(jobQuotes)
        .values({
          id: `jq_${crypto.randomUUID().slice(0, 12)}`,
          jobPostingId: posting.id,
          artisanId: artisan.id,
          artisanName: artisan.name,
          artisanTrade: artisan.trade,
          artisanAvatar: artisan.profileImage,
          artisanRating: artisan.rating,
          laborFee: parsed.data.laborFee,
          materialsFee: parsed.data.materialsFee,
          totalAmount,
          estimatedDuration: parsed.data.estimatedDuration,
          warrantyDays: parsed.data.warrantyDays,
          note: parsed.data.note,
          status: "pending",
        })
        .returning();
      savedQuote = inserted;
    }

    // Notify customer of incoming/updated quote
    const title = existing
      ? `Updated Quote from ${artisan.name}`
      : `New Quote Received: ₦${totalAmount.toLocaleString()}`;
    const body = `${artisan.name} (${artisan.trade} · ★ ${artisan.rating.toFixed(1)}) quoted ₦${totalAmount.toLocaleString()} for "${posting.title}".`;
    await Promise.allSettled([
      createNotification({
        recipientUserId: posting.clientId,
        recipientRole: "client",
        type: "job_quote_received",
        title,
        body,
        data: {
          jobPostingId: posting.id,
          quoteId: savedQuote.id,
          route: `/job/${posting.id}`,
        },
      }),
      sendExpoPushToUser({
        userId: posting.clientId,
        title,
        body,
        data: {
          jobPostingId: posting.id,
          quoteId: savedQuote.id,
          route: `/job/${posting.id}`,
        },
      }),
    ]);

    return NextResponse.json(
      { data: savedQuote },
      { status: existing ? 200 : 201 }
    );
  } catch (error) {
    console.error("POST /api/v1/job-postings/[id]/quotes error:", error);
    return NextResponse.json(
      { error: "Failed to submit quote" },
      { status: 500 }
    );
  }
}
