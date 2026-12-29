import { NextRequest, NextResponse } from "next/server";
import { eq, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { artisans } from "@/db/schema";
import { requireAuth } from "@/lib/auth-guard";
import { isArtisanVerified } from "@/lib/kyc-lifecycle";

const locationHeartbeatSchema = z.object({
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
});

/**
 * PATCH /api/v1/artisans/me/location
 * Lightweight GPS heartbeat endpoint for verified online / en-route artisans.
 */
export async function PATCH(req: NextRequest) {
  try {
    const guard = await requireAuth(req, ["artisan", "admin"]);
    if (!guard.ok) return guard.response;

    const rawBody = await req.json().catch(() => ({}));
    const parsed = locationHeartbeatSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Valid latitude and longitude are required", code: "VALIDATION_ERROR" },
        { status: 400 }
      );
    }

    const caller = guard.auth.user;
    const [existing] = await db
      .select()
      .from(artisans)
      .where(
        or(
          eq(artisans.userId, caller.id),
          sql`lower(${artisans.email}) = ${caller.email.toLowerCase()}`
        )
      )
      .limit(1);

    if (!existing || !isArtisanVerified(existing, caller)) {
      return NextResponse.json(
        { error: "Verified artisan profile required", code: "FORBIDDEN" },
        { status: 403 }
      );
    }

    const now = new Date();
    await db
      .update(artisans)
      .set({
        latitude: parsed.data.latitude,
        longitude: parsed.data.longitude,
        updatedAt: now,
      })
      .where(eq(artisans.id, existing.id));

    return NextResponse.json({
      data: {
        artisanId: existing.id,
        latitude: parsed.data.latitude,
        longitude: parsed.data.longitude,
        updatedAt: now.toISOString(),
      },
    });
  } catch (error) {
    console.error("PATCH /api/v1/artisans/me/location error:", error);
    return NextResponse.json(
      { error: "Failed to update artisan location" },
      { status: 500 }
    );
  }
}
