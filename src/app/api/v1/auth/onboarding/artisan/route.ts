import { NextRequest, NextResponse } from "next/server";
import { and, eq, ne, or } from "drizzle-orm";
import {
  buildOnboardingChecklist,
  normalizeUserRole,
  requireAuth,
} from "@/lib/auth-guard";
import { prepareNinStorage } from "@/lib/kyc-crypto";
import {
  CURRENT_TERMS_VERSION,
  MAX_KYC_ATTEMPTS,
  hasArtisanNin,
  isPlaceholderPhone,
  normalizePhoneE164,
  resolveCanonicalKycStatus,
} from "@/lib/kyc-lifecycle";
import { externalizeIfDataUri } from "@/lib/kyc-storage";
import {
  notifyAdminsOfKycSubmission,
  recordKycReviewHistory,
} from "@/lib/notifications";
import { protectMutationApi } from "@/lib/arcjet";
import { artisanOnboardingSchema } from "@/lib/validators/auth";
import { resolveFallbackBankCode } from "@/lib/nigerian-banks";
import { db } from "@/db";
import { artisans, user as userTable } from "@/db/schema";

/**
 * POST /api/v1/auth/onboarding/artisan
 * Uber Driver-grade multi-step Artisan Partner application, draft auto-save,
 * private KYC document upload externalization, encrypted NIN + NUBAN + Guarantor + Terms submission,
 * and structured Admin notification + KYC audit history recording.
 */
export async function POST(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const guard = await requireAuth(req, ["artisan", "admin"]);
    if (!guard.ok) {
      return guard.response;
    }

    const body = await req.json().catch(() => ({}));
    const parsed = artisanOnboardingSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ||
            "Invalid artisan onboarding or KYC data",
          code: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const caller = guard.auth.user;
    const isAdmin = normalizeUserRole(caller.role) === "admin";

    // Only an Admin may specify another user's ID/email; artisans can only onboard their own account
    let targetUser = caller;
    if (isAdmin && (body.userId || body.email)) {
      if (body.userId) {
        const [found] = await db
          .select()
          .from(userTable)
          .where(eq(userTable.id, String(body.userId)))
          .limit(1);
        if (found) targetUser = found;
      } else if (body.email) {
        const [found] = await db
          .select()
          .from(userTable)
          .where(eq(userTable.email, String(body.email).trim().toLowerCase()))
          .limit(1);
        if (found) targetUser = found;
      }
    }

    // Require email verification before submitting artisan onboarding/KYC
    if (!isAdmin && !targetUser.emailVerified) {
      return NextResponse.json(
        {
          error:
            "Please verify your email address with the 6-digit code before completing your artisan application.",
          code: "EMAIL_NOT_VERIFIED",
        },
        { status: 403 }
      );
    }

    const {
      step = "complete_all",
      name,
      phone,
      trade,
      categoryId,
      hourlyRateNumeric,
      about,
      skills,
      portfolioImages,
      profileImage,
      yearsOfExperience,
      serviceRadiusKm,
      city,
      address,
      latitude,
      longitude,
      ninNumber,
      bankName,
      bankCode,
      bankAccountNumber,
      bankAccountName,
      kycSelfieUrl,
      kycSelfieSource,
      kycIdDocumentUrl,
      kycIdBackUrl,
      kycProofOfAddressUrl,
      tradeCertificateUrl,
      kycIdType = "nin_slip",
      guarantorName,
      guarantorPhone,
      guarantorRelationship,
      termsAccepted,
      termsVersion,
    } = parsed.data;
    const serviceKey = body.serviceKey;

    // Locate existing artisan record linked by userId or email
    const [existingArtisan] = await db
      .select()
      .from(artisans)
      .where(
        or(
          eq(artisans.userId, targetUser.id),
          eq(artisans.email, targetUser.email)
        )
      )
      .limit(1);

    const previousCanonicalStatus = resolveCanonicalKycStatus(
      existingArtisan,
      targetUser
    );

    // Block permanently rejected artisans from self-resubmitting
    if (!isAdmin && previousCanonicalStatus === "permanently_rejected") {
      return NextResponse.json(
        {
          error:
            "Your application was permanently declined. Please contact Skilled4U Trust & Safety to appeal.",
          code: "APPLICATION_PERMANENTLY_REJECTED",
        },
        { status: 403 }
      );
    }

    const isKycStep = step === "kyc_submission" || step === "complete_all";

    // Prevent editing locked KYC documents while an admin has actively claimed the review
    if (
      !isAdmin &&
      isKycStep &&
      previousCanonicalStatus === "under_review"
    ) {
      return NextResponse.json(
        {
          error:
            "Your application is currently being reviewed by a KYC moderator and cannot be edited right now.",
          code: "KYC_UNDER_REVIEW_LOCKED",
        },
        { status: 409 }
      );
    }

    // Enforce maximum re-submission attempts to stop infinite spam loops
    const currentAttempts = existingArtisan?.kycSubmissionCount ?? 0;
    const isResubmission =
      previousCanonicalStatus === "resubmission_required" ||
      previousCanonicalStatus === "reverification_required";

    if (
      !isAdmin &&
      isKycStep &&
      isResubmission &&
      currentAttempts >= MAX_KYC_ATTEMPTS
    ) {
      return NextResponse.json(
        {
          error: `You have reached the maximum of ${MAX_KYC_ATTEMPTS} verification attempts. Please contact Skilled4U Trust & Safety for manual review.`,
          code: "MAX_KYC_ATTEMPTS_EXCEEDED",
        },
        { status: 403 }
      );
    }

    const resolvedName = (name || targetUser.name).trim();
    const normalizedPhoneInput = normalizePhoneE164(phone);
    const existingValidPhone = !isPlaceholderPhone(existingArtisan?.phone)
      ? existingArtisan?.phone
      : !isPlaceholderPhone(targetUser.phone)
        ? targetUser.phone
        : "";
    const resolvedPhone = normalizedPhoneInput || existingValidPhone || "";

    const resolvedCity =
      city || targetUser.city || existingArtisan?.city || "Abuja (Wuse II)";
    const resolvedAddress =
      address !== undefined
        ? address
        : targetUser.address || existingArtisan?.address || "";
    const resolvedTrade =
      trade !== undefined ? trade : existingArtisan?.trade || "";
    const rateNum =
      Number(hourlyRateNumeric) ||
      existingArtisan?.hourlyRateNumeric ||
      15000;
    const formattedRate = `₦${rateNum.toLocaleString()}`;

    // Externalize any inline base64 data URIs into private `kyc_documents` table
    const [
      selfieStored,
      idFrontStored,
      idBackStored,
      poaStored,
      certStored,
      avatarStored,
    ] = await Promise.all([
      externalizeIfDataUri({
        value: kycSelfieUrl,
        ownerUserId: targetUser.id,
        documentType: "selfie",
        captureSource: kycSelfieSource || null,
      }),
      externalizeIfDataUri({
        value: kycIdDocumentUrl,
        ownerUserId: targetUser.id,
        documentType: "id_front",
      }),
      externalizeIfDataUri({
        value: kycIdBackUrl ?? undefined,
        ownerUserId: targetUser.id,
        documentType: "id_back",
      }),
      externalizeIfDataUri({
        value: kycProofOfAddressUrl ?? undefined,
        ownerUserId: targetUser.id,
        documentType: "proof_of_address",
      }),
      externalizeIfDataUri({
        value: tradeCertificateUrl ?? undefined,
        ownerUserId: targetUser.id,
        documentType: "trade_certificate",
      }),
      externalizeIfDataUri({
        value: profileImage,
        ownerUserId: targetUser.id,
        documentType: "avatar",
      }),
    ]);

    if (!selfieStored.ok) {
      return NextResponse.json(
        { error: selfieStored.error, code: "UPLOAD_REJECTED" },
        { status: selfieStored.status }
      );
    }
    if (!idFrontStored.ok) {
      return NextResponse.json(
        { error: idFrontStored.error, code: "UPLOAD_REJECTED" },
        { status: idFrontStored.status }
      );
    }
    if (!idBackStored.ok) {
      return NextResponse.json(
        { error: idBackStored.error, code: "UPLOAD_REJECTED" },
        { status: idBackStored.status }
      );
    }
    if (!poaStored.ok) {
      return NextResponse.json(
        { error: poaStored.error, code: "UPLOAD_REJECTED" },
        { status: poaStored.status }
      );
    }
    if (!certStored.ok) {
      return NextResponse.json(
        { error: certStored.error, code: "UPLOAD_REJECTED" },
        { status: certStored.status }
      );
    }
    if (!avatarStored.ok) {
      return NextResponse.json(
        { error: avatarStored.error, code: "UPLOAD_REJECTED" },
        { status: avatarStored.status }
      );
    }

    // Externalize portfolio images if passed as data URIs
    let resolvedPortfolioImages = existingArtisan?.portfolioImages || [];
    if (Array.isArray(portfolioImages) && portfolioImages.length > 0) {
      const processedPortfolio: string[] = [];
      for (const img of portfolioImages.slice(0, 8)) {
        const stored = await externalizeIfDataUri({
          value: img,
          ownerUserId: targetUser.id,
          documentType: "portfolio",
        });
        if (!stored.ok) {
          return NextResponse.json(
            { error: stored.error, code: "UPLOAD_REJECTED" },
            { status: stored.status }
          );
        }
        if (stored.url) processedPortfolio.push(stored.url);
      }
      resolvedPortfolioImages = processedPortfolio;
    }

    const effectiveSelfieUrl =
      selfieStored.url || existingArtisan?.kycSelfieUrl || null;
    const effectiveIdDocUrl =
      idFrontStored.url || existingArtisan?.kycIdDocumentUrl || null;
    const effectiveIdBackUrl =
      idBackStored.url ?? existingArtisan?.kycIdBackUrl ?? null;
    const effectivePoaUrl =
      poaStored.url ?? existingArtisan?.kycProofOfAddressUrl ?? null;
    const effectiveCertUrl =
      certStored.url ?? existingArtisan?.tradeCertificateUrl ?? null;

    const effectiveBankName =
      bankName?.trim() || existingArtisan?.bankName || null;
    const effectiveBankCode =
      bankCode?.trim() ||
      existingArtisan?.bankCode ||
      resolveFallbackBankCode(effectiveBankName);
    const effectiveBankNumber =
      bankAccountNumber?.trim() || existingArtisan?.bankAccountNumber || null;
    const effectiveBankAccountName =
      bankAccountName?.trim() ||
      existingArtisan?.bankAccountName ||
      resolvedName;
    const onboardingBankChanged = Boolean(
      existingArtisan &&
        ((bankName && bankName.trim() !== (existingArtisan.bankName || "").trim()) ||
          (bankCode && bankCode.trim() !== (existingArtisan.bankCode || "").trim()) ||
          (bankAccountNumber &&
            bankAccountNumber.trim() !==
              (existingArtisan.bankAccountNumber || "").trim()))
    );

    const effectiveGuarantorName =
      guarantorName?.trim() || existingArtisan?.guarantorName || null;
    const effectiveGuarantorPhone =
      normalizePhoneE164(guarantorPhone) ||
      existingArtisan?.guarantorPhone ||
      null;
    const effectiveGuarantorRelationship =
      guarantorRelationship?.trim() ||
      existingArtisan?.guarantorRelationship ||
      null;

    const effectiveTermsAcceptedAt =
      termsAccepted === true
        ? new Date()
        : existingArtisan?.termsAcceptedAt || null;

    // Validate full KYC completeness before allowing submission to Admin review queue
    if (isKycStep) {
      const hasNinAlready = hasArtisanNin(existingArtisan);
      if (!ninNumber && !hasNinAlready) {
        return NextResponse.json(
          {
            error: "Your 11-digit National Identification Number (NIN) is required.",
            code: "MISSING_KYC_FIELDS",
          },
          { status: 400 }
        );
      }
      if (!effectiveSelfieUrl || !effectiveIdDocUrl) {
        return NextResponse.json(
          {
            error:
              "Both a clear live KYC selfie and a valid government ID photo are required.",
            code: "MISSING_KYC_FIELDS",
          },
          { status: 400 }
        );
      }
      if (!effectiveBankName || !effectiveBankNumber) {
        return NextResponse.json(
          {
            error:
              "Your settlement bank name and 10-digit NUBAN account number are required.",
            code: "MISSING_KYC_FIELDS",
          },
          { status: 400 }
        );
      }
      if (isPlaceholderPhone(resolvedPhone)) {
        return NextResponse.json(
          {
            error: "A valid personal phone number is required before submitting KYC.",
            code: "MISSING_PHONE",
          },
          { status: 400 }
        );
      }
      if (!effectiveGuarantorName || !effectiveGuarantorPhone) {
        return NextResponse.json(
          {
            error:
              "An emergency contact / guarantor name and valid phone number are required for partner safety verification.",
            code: "MISSING_GUARANTOR",
          },
          { status: 400 }
        );
      }
      if (!effectiveTermsAcceptedAt && termsAccepted !== true) {
        return NextResponse.json(
          {
            error:
              "You must accept the Skilled4U Partner Terms, Code of Conduct, and 90/10 Escrow Policy.",
            code: "TERMS_NOT_ACCEPTED",
          },
          { status: 400 }
        );
      }
    }

    // Encrypt NIN with AES-256-GCM & compute HMAC-SHA256 blind index to prevent duplicate NINs across accounts
    let ninPrepared: ReturnType<typeof prepareNinStorage> | null = null;
    if (ninNumber) {
      ninPrepared = prepareNinStorage(ninNumber);
      const duplicateQuery = existingArtisan
        ? and(
            eq(artisans.ninHash, ninPrepared.ninHash),
            ne(artisans.id, existingArtisan.id)
          )
        : eq(artisans.ninHash, ninPrepared.ninHash);

      const [duplicateArtisan] = await db
        .select({ id: artisans.id })
        .from(artisans)
        .where(duplicateQuery)
        .limit(1);

      if (duplicateArtisan) {
        return NextResponse.json(
          {
            error:
              "This 11-digit NIN is already registered to another Skilled4U Artisan account. Duplicate NIN registrations are not permitted.",
            code: "DUPLICATE_NIN",
          },
          { status: 409 }
        );
      }
    }

    const now = new Date();
    let nextKycStatus: string;
    if (previousCanonicalStatus === "verified" && !isKycStep) {
      nextKycStatus = "verified";
    } else if (isKycStep) {
      nextKycStatus = "pending_review";
    } else if (
      previousCanonicalStatus === "pending_review" ||
      previousCanonicalStatus === "under_review" ||
      previousCanonicalStatus === "resubmission_required" ||
      previousCanonicalStatus === "reverification_required"
    ) {
      nextKycStatus = previousCanonicalStatus;
    } else {
      nextKycStatus = "draft";
    }

    const nextSubmissionCount = isKycStep
      ? currentAttempts + 1
      : currentAttempts;

    let artisanProfile = existingArtisan || null;

    if (!artisanProfile) {
      const slug = resolvedName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)/g, "");
      const newArtisanId = `${slug || "art"}-${Date.now().toString().slice(-4)}`;

      const [created] = await db
        .insert(artisans)
        .values({
          id: newArtisanId,
          userId: targetUser.id,
          name: resolvedName,
          email: targetUser.email,
          phone: resolvedPhone,
          trade: resolvedTrade,
          categoryId: categoryId || null,
          serviceKey:
            serviceKey ||
            (resolvedTrade
              ? resolvedTrade.toLowerCase().split(" ")[0]
              : "general") ||
            "general",
          profileImage:
            avatarStored.url ||
            targetUser.image ||
            "/images/landing/audience-artisan.svg",
          hourlyRate: formattedRate,
          hourlyRateNumeric: rateNum,
          about: about || "",
          skills: Array.isArray(skills) ? skills : [],
          portfolioImages: resolvedPortfolioImages,
          yearsOfExperience: yearsOfExperience || null,
          serviceRadiusKm: serviceRadiusKm || 10,
          rating: 5.0,
          reviewsCount: 0,
          completedJobs: 0,
          distance: "1.5 km",
          city: resolvedCity,
          address: resolvedAddress,
          latitude: typeof latitude === "number" ? latitude : 9.0765,
          longitude: typeof longitude === "number" ? longitude : 7.3986,
          // NEVER default unverified artisans online!
          isOnline: false,
          kycStatus: nextKycStatus,
          ninNumber: ninPrepared ? ninPrepared.ninMasked : null,
          ninEncrypted: ninPrepared ? ninPrepared.ninEncrypted : null,
          ninHash: ninPrepared ? ninPrepared.ninHash : null,
          kycSelfieUrl: effectiveSelfieUrl,
          kycSelfieSource: kycSelfieSource || null,
          kycIdDocumentUrl: effectiveIdDocUrl,
          kycIdBackUrl: effectiveIdBackUrl,
          kycIdType: isKycStep ? kycIdType : null,
          kycProofOfAddressUrl: effectivePoaUrl,
          tradeCertificateUrl: effectiveCertUrl,
          kycRejectionReason: null,
          kycRejectedFields: [],
          kycSubmissionCount: nextSubmissionCount,
          kycSubmittedAt: isKycStep ? now : null,
          guarantorName: effectiveGuarantorName,
          guarantorPhone: effectiveGuarantorPhone,
          guarantorRelationship: effectiveGuarantorRelationship,
          termsAcceptedAt: effectiveTermsAcceptedAt,
          termsVersion: effectiveTermsAcceptedAt
            ? termsVersion || CURRENT_TERMS_VERSION
            : null,
          bankName: effectiveBankName,
          bankCode: effectiveBankCode,
          bankAccountNumber: effectiveBankNumber,
          bankAccountName: effectiveBankAccountName,
          bankVerified: false,
        })
        .returning();

      artisanProfile = created;
    } else {
      const [updated] = await db
        .update(artisans)
        .set({
          userId: targetUser.id,
          name: resolvedName,
          ...(resolvedPhone ? { phone: resolvedPhone } : {}),
          ...(resolvedTrade ? { trade: resolvedTrade } : {}),
          ...(categoryId !== undefined ? { categoryId } : {}),
          ...(serviceKey
            ? { serviceKey }
            : resolvedTrade
              ? { serviceKey: resolvedTrade.toLowerCase().split(" ")[0] || "general" }
              : {}),
          ...(avatarStored.url ? { profileImage: avatarStored.url } : {}),
          hourlyRate: formattedRate,
          hourlyRateNumeric: rateNum,
          ...(about !== undefined ? { about } : {}),
          ...(Array.isArray(skills) && skills.length > 0 ? { skills } : {}),
          ...(resolvedPortfolioImages.length > 0
            ? { portfolioImages: resolvedPortfolioImages }
            : {}),
          ...(yearsOfExperience !== undefined ? { yearsOfExperience } : {}),
          ...(serviceRadiusKm !== undefined ? { serviceRadiusKm } : {}),
          city: resolvedCity,
          ...(resolvedAddress ? { address: resolvedAddress } : {}),
          ...(typeof latitude === "number" ? { latitude } : {}),
          ...(typeof longitude === "number" ? { longitude } : {}),
          ...(ninPrepared
            ? {
                ninNumber: ninPrepared.ninMasked,
                ninEncrypted: ninPrepared.ninEncrypted,
                ninHash: ninPrepared.ninHash,
              }
            : {}),
          ...(effectiveSelfieUrl ? { kycSelfieUrl: effectiveSelfieUrl } : {}),
          ...(kycSelfieSource ? { kycSelfieSource } : {}),
          ...(effectiveIdDocUrl
            ? { kycIdDocumentUrl: effectiveIdDocUrl }
            : {}),
          ...(effectiveIdBackUrl !== null
            ? { kycIdBackUrl: effectiveIdBackUrl }
            : {}),
          ...(effectivePoaUrl !== null
            ? { kycProofOfAddressUrl: effectivePoaUrl }
            : {}),
          ...(effectiveCertUrl !== null
            ? { tradeCertificateUrl: effectiveCertUrl }
            : {}),
          ...(effectiveGuarantorName
            ? { guarantorName: effectiveGuarantorName }
            : {}),
          ...(effectiveGuarantorPhone
            ? { guarantorPhone: effectiveGuarantorPhone }
            : {}),
          ...(effectiveGuarantorRelationship
            ? { guarantorRelationship: effectiveGuarantorRelationship }
            : {}),
          ...(effectiveTermsAcceptedAt
            ? {
                termsAcceptedAt: effectiveTermsAcceptedAt,
                termsVersion: termsVersion || CURRENT_TERMS_VERSION,
              }
            : {}),
          ...(effectiveBankName ? { bankName: effectiveBankName } : {}),
          ...(effectiveBankCode ? { bankCode: effectiveBankCode } : {}),
          ...(effectiveBankNumber
            ? { bankAccountNumber: effectiveBankNumber }
            : {}),
          bankAccountName: effectiveBankAccountName,
          ...(onboardingBankChanged
            ? {
                bachsPayoutDestinationId: null,
                bankAccountVerifiedName: null,
                bankVerified: false,
              }
            : {}),
          ...(isKycStep
            ? {
                kycIdType,
                kycRejectionReason: null,
                kycRejectedFields: [],
                kycSubmittedAt: now,
                kycSubmissionCount: nextSubmissionCount,
                kycClaimedBy: null,
                kycClaimedAt: null,
                isOnline: false,
              }
            : {}),
          kycStatus: nextKycStatus,
          updatedAt: now,
        })
        .where(eq(artisans.id, artisanProfile.id))
        .returning();

      artisanProfile = updated;
    }

    const stepNumberMap: Record<string, number> = {
      personal_trade: 2,
      location: 3,
      skills_portfolio: 3,
      trade_profile: 3,
      kyc_submission: 4,
      complete_all: 4,
    };

    const nextOnboardingStatus =
      nextKycStatus === "verified"
        ? "completed"
        : nextKycStatus === "resubmission_required"
          ? "kyc_rejected"
          : nextKycStatus === "pending_review" || nextKycStatus === "under_review"
            ? "pending_kyc"
            : "in_progress";
    const nextOnboardingStep =
      nextKycStatus === "verified"
        ? 5
        : Math.max(targetUser.onboardingStep || 1, stepNumberMap[step] || 3);

    const [updatedUser] = await db
      .update(userTable)
      .set({
        name: resolvedName,
        ...(resolvedPhone ? { phone: resolvedPhone } : {}),
        city: resolvedCity,
        ...(resolvedAddress ? { address: resolvedAddress } : {}),
        ...(avatarStored.url ? { image: avatarStored.url } : {}),
        role: "artisan",
        onboardingStatus: nextOnboardingStatus,
        onboardingStep: nextOnboardingStep,
        accountStatus: nextKycStatus === "verified" ? "verified" : "pending",
        updatedAt: now,
      })
      .where(eq(userTable.id, targetUser.id))
      .returning();

    // When KYC is submitted or re-submitted, record immutable audit history + notify Admins & Artisan!
    let adminNotified = false;
    if (isKycStep && artisanProfile) {
      await recordKycReviewHistory({
        artisanId: artisanProfile.id,
        attemptNumber: nextSubmissionCount,
        action: isResubmission ? "resubmitted" : "submitted",
        actorUserId: caller.id,
        actorEmail: caller.email,
      });

      await notifyAdminsOfKycSubmission({
        artisan: artisanProfile,
        isResubmission,
        attemptNumber: nextSubmissionCount,
      });
      adminNotified = true;
    }

    const safeArtisanProfile = {
      ...artisanProfile,
      ninEncrypted: null,
      ninHash: null,
    };

    const onboardingChecklist = buildOnboardingChecklist(
      updatedUser,
      artisanProfile
    );

    return NextResponse.json({
      data: {
        user: updatedUser,
        artisanProfile: safeArtisanProfile,
        onboardingChecklist,
        onboarding: {
          role: "artisan",
          status: nextOnboardingStatus,
          step: nextOnboardingStep,
          kycStatus: nextKycStatus,
          kycDocumentsUploaded: Boolean(
            artisanProfile.kycSelfieUrl && artisanProfile.kycIdDocumentUrl
          ),
          nextStep:
            nextKycStatus === "verified"
              ? "ready_for_dispatch"
              : isKycStep
                ? "awaiting_admin_kyc_verification"
                : "submit_nin_and_nuban_kyc",
        },
        adminNotified,
      },
    });
  } catch (error) {
    console.error("POST /api/v1/auth/onboarding/artisan error:", error);
    return NextResponse.json(
      { error: "Failed to process artisan onboarding step" },
      { status: 500 }
    );
  }
}
