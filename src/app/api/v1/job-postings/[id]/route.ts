import { NextRequest, NextResponse, connection } from "next/server";
import { desc, eq, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { artisans, jobPostings, jobQuotes } from "@/db/schema";
import { protectMutationApi } from "@/lib/arcjet";
import { normalizeUserRole, requireAuth } from "@/lib/auth-guard";
import { haversineKm } from "@/lib/booking-lifecycle";

const patchPostingSchema = z.object({
  status: z.enum(["open", "cancelled"]).optional(),
  title: z.string().trim().min(4).max(160).optional(),
  description: z.string().trim().min(10).max(2000).optional(),
});

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await connection();
  } catch {
    // Ignore outside Next.js request context
  }

  try {
    const guard = await requireAuth(req);
    if (!guard.ok) return guard.response;

    const { id } = await context.params;
    const [posting] = await db
      .select()
      .from(jobPostings)
      .where(eq(jobPostings.id, id))
      .limit(1);

    if (!posting) {
      return NextResponse.json(
        { error: "Job posting not found", code: "NOT_FOUND" },
        { status: 404 }
      );
    }

    const caller = guard.auth.user;
    const role = normalizeUserRole(caller.role);
    const isOwner = role === "admin" || posting.clientId === caller.id;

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
    }

    const allQuotes = await db
      .select()
      .from(jobQuotes)
      .where(eq(jobQuotes.jobPostingId, posting.id))
      .orderBy(desc(jobQuotes.createdAt));

    const activeQuotes = allQuotes.filter((q) => q.status !== "withdrawn");
    const myQuote = artisanProfile
      ? allQuotes.find((q) => q.artisanId === artisanProfile!.id) ?? null
      : null;

    const distKm = artisanProfile
      ? haversineKm(
          artisanProfile.latitude,
          artisanProfile.longitude,
          posting.latitude,
          posting.longitude
        )
      : 0;

    return NextResponse.json({
      data: {
        ...posting,
        distanceKm: distKm,
        distance: `${distKm.toFixed(1)} km`,
        quotesCount: activeQuotes.length,
        hasSubmittedQuote: Boolean(myQuote),
        myQuote,
        quotes: isOwner ? activeQuotes : myQuote ? [myQuote] : [],
      },
    });
  } catch (error) {
    console.error("GET /api/v1/job-postings/[id] error:", error);
    return NextResponse.json(
      { error: "Failed to load job posting" },
      { status: 500 }
    );
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const guard = await requireAuth(req);
    if (!guard.ok) return guard.response;

    const { id } = await context.params;
    const rawBody = await req.json().catch(() => ({}));
    const parsed = patchPostingSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid update" },
        { status: 400 }
      );
    }

    const [posting] = await db
      .select()
      .from(jobPostings)
      .where(eq(jobPostings.id, id))
      .limit(1);

    if (!posting) {
      return NextResponse.json(
        { error: "Job posting not found" },
        { status: 404 }
      );
    }

    const caller = guard.auth.user;
    const role = normalizeUserRole(caller.role);
    if (role !== "admin" && posting.clientId !== caller.id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (posting.status === "assigned") {
      return NextResponse.json(
        { error: "Cannot edit or cancel an already-assigned job posting." },
        { status: 409 }
      );
    }

    const [updated] = await db
      .update(jobPostings)
      .set({
        ...(parsed.data.status ? { status: parsed.data.status } : {}),
        ...(parsed.data.title ? { title: parsed.data.title } : {}),
        ...(parsed.data.description
          ? { description: parsed.data.description }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(jobPostings.id, id))
      .returning();

    return NextResponse.json({ data: updated });
  } catch (error) {
    console.error("PATCH /api/v1/job-postings/[id] error:", error);
    return NextResponse.json(
      { error: "Failed to update job posting" },
      { status: 500 }
    );
  }
}
