import crypto from "node:crypto";
import { NextRequest, NextResponse, connection } from "next/server";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { artisans, jobPostings, jobQuotes } from "@/db/schema";
import { protectMutationApi } from "@/lib/arcjet";
import { normalizeUserRole, requireAuth } from "@/lib/auth-guard";
import { haversineKm } from "@/lib/booking-lifecycle";
import { externalizeIfDataUri } from "@/lib/kyc-storage";
import { isArtisanVerified } from "@/lib/kyc-lifecycle";
import { createNotification, sendExpoPushToUser } from "@/lib/notifications";

const createJobPostingSchema = z.object({
  categoryId: z.string().trim().max(80).optional().nullable(),
  trade: z.string().trim().min(2).max(80),
  title: z.string().trim().min(4).max(160),
  description: z.string().trim().min(10).max(2000),
  requirements: z.array(z.string().trim().min(1).max(120)).max(10).optional().default([]),
  photos: z.array(z.string().trim().min(1).max(2_000_000)).max(4).optional().default([]),
  address: z.string().trim().min(3).max(240),
  city: z.string().trim().min(2).max(80).optional().default("Abuja"),
  latitude: z.coerce.number().min(-90).max(90).optional().default(9.0765),
  longitude: z.coerce.number().min(-180).max(180).optional().default(7.4765),
  preferredDate: z.string().trim().max(40).optional().nullable(),
  preferredTime: z.string().trim().max(40).optional().nullable(),
  urgency: z.enum(["urgent", "standard", "flexible"]).optional().default("standard"),
  budgetMin: z.coerce.number().int().min(5000).max(50_000_000).default(10000),
  budgetMax: z.coerce.number().int().min(5000).max(50_000_000).default(25000),
});

/**
 * GET /api/v1/job-postings
 * - Customers (`?mine=true` or role=client): returns their own job postings with received quote counts & quotes.
 * - Verified Artisans: returns live `open` job postings sorted by proximity + recency, annotated with distance & whether the artisan already submitted a quote.
 * - Admins: returns all job postings.
 */
export async function GET(req: NextRequest) {
  try {
    await connection();
  } catch {
    // Ignore outside Next.js request context
  }

  try {
    const guard = await requireAuth(req);
    if (!guard.ok) return guard.response;

    const caller = guard.auth.user;
    const role = normalizeUserRole(caller.role);
    const { searchParams } = new URL(req.url);
    const mineOnly = searchParams.get("mine") === "true";
    const tradeFilter = (searchParams.get("trade") || "").trim().toLowerCase();
    const statusFilter = (searchParams.get("status") || "").trim().toLowerCase();
    const latParam = Number(searchParams.get("lat"));
    const lonParam = Number(searchParams.get("lon"));

    let artisanProfile: typeof artisans.$inferSelect | null = null;
    if (role === "artisan") {
      const [found] = await db
        .select()
        .from(artisans)
        .where(
          or(
            eq(artisans.userId, caller.id),
            sql`lower(${artisans.email}) = ${caller.email.toLowerCase()}`
          )
        )
        .limit(1);
      artisanProfile = found ?? null;

      if (!artisanProfile || !isArtisanVerified(artisanProfile, caller)) {
        return NextResponse.json(
          {
            error:
              "Your artisan account must be verified by an admin before browsing live job postings.",
            code: "KYC_NOT_VERIFIED",
          },
          { status: 403 }
        );
      }
    }

    const now = new Date();
    // Opportunistically expire overdue open postings
    await db
      .update(jobPostings)
      .set({ status: "expired", updatedAt: now })
      .where(
        and(
          eq(jobPostings.status, "open"),
          sql`${jobPostings.expiresAt} <= ${now}`
        )
      )
      .catch(() => {});

    let rows;
    if (role === "admin" && !mineOnly) {
      rows = await db
        .select()
        .from(jobPostings)
        .orderBy(desc(jobPostings.createdAt))
        .limit(100);
    } else if (role === "client" || mineOnly) {
      rows = await db
        .select()
        .from(jobPostings)
        .where(eq(jobPostings.clientId, caller.id))
        .orderBy(desc(jobPostings.createdAt))
        .limit(50);
    } else {
      // Verified artisan browsing open job board
      rows = await db
        .select()
        .from(jobPostings)
        .where(eq(jobPostings.status, statusFilter || "open"))
        .orderBy(desc(jobPostings.createdAt))
        .limit(60);
    }

    const filtered = rows.filter((row) => {
      if (tradeFilter && tradeFilter !== "all") {
        return (
          row.trade.toLowerCase().includes(tradeFilter) ||
          row.title.toLowerCase().includes(tradeFilter)
        );
      }
      return true;
    });

    if (filtered.length === 0) {
      return NextResponse.json({ data: [] });
    }

    const postingIds = filtered.map((r) => r.id);
    const quoteRows = await db
      .select()
      .from(jobQuotes)
      .where(inArray(jobQuotes.jobPostingId, postingIds))
      .orderBy(desc(jobQuotes.createdAt));

    const quotesByPosting = new Map<string, (typeof jobQuotes.$inferSelect)[]>();
    for (const q of quoteRows) {
      const list = quotesByPosting.get(q.jobPostingId) || [];
      list.push(q);
      quotesByPosting.set(q.jobPostingId, list);
    }

    const refLat = Number.isFinite(latParam)
      ? latParam
      : artisanProfile?.latitude ?? 9.0765;
    const refLon = Number.isFinite(lonParam)
      ? lonParam
      : artisanProfile?.longitude ?? 7.4765;

    const enriched = filtered.map((row) => {
      const allQuotes = quotesByPosting.get(row.id) || [];
      const activeQuotes = allQuotes.filter((q) => q.status !== "withdrawn");
      const myQuote = artisanProfile
        ? allQuotes.find((q) => q.artisanId === artisanProfile!.id) ?? null
        : null;
      const distKm = haversineKm(refLat, refLon, row.latitude, row.longitude);
      const isOwner = role === "admin" || row.clientId === caller.id;

      return {
        ...row,
        distanceKm: distKm,
        distance: `${distKm.toFixed(1)} km`,
        quotesCount: activeQuotes.length,
        hasSubmittedQuote: Boolean(myQuote),
        myQuote,
        // Customers & admins see all received quotes; artisans only see their own quote
        quotes: isOwner ? activeQuotes : myQuote ? [myQuote] : [],
      };
    });

    return NextResponse.json({ data: enriched });
  } catch (error) {
    console.error("GET /api/v1/job-postings error:", error);
    return NextResponse.json(
      { error: "Failed to load job postings" },
      { status: 500 }
    );
  }
}

/**
 * POST /api/v1/job-postings
 * Customer publishes a real open job posting so nearby verified artisans can review and submit quotes.
 */
export async function POST(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const guard = await requireAuth(req);
    if (!guard.ok) return guard.response;

    const caller = guard.auth.user;
    const role = normalizeUserRole(caller.role);

    if (role === "artisan") {
      return NextResponse.json(
        {
          error:
            "Artisan accounts cannot post customer jobs. Switch to a customer account.",
          code: "FORBIDDEN_ROLE",
        },
        { status: 403 }
      );
    }

    if (role !== "admin" && !caller.emailVerified) {
      return NextResponse.json(
        {
          error: "Please verify your email address before posting a job.",
          code: "EMAIL_NOT_VERIFIED",
        },
        { status: 403 }
      );
    }

    const rawBody = await req.json().catch(() => ({}));
    const parsed = createJobPostingSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "Invalid job posting data",
          code: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const budgetMin = Math.min(data.budgetMin, data.budgetMax);
    const budgetMax = Math.max(data.budgetMin, data.budgetMax);

    // Externalize any inline base64 photos safely
    const storedPhotos: string[] = [];
    for (const photo of data.photos) {
      const ext = await externalizeIfDataUri({
        value: photo,
        ownerUserId: caller.id,
        documentType: "review_photo",
      });
      if (ext.ok && ext.url) {
        storedPhotos.push(ext.url);
      }
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const id = `jp_${crypto.randomUUID().slice(0, 12)}`;

    const [created] = await db
      .insert(jobPostings)
      .values({
        id,
        clientId: caller.id,
        clientName: caller.name,
        clientEmail: caller.email.toLowerCase(),
        clientPhone: caller.phone || "",
        categoryId: data.categoryId || null,
        trade: data.trade,
        title: data.title,
        description: data.description,
        requirements: data.requirements,
        photos: storedPhotos,
        address: data.address,
        city: data.city,
        latitude: data.latitude,
        longitude: data.longitude,
        preferredDate: data.preferredDate || null,
        preferredTime: data.preferredTime || null,
        urgency: data.urgency,
        budgetMin,
        budgetMax,
        status: "open",
        expiresAt,
      })
      .returning();

    // Notify up to 10 verified nearby artisans matching this trade
    const tradeWord = data.trade.toLowerCase().split(/[\s/]+/)[0] || "";
    const candidates = await db
      .select({
        id: artisans.id,
        userId: artisans.userId,
        trade: artisans.trade,
        serviceKey: artisans.serviceKey,
        categoryId: artisans.categoryId,
        latitude: artisans.latitude,
        longitude: artisans.longitude,
      })
      .from(artisans)
      .where(eq(artisans.kycStatus, "verified"));

    const matchedArtisans = candidates
      .filter((a) => {
        if (!a.userId || a.userId === caller.id) return false;
        if (data.categoryId && a.categoryId === data.categoryId) return true;
        return (
          a.trade.toLowerCase().includes(tradeWord) ||
          a.serviceKey.toLowerCase().includes(tradeWord)
        );
      })
      .sort(
        (a, b) =>
          haversineKm(data.latitude, data.longitude, a.latitude, a.longitude) -
          haversineKm(data.latitude, data.longitude, b.latitude, b.longitude)
      )
      .slice(0, 10);

    if (matchedArtisans.length > 0) {
      const notifTitle = `New ${data.trade} Job Posted`;
      const notifBody = `"${data.title}" • Budget ₦${budgetMin.toLocaleString()}–₦${budgetMax.toLocaleString()} near ${data.city}. Submit your quote!`;
      await Promise.allSettled(
        matchedArtisans.flatMap((a) => [
          createNotification({
            recipientUserId: a.userId!,
            recipientRole: "artisan",
            type: "new_job_posting",
            title: notifTitle,
            body: notifBody,
            data: { jobPostingId: created.id, route: `/job/${created.id}` },
          }),
          sendExpoPushToUser({
            userId: a.userId!,
            title: notifTitle,
            body: notifBody,
            data: { jobPostingId: created.id, route: `/job/${created.id}` },
          }),
        ])
      );
    }

    return NextResponse.json(
      {
        data: {
          ...created,
          distanceKm: 0,
          distance: "0.0 km",
          quotesCount: 0,
          hasSubmittedQuote: false,
          myQuote: null,
          quotes: [],
        },
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("POST /api/v1/job-postings error:", error);
    return NextResponse.json(
      { error: "Failed to create job posting" },
      { status: 500 }
    );
  }
}
