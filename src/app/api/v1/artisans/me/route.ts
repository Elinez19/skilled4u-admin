import { NextRequest, NextResponse, connection } from "next/server";
import { eq, or } from "drizzle-orm";
import { z } from "zod";
import { buildOnboardingChecklist, requireAuth } from "@/lib/auth-guard";
import { decryptNin, maskNin } from "@/lib/kyc-crypto";
import {
  isArtisanVerified,
  normalizePhoneE164,
  resolveCanonicalKycStatus,
} from "@/lib/kyc-lifecycle";
import { externalizeIfDataUri } from "@/lib/kyc-storage";
import {
  notifyAdminsOfKycSubmission,
  notifyArtisanOfKycDecision,
  recordKycReviewHistory,
} from "@/lib/notifications";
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
  portfolioImages: z.array(z.string().trim().min(1).max(2_000_000)).max(12).optional(),
  profileImage: z.string().trim().min(1).max(2_000_000).optional(),
  yearsOfExperience: z.string().trim().max(60).optional(),
  serviceRadiusKm: z.coerce.number().int().min(1).max(100).optional(),
  phone: z.string().trim().max(24).optional(),
  city: z.string().trim().min(2).max(80).optional(),
  address: z.string().trim().min(2).max(240).optional(),
  latitude: z.coerce.number().min(-90).max(90).optional(),
  longitude: z.coerce.number().min(-180).max(180).optional(),
  bankName: z.string().trim().min(2).max(100).optional(),
  bankCode: z.string().trim().min(2).max(20).optional(),
  bankAccountNumber: z
    .string()
    .trim()
    .regex(/^\d{10}$/, "Bank account number (NUBAN) must be 10 digits")
    .optional(),
  bankAccountName: z.string().trim().min(2).max(120).optional(),
});

function sanitizeSelfArtisan(
  row: typeof artisans.$inferSelect,
  user?: typeof userTable.$inferSelect
) {
  const masked = maskNin(row.ninNumber || decryptNin(row.ninEncrypted));
  return {
    ...row,
    kycStatus: resolveCanonicalKycStatus(row, user),
    ninNumber: masked,
    ninMasked: masked,
    ninEncrypted: null,
    ninHash: null,
  };
}

/**
 * GET /api/v1/artisans/me
 * Returns the authenticated Artisan's own profile (with masked NIN, canonical KYC status, and bank payout details).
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
        {
          error:
            "Artisan profile not found. Complete artisan onboarding first.",
          code: "NOT_FOUND",
        },
        { status: 404 }
      );
    }

    return NextResponse.json({
      data: sanitizeSelfArtisan(found, user),
      onboardingChecklist: buildOnboardingChecklist(user, found),
    });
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
 * Defense-in-depth Artisan self-update endpoint:
 * - Strictly blocks going online (`isOnline: true`) unless `kycStatus === "verified"`.
 * - Safe profile fields (bio, skills, hourly rate, service area, portfolio) update immediately.
 * - Anti-fraud protection: if a VERIFIED artisan changes their payout bank account (NUBAN/Bank),
 *   their account transitions to `reverification_required` (pauses online status & alerts Admin)
 *   so stolen accounts cannot silently redirect escrow payouts.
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
          error:
            parsed.error.issues[0]?.message || "Invalid artisan profile update",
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
        {
          error:
            "Artisan profile not found. Complete artisan onboarding first.",
          code: "NOT_FOUND",
        },
        { status: 404 }
      );
    }

    const canonicalStatus = resolveCanonicalKycStatus(existing, user);
    const data = parsed.data;

    // STRICT UBER-STYLE ONLINE GATE: only fully verified artisans can go online!
    if (data.isOnline === true && !isArtisanVerified(existing, user)) {
      const reasonMap: Record<string, { code: string; error: string }> = {
        not_submitted: {
          code: "KYC_NOT_SUBMITTED",
          error:
            "Complete your artisan profile and KYC verification before going online.",
        },
        draft: {
          code: "KYC_NOT_SUBMITTED",
          error:
            "Submit your NIN, live selfie, government ID, and bank details before going online.",
        },
        pending_review: {
          code: "KYC_PENDING_REVIEW",
          error:
            "Your application is awaiting admin approval. You can go online as soon as you are verified.",
        },
        under_review: {
          code: "KYC_PENDING_REVIEW",
          error:
            "A Skilled4U moderator is currently reviewing your application. You will be notified once approved.",
        },
        resubmission_required: {
          code: "KYC_RESUBMISSION_REQUIRED",
          error:
            "Action required on your KYC documents. Please update the flagged items before going online.",
        },
        reverification_required: {
          code: "KYC_REVERIFICATION_REQUIRED",
          error:
            "Your account requires quick admin re-verification before you can go back online.",
        },
        permanently_rejected: {
          code: "KYC_REJECTED",
          error:
            "Your artisan application was declined. Contact Skilled4U Trust & Safety for assistance.",
        },
      };
      const failure = reasonMap[canonicalStatus] || {
        code: "KYC_NOT_VERIFIED",
        error: "Your artisan account must be verified by an admin before going online.",
      };
      return NextResponse.json(failure, { status: 403 });
    }

    const now = new Date();
    const updateValues: Partial<typeof artisans.$inferInsert> = {
      updatedAt: now,
    };

    if (typeof data.isOnline === "boolean") {
      updateValues.isOnline = data.isOnline;
    }

    if (data.trade !== undefined) {
      updateValues.trade = data.trade;
      updateValues.serviceKey =
        data.trade.toLowerCase().split(" ")[0] || "general";
    }
    if (data.categoryId !== undefined) updateValues.categoryId = data.categoryId;
    if (data.hourlyRateNumeric !== undefined) {
      updateValues.hourlyRateNumeric = data.hourlyRateNumeric;
      updateValues.hourlyRate = `₦${data.hourlyRateNumeric.toLocaleString()}`;
    }
    if (data.about !== undefined) updateValues.about = data.about;
    if (data.skills !== undefined) updateValues.skills = data.skills;
    if (data.yearsOfExperience !== undefined) {
      updateValues.yearsOfExperience = data.yearsOfExperience;
    }
    if (data.serviceRadiusKm !== undefined) {
      updateValues.serviceRadiusKm = data.serviceRadiusKm;
    }

    if (data.profileImage !== undefined) {
      const storedAvatar = await externalizeIfDataUri({
        value: data.profileImage,
        ownerUserId: user.id,
        documentType: "avatar",
      });
      if (!storedAvatar.ok) {
        return NextResponse.json(
          { error: storedAvatar.error, code: "UPLOAD_REJECTED" },
          { status: storedAvatar.status }
        );
      }
      if (storedAvatar.url) updateValues.profileImage = storedAvatar.url;
    }

    if (data.portfolioImages !== undefined) {
      const externalized: string[] = [];
      for (const img of data.portfolioImages) {
        const stored = await externalizeIfDataUri({
          value: img,
          ownerUserId: user.id,
          documentType: "portfolio",
        });
        if (!stored.ok) {
          return NextResponse.json(
            { error: stored.error, code: "UPLOAD_REJECTED" },
            { status: stored.status }
          );
        }
        if (stored.url) externalized.push(stored.url);
      }
      updateValues.portfolioImages = externalized;
    }

    if (data.phone !== undefined) {
      const normalized = normalizePhoneE164(data.phone);
      if (!normalized) {
        return NextResponse.json(
          { error: "Please enter a valid phone number.", code: "INVALID_PHONE" },
          { status: 400 }
        );
      }
      updateValues.phone = normalized;
    }

    if (data.city !== undefined) updateValues.city = data.city;
    if (data.address !== undefined) updateValues.address = data.address;
    if (data.latitude !== undefined) updateValues.latitude = data.latitude;
    if (data.longitude !== undefined) updateValues.longitude = data.longitude;

    // Anti-fraud check: did an ALREADY-VERIFIED artisan modify their settlement bank details?
    const bankChanged =
      (data.bankName !== undefined &&
        data.bankName.trim() !== (existing.bankName || "").trim()) ||
      (data.bankCode !== undefined &&
        data.bankCode.trim() !== (existing.bankCode || "").trim()) ||
      (data.bankAccountNumber !== undefined &&
        data.bankAccountNumber.trim() !==
          (existing.bankAccountNumber || "").trim()) ||
      (data.bankAccountName !== undefined &&
        data.bankAccountName.trim() !==
          (existing.bankAccountName || "").trim());

    if (data.bankName !== undefined) updateValues.bankName = data.bankName;
    if (data.bankCode !== undefined) updateValues.bankCode = data.bankCode;
    if (data.bankAccountNumber !== undefined) {
      updateValues.bankAccountNumber = data.bankAccountNumber;
    }
    if (data.bankAccountName !== undefined) {
      updateValues.bankAccountName = data.bankAccountName;
    }

    if (bankChanged) {
      // Invalidate any previously registered Bachs payout destination whenever bank details change
      updateValues.bachsPayoutDestinationId = null;
      updateValues.bankAccountVerifiedName = null;
    }

    let triggeredReverification = false;
    if (bankChanged && canonicalStatus === "verified") {
      updateValues.bankVerified = false;
      updateValues.bankChangedAt = now;
      updateValues.kycStatus = "reverification_required";
      updateValues.isOnline = false;
      updateValues.kycRejectionReason =
        "Your settlement bank account was updated. For payout security, an admin will quickly re-verify your new NUBAN account before resuming payouts and dispatch.";
      triggeredReverification = true;
    }

    const [updated] = await db
      .update(artisans)
      .set(updateValues)
      .where(eq(artisans.id, existing.id))
      .returning();

    if (
      data.city !== undefined ||
      data.address !== undefined ||
      updateValues.phone !== undefined ||
      triggeredReverification
    ) {
      await db
        .update(userTable)
        .set({
          ...(data.city !== undefined ? { city: data.city } : {}),
          ...(data.address !== undefined ? { address: data.address } : {}),
          ...(updateValues.phone !== undefined
            ? { phone: updateValues.phone }
            : {}),
          ...(triggeredReverification
            ? { accountStatus: "pending", onboardingStatus: "pending_kyc" }
            : {}),
          updatedAt: now,
        })
        .where(eq(userTable.id, user.id));
    }

    if (triggeredReverification) {
      await recordKycReviewHistory({
        artisanId: updated.id,
        attemptNumber: Math.max(1, updated.kycSubmissionCount || 1),
        action: "reverification_triggered",
        actorUserId: user.id,
        actorEmail: user.email,
        rejectedFields: ["bank_account"],
        reason: "Verified artisan updated NUBAN settlement bank account.",
      });
      await notifyAdminsOfKycSubmission({
        artisan: updated,
        isResubmission: true,
        attemptNumber: Math.max(1, updated.kycSubmissionCount || 1),
      });
      await notifyArtisanOfKycDecision({
        artisan: updated,
        userId: user.id,
        nextStatus: "reverification_required",
        rejectedFields: ["bank_account"],
        reason:
          "You updated your payout bank account. For your protection, our team is quickly re-verifying your new NUBAN details.",
      });
    }

    return NextResponse.json({
      data: sanitizeSelfArtisan(updated, user),
      reverificationTriggered: triggeredReverification,
    });
  } catch (error) {
    console.error("PATCH /api/v1/artisans/me error:", error);
    return NextResponse.json(
      { error: "Failed to update artisan profile" },
      { status: 500 }
    );
  }
}
