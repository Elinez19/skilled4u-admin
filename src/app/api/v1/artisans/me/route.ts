import { NextRequest, NextResponse, connection } from "next/server";
import { eq, or } from "drizzle-orm";
import { z } from "zod";
import { requireAuth } from "@/lib/auth-guard";
import { decryptNin, maskNin } from "@/lib/kyc-crypto";
import { protectMutationApi } from "@/lib/arcjet";
import { db } from "@/db";
import { artisans, user as userTable } from "@/db/schema";

const patchArtisanMeSchema = z.object({
  isOnline: z.boolean().optional(),
  trade: z.string().trim().min(2).max(80).optional(),
  categoryId: z.string().trim().max(80).optional().nullable(),
  hourlyRateNumeric: z.coerce.number().int().min(500).max(5_000_000).optional(),
  about: z.string().trim().min(5).max(2000).optional(),
  skills: z.array(z.string().trim().min(1).max(60)).max(25).optional(),
  portfolioImages: z.array(z.string().trim().min(1).max(500)).max(12).optional(),
  profileImage: z.string().trim().min(1).max(500).optional(),
  city: z.string().trim().min(2).max(80).optional(),
  address: z.string().trim().min(2).max(240).optional(),
  latitude: z.coerce.number().min(-90).max(90).optional(),
  longitude: z.coerce.number().min(-180).max(180).optional(),
  bankName: z.string().trim().min(2).max(100).optional(),
  bankAccountNumber: z
    .string()
    .trim()
    .regex(/^\d{10}$/, "Bank account number (NUBAN) must be 10 digits")
    .optional(),
  bankAccountName: z.string().trim().min(2).max(120).optional(),
});

function sanitizeSelfArtisan(row: typeof artisans.$inferSelect) {
  const masked = maskNin(row.ninNumber || decryptNin(row.ninEncrypted));
  return {
    ...row,
    ninNumber: masked,
    ninMasked: masked,
    ninEncrypted: null,
    ninHash: null,
  };
}

/**
 * GET /api/v1/artisans/me
 * Returns the authenticated Artisan's own profile (with masked NIN and bank payout details).
 */
export async function GET(req: NextRequest) {
  try {
    await connection();
  } catch {
    // Direct invocation outside Next.js request store
  }

  try {
    const guard = await requireAuth(req, ["artisan", "admin"]);
    if (!guard.ok) return guard.response;

    const { user } = guard.auth;
    const [found] = await db
      .select()
      .from(artisans)
      .where(or(eq(artisans.userId, user.id), eq(artisans.email, user.email)))
      .limit(1);

    if (!found) {
      return NextResponse.json(
        { error: "Artisan profile not found. Complete artisan onboarding first.", code: "NOT_FOUND" },
        { status: 404 }
      );
    }

    return NextResponse.json({ data: sanitizeSelfArtisan(found) });
  } catch (error) {
    console.error("GET /api/v1/artisans/me error:", error);
    return NextResponse.json(
      { error: "Failed to load artisan profile" },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/v1/artisans/me
 * Allows an authenticated Artisan to toggle availability (`isOnline`), update live coordinates,
 * hourly rate, bio, skills, service area, and bank payout details without Admin privileges.
 * KYC status and NIN remain immutable here (use POST /api/v1/auth/onboarding/artisan for KYC).
 */
export async function PATCH(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const guard = await requireAuth(req, ["artisan", "admin"]);
    if (!guard.ok) return guard.response;

    const rawBody = await req.json().catch(() => ({}));
    const parsed = patchArtisanMeSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "Invalid artisan profile update",
          code: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const { user } = guard.auth;
    const [existing] = await db
      .select()
      .from(artisans)
      .where(or(eq(artisans.userId, user.id), eq(artisans.email, user.email)))
      .limit(1);

    if (!existing) {
      return NextResponse.json(
        { error: "Artisan profile not found. Complete artisan onboarding first.", code: "NOT_FOUND" },
        { status: 404 }
      );
    }

    const data = parsed.data;
    const updateValues: Partial<typeof artisans.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (typeof data.isOnline === "boolean") {
      if (data.isOnline && existing.kycStatus === "rejected") {
        return NextResponse.json(
          {
            error: "Cannot go online while KYC is rejected. Please re-submit your verification documents.",
            code: "KYC_REJECTED",
          },
          { status: 403 }
        );
      }
      updateValues.isOnline = data.isOnline;
    }

    if (data.trade !== undefined) {
      updateValues.trade = data.trade;
      updateValues.serviceKey = data.trade.toLowerCase().split(" ")[0] || "general";
    }
    if (data.categoryId !== undefined) updateValues.categoryId = data.categoryId;
    if (data.hourlyRateNumeric !== undefined) {
      updateValues.hourlyRateNumeric = data.hourlyRateNumeric;
      updateValues.hourlyRate = `₦${data.hourlyRateNumeric.toLocaleString()}`;
    }
    if (data.about !== undefined) updateValues.about = data.about;
    if (data.skills !== undefined) updateValues.skills = data.skills;
    if (data.portfolioImages !== undefined) updateValues.portfolioImages = data.portfolioImages;
    if (data.profileImage !== undefined) updateValues.profileImage = data.profileImage;
    if (data.city !== undefined) updateValues.city = data.city;
    if (data.address !== undefined) updateValues.address = data.address;
    if (data.latitude !== undefined) updateValues.latitude = data.latitude;
    if (data.longitude !== undefined) updateValues.longitude = data.longitude;
    if (data.bankName !== undefined) updateValues.bankName = data.bankName;
    if (data.bankAccountNumber !== undefined) updateValues.bankAccountNumber = data.bankAccountNumber;
    if (data.bankAccountName !== undefined) updateValues.bankAccountName = data.bankAccountName;

    const [updated] = await db
      .update(artisans)
      .set(updateValues)
      .where(eq(artisans.id, existing.id))
      .returning();

    if (data.city !== undefined || data.address !== undefined) {
      await db
        .update(userTable)
        .set({
          ...(data.city !== undefined ? { city: data.city } : {}),
          ...(data.address !== undefined ? { address: data.address } : {}),
          updatedAt: new Date(),
        })
        .where(eq(userTable.id, user.id));
    }

    return NextResponse.json({ data: sanitizeSelfArtisan(updated) });
  } catch (error) {
    console.error("PATCH /api/v1/artisans/me error:", error);
    return NextResponse.json(
      { error: "Failed to update artisan profile" },
      { status: 500 }
    );
  }
}
