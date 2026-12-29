import crypto from "node:crypto";
import { NextRequest, NextResponse, connection } from "next/server";
import { and, desc, eq, gt, inArray, lt, or } from "drizzle-orm";
import { auth } from "@/lib/auth";
import {
  canAdminReviewKyc,
  normalizeUserRole,
  requireAdmin,
  resolveAdminScope,
  resolveAuthSession,
} from "@/lib/auth-guard";
import { recordAdminAudit } from "@/lib/audit";
import {
  ACTIVE_SLOT_STATUSES,
  DEFAULT_BUFFER_MINUTES,
  DEFAULT_DURATION_MINUTES,
  LIVE_EXECUTION_STATUSES,
  expireStaleBookingHolds,
} from "@/lib/booking-lifecycle";
import { decryptNin, maskNin, prepareNinStorage } from "@/lib/kyc-crypto";
import {
  evaluateBankNameMatch,
  getMissingKycRequirements,
  hasArtisanBankDetails,
  hasArtisanKycDocs,
  hasArtisanNin,
  isArtisanInReviewQueue,
  isArtisanVerified,
  resolveCanonicalKycStatus,
  type CanonicalKycStatus,
} from "@/lib/kyc-lifecycle";
import {
  notifyArtisanOfKycDecision,
  recordKycReviewHistory,
} from "@/lib/notifications";
import { protectMutationApi } from "@/lib/arcjet";
import { db } from "@/db";
import {
  artisans,
  bookings,
  kycReviewHistory,
  session as sessionTable,
  user as userTable,
} from "@/db/schema";
import { sendWelcomeOnboardingEmail } from "@/lib/resend";

const CLAIM_LOCK_TTL_MS = 15 * 60 * 1000; // 15 minutes

export async function GET(req: NextRequest) {
  try {
    await connection();
  } catch {
    // Direct invocation outside Next.js request store
  }
  try {
    const authCtx = await resolveAuthSession(req);
    const callerRole = authCtx ? normalizeUserRole(authCtx.user.role) : null;
    const isAdmin = callerRole === "admin";
    const canViewDecryptedKyc = Boolean(
      authCtx && isAdmin && canAdminReviewKyc(authCtx.user)
    );

    const { searchParams } = new URL(req.url);
    const kycStatusParam = searchParams.get("kycStatus");
    const queueOnly = searchParams.get("queue") === "true";
    const artisanIdParam = searchParams.get("id");
    const includeHistory = searchParams.get("includeHistory") === "true";

    const rows = artisanIdParam
      ? await db
          .select()
          .from(artisans)
          .where(eq(artisans.id, artisanIdParam))
          .limit(1)
      : await db.select().from(artisans).orderBy(desc(artisans.rating));

    // Fetch linked users so suspension / banned status is accurately reflected
    const linkedUserIds = rows
      .map((r) => r.userId)
      .filter((id): id is string => Boolean(id));
    const linkedUsers =
      linkedUserIds.length > 0
        ? await db
            .select()
            .from(userTable)
            .where(inArray(userTable.id, linkedUserIds))
        : [];
    const userById = new Map(linkedUsers.map((u) => [u.id, u]));

    // Filter rows based on caller privileges:
    // Non-admin callers ONLY see fully verified, non-suspended artisans!
    const filteredRows = rows.filter((row) => {
      const linkedUser = row.userId ? userById.get(row.userId) : undefined;
      const isSelf = Boolean(
        authCtx &&
          (row.userId === authCtx.user.id || row.email === authCtx.user.email)
      );
      const canonical = resolveCanonicalKycStatus(row, linkedUser);

      if (!isAdmin && !isSelf) {
        return canonical === "verified";
      }

      if (queueOnly) {
        return isArtisanInReviewQueue(row, linkedUser);
      }

      if (kycStatusParam && kycStatusParam !== "all") {
        if (kycStatusParam === "pending") {
          return isArtisanInReviewQueue(row, linkedUser);
        }
        if (kycStatusParam === "rejected") {
          return (
            canonical === "resubmission_required" ||
            canonical === "permanently_rejected"
          );
        }
        return canonical === kycStatusParam;
      }

      return true;
    });

    // Optional KYC history lookup for admin review modal
    const historyByArtisan = new Map<
      string,
      (typeof kycReviewHistory.$inferSelect)[]
    >();
    if (isAdmin && includeHistory && filteredRows.length > 0) {
      const ids = filteredRows.map((r) => r.id);
      const historyRows = await db
        .select()
        .from(kycReviewHistory)
        .where(inArray(kycReviewHistory.artisanId, ids))
        .orderBy(desc(kycReviewHistory.createdAt));

      for (const h of historyRows) {
        const list = historyByArtisan.get(h.artisanId) || [];
        list.push(h);
        historyByArtisan.set(h.artisanId, list);
      }
    }

    // Batched real-time availability computation (no N+1)
    await expireStaleBookingHolds(db).catch(() => {});
    const now = new Date();
    const expressWindowEnd = new Date(
      now.getTime() + (DEFAULT_DURATION_MINUTES + DEFAULT_BUFFER_MINUTES) * 60_000
    );
    const busyUntilByArtisan = new Map<string, Date>();

    if (filteredRows.length > 0) {
      const filteredIds = filteredRows.map((r) => r.id);
      const activeBookings = await db
        .select({
          artisanId: bookings.artisanId,
          status: bookings.status,
          scheduledStartAt: bookings.scheduledStartAt,
          scheduledEndAt: bookings.scheduledEndAt,
        })
        .from(bookings)
        .where(
          and(
            inArray(bookings.artisanId, filteredIds),
            inArray(bookings.status, ACTIVE_SLOT_STATUSES),
            or(
              inArray(bookings.status, LIVE_EXECUTION_STATUSES),
              and(
                lt(bookings.scheduledStartAt, expressWindowEnd),
                gt(bookings.scheduledEndAt, now)
              )
            )
          )
        );

      for (const b of activeBookings) {
        const existingEnd = busyUntilByArtisan.get(b.artisanId);
        if (!existingEnd || b.scheduledEndAt > existingEnd) {
          busyUntilByArtisan.set(b.artisanId, b.scheduledEndAt);
        }
      }
    }

    // SECURITY & GRANULAR RBAC:
    // - Super Admins & KYC Moderators receive in-memory decrypted NIN (`ninNumber`) + `ninMasked` + KYC Selfie/ID URLs
    // - Dispatch Support Admins & the Artisan themselves receive only `ninMasked` ("*******4519")
    // - Public/Customer callers have all KYC & NUBAN fields strictly redacted (`null`)
    const sanitized = filteredRows.map((row) => {
      const linkedUser = row.userId ? userById.get(row.userId) : undefined;
      const canonicalKycStatus = resolveCanonicalKycStatus(row, linkedUser);
      const isSelf = Boolean(
        authCtx &&
          (row.userId === authCtx.user.id || row.email === authCtx.user.email)
      );
      const busyUntil = busyUntilByArtisan.get(row.id) ?? null;
      const isBusy = Boolean(busyUntil);
      const availabilityStatus = !row.isOnline
        ? ("offline" as const)
        : isBusy
          ? ("busy_on_job" as const)
          : ("available_now" as const);
      const availabilityMeta = {
        isBusy,
        availabilityStatus,
        nextAvailableAt: busyUntil ? busyUntil.toISOString() : null,
      };

      if (canViewDecryptedKyc) {
        const plainNin =
          decryptNin(row.ninEncrypted) ||
          decryptNin(row.ninNumber) ||
          row.ninNumber;
        return {
          ...row,
          ...availabilityMeta,
          kycStatus: canonicalKycStatus,
          ninNumber: plainNin,
          ninMasked: maskNin(plainNin || row.ninNumber),
          ninEncrypted: null,
          ninHash: null,
          bankNameMatch: evaluateBankNameMatch(row.name, row.bankAccountName)
            .status,
          missingRequirements: getMissingKycRequirements(row, linkedUser),
          ...(includeHistory
            ? { kycHistory: historyByArtisan.get(row.id) || [] }
            : {}),
        };
      }

      if (isAdmin || isSelf) {
        const masked = maskNin(row.ninNumber || decryptNin(row.ninEncrypted));
        return {
          ...row,
          ...availabilityMeta,
          kycStatus: canonicalKycStatus,
          ninNumber: masked,
          ninMasked: masked,
          ninEncrypted: null,
          ninHash: null,
          ...(includeHistory && isAdmin
            ? { kycHistory: historyByArtisan.get(row.id) || [] }
            : {}),
        };
      }

      return {
        ...row,
        ...availabilityMeta,
        kycStatus: canonicalKycStatus,
        ninNumber: null,
        ninMasked: null,
        ninEncrypted: null,
        ninHash: null,
        kycSelfieUrl: null,
        kycIdDocumentUrl: null,
        kycIdBackUrl: null,
        kycProofOfAddressUrl: null,
        guarantorName: null,
        guarantorPhone: null,
        guarantorRelationship: null,
        bankAccountNumber: null,
        bankAccountName: null,
      };
    });

    return NextResponse.json({
      data: artisanIdParam ? sanitized[0] || null : sanitized,
    });
  } catch (error) {
    if (
      (error as { digest?: string })?.digest === "NEXT_PRERENDER_INTERRUPTED"
    ) {
      throw error;
    }
    console.error("GET /api/v1/artisans error:", error);
    return NextResponse.json(
      { error: "Failed to fetch artisans" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const adminGuard = await requireAdmin(req, [
      "super_admin",
      "kyc_moderator",
    ]);
    if (!adminGuard.ok) return adminGuard.response;

    const body = await req.json();
    const {
      name,
      email,
      password,
      phone,
      trade,
      categoryId,
      city,
      hourlyRate,
      hourlyRateNumeric,
      ninNumber,
      bankName,
      bankAccountNumber,
      kycSelfieUrl,
      kycIdDocumentUrl,
      kycIdType,
      kycStatus,
      isOnline,
    } = body;

    if (!name || !trade) {
      return NextResponse.json(
        { error: "Artisan name and trade are required" },
        { status: 400 }
      );
    }

    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "");
    const id = `${slug || "art"}-${crypto.randomBytes(4).toString("hex")}`;
    const resolvedEmail = (email || `${slug}@skilled4u.ng`).trim().toLowerCase();
    const resolvedPhone = phone || "";
    const resolvedCity = city || "Abuja";
    const resolvedKyc =
      kycStatus === "verified"
        ? "verified"
        : kycStatus === "pending_review" || kycStatus === "pending"
          ? "pending_review"
          : "not_submitted";
    const hasCustomPassword =
      typeof password === "string" && password.trim().length >= 8;
    const resolvedPassword = hasCustomPassword
      ? password.trim()
      : `Sk4U!${crypto.randomBytes(6).toString("base64url")}`;
    const rateNum = Number(hourlyRateNumeric) || 15000;
    const formattedRate =
      typeof hourlyRate === "string" && hourlyRate.trim()
        ? hourlyRate.trim()
        : `₦${rateNum.toLocaleString()}`;

    const cleanNin =
      typeof ninNumber === "string" ? ninNumber.replace(/\D/g, "").trim() : "";
    if (cleanNin && cleanNin.length !== 11) {
      return NextResponse.json(
        { error: "NIN must be an 11-digit number when provided" },
        { status: 400 }
      );
    }
    const ninPrepared = cleanNin ? prepareNinStorage(cleanNin) : null;

    if (ninPrepared) {
      const [duplicateNin] = await db
        .select({ id: artisans.id })
        .from(artisans)
        .where(eq(artisans.ninHash, ninPrepared.ninHash))
        .limit(1);
      if (duplicateNin) {
        return NextResponse.json(
          {
            error: "An artisan with this NIN is already registered.",
            code: "DUPLICATE_NIN",
          },
          { status: 409 }
        );
      }
    }

    const cleanBankAccount =
      typeof bankAccountNumber === "string"
        ? bankAccountNumber.replace(/\D/g, "").trim()
        : "";
    if (cleanBankAccount && cleanBankAccount.length !== 10) {
      return NextResponse.json(
        { error: "Bank account number (NUBAN) must be 10 digits when provided" },
        { status: 400 }
      );
    }

    let linkedUserId: string | null = null;
    const [existingUser] = await db
      .select()
      .from(userTable)
      .where(eq(userTable.email, resolvedEmail))
      .limit(1);

    if (existingUser) {
      linkedUserId = existingUser.id;
      await db
        .update(userTable)
        .set({
          role: "artisan",
          phone: resolvedPhone || existingUser.phone,
          city: resolvedCity,
          onboardingStatus:
            resolvedKyc === "verified" ? "completed" : "pending_kyc",
          onboardingStep: resolvedKyc === "verified" ? 5 : 4,
          accountStatus: resolvedKyc === "verified" ? "verified" : "pending",
          updatedAt: new Date(),
        })
        .where(eq(userTable.id, existingUser.id));
    } else {
      const signUpRes = await auth.api.signUpEmail({
        body: {
          name: String(name).trim(),
          email: resolvedEmail,
          password: resolvedPassword,
          phone: resolvedPhone,
          city: resolvedCity,
          address: resolvedCity,
          onboardingStatus:
            resolvedKyc === "verified" ? "completed" : "pending_kyc",
          onboardingStep: resolvedKyc === "verified" ? 5 : 4,
          accountStatus: resolvedKyc === "verified" ? "verified" : "pending",
        },
      });

      linkedUserId = signUpRes.user.id;

      if (signUpRes.token) {
        const baseTok = signUpRes.token.includes(".")
          ? signUpRes.token.split(".")[0]
          : signUpRes.token;
        await db.delete(sessionTable).where(eq(sessionTable.token, baseTok));
      }

      await db
        .update(userTable)
        .set({
          role: "artisan",
          emailVerified: true,
          phone: resolvedPhone,
          city: resolvedCity,
          address: resolvedCity,
          onboardingStatus:
            resolvedKyc === "verified" ? "completed" : "pending_kyc",
          onboardingStep: resolvedKyc === "verified" ? 5 : 4,
          accountStatus: resolvedKyc === "verified" ? "verified" : "pending",
          updatedAt: new Date(),
        })
        .where(eq(userTable.id, linkedUserId));
    }

    const now = new Date();
    const [created] = await db
      .insert(artisans)
      .values({
        id,
        userId: linkedUserId,
        name: String(name).trim(),
        email: resolvedEmail,
        phone: resolvedPhone,
        trade,
        categoryId:
          typeof categoryId === "string" && categoryId.trim()
            ? categoryId.trim()
            : null,
        serviceKey: trade.toLowerCase().split(" ")[0] || "general",
        profileImage: "/images/landing/audience-artisan.svg",
        hourlyRate: formattedRate,
        hourlyRateNumeric: rateNum,
        about: `Experienced ${trade} specialist serving ${resolvedCity}.`,
        skills: [trade, "Diagnostics & Repair", "Safety Certified"],
        portfolioImages: ["/images/landing/audience-artisan.svg"],
        rating: 5.0,
        reviewsCount: 0,
        completedJobs: 0,
        distance: "1.8 km",
        city: resolvedCity,
        address: resolvedCity,
        isOnline:
          resolvedKyc === "verified" && typeof isOnline === "boolean"
            ? isOnline
            : false,
        kycStatus: resolvedKyc,
        ninNumber: ninPrepared ? ninPrepared.ninMasked : null,
        ninEncrypted: ninPrepared ? ninPrepared.ninEncrypted : null,
        ninHash: ninPrepared ? ninPrepared.ninHash : null,
        kycSelfieUrl: kycSelfieUrl || null,
        kycIdDocumentUrl: kycIdDocumentUrl || null,
        kycIdType: kycIdType || (ninPrepared ? "nin_slip" : null),
        kycReviewedAt: resolvedKyc === "verified" ? now : null,
        kycReviewedBy:
          resolvedKyc === "verified" ? adminGuard.auth.user.id : null,
        bankName:
          typeof bankName === "string" && bankName.trim()
            ? bankName.trim()
            : null,
        bankAccountNumber: cleanBankAccount || null,
        bankAccountName: cleanBankAccount ? String(name).trim() : null,
        bankVerified: resolvedKyc === "verified" && Boolean(cleanBankAccount),
      })
      .returning();

    await sendWelcomeOnboardingEmail({
      to: resolvedEmail,
      name: String(name).trim(),
      role: "artisan",
      city: resolvedCity,
      trade,
    });

    return NextResponse.json(
      { data: { ...created, ninEncrypted: null, ninHash: null } },
      { status: 201 }
    );
  } catch (error) {
    console.error("POST /api/v1/artisans error:", error);
    return NextResponse.json(
      { error: "Failed to create artisan" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const body = await req.json();
    const {
      id,
      ids,
      name,
      email,
      phone,
      trade,
      categoryId,
      city,
      hourlyRate,
      hourlyRateNumeric,
      ninNumber,
      bankName,
      bankAccountNumber,
      kycStatus,
      kycRejectionReason,
      kycRejectedFields,
      internalNotes,
      note,
      isOnline,
      claimReview,
      forceClaim,
      overrideIncomplete,
    } = body;

    const isKycMutation =
      kycStatus !== undefined ||
      ninNumber !== undefined ||
      bankAccountNumber !== undefined ||
      kycRejectionReason !== undefined ||
      kycRejectedFields !== undefined ||
      claimReview === true;

    const adminGuard = await requireAdmin(
      req,
      isKycMutation ? ["super_admin", "kyc_moderator"] : undefined
    );
    if (!adminGuard.ok) return adminGuard.response;

    const actor = adminGuard.auth.user;
    const actorScope = resolveAdminScope(actor);

    const targetIds: string[] = Array.isArray(ids)
      ? ids.map(String)
      : id
        ? [String(id)]
        : [];

    if (targetIds.length === 0) {
      return NextResponse.json(
        { error: "Artisan id or ids array is required" },
        { status: 400 }
      );
    }

    const previousRows = await db
      .select()
      .from(artisans)
      .where(
        targetIds.length === 1
          ? eq(artisans.id, targetIds[0])
          : inArray(artisans.id, targetIds)
      );

    if (previousRows.length === 0) {
      return NextResponse.json({ error: "Artisan not found" }, { status: 404 });
    }

    const now = new Date();

    // Handle Moderator Claim Lock (`claimReview: true`) to prevent concurrent review collisions
    if (claimReview === true && targetIds.length === 1) {
      const target = previousRows[0];
      const claimedFresh =
        target.kycClaimedBy &&
        target.kycClaimedBy !== actor.id &&
        target.kycClaimedAt &&
        now.getTime() - new Date(target.kycClaimedAt).getTime() <
          CLAIM_LOCK_TTL_MS;

      if (claimedFresh && !forceClaim) {
        return NextResponse.json(
          {
            error:
              "Another KYC moderator is actively reviewing this application right now.",
            code: "KYC_ALREADY_CLAIMED",
            claimedBy: target.kycClaimedBy,
          },
          { status: 409 }
        );
      }

      const [claimed] = await db
        .update(artisans)
        .set({
          kycStatus: "under_review",
          kycClaimedBy: actor.id,
          kycClaimedAt: now,
          updatedAt: now,
        })
        .where(eq(artisans.id, target.id))
        .returning();

      await recordKycReviewHistory({
        artisanId: target.id,
        attemptNumber: Math.max(1, target.kycSubmissionCount || 1),
        action: "claimed",
        actorUserId: actor.id,
        actorEmail: actor.email,
      });

      return NextResponse.json({
        data: { ...claimed, ninEncrypted: null, ninHash: null },
      });
    }

    // Normalize requested KYC status
    let normalizedTargetKyc: CanonicalKycStatus | undefined;
    if (typeof kycStatus === "string" && kycStatus.trim()) {
      const raw = kycStatus.trim().toLowerCase();
      if (raw === "rejected") {
        normalizedTargetKyc = "resubmission_required";
      } else if (raw === "pending") {
        normalizedTargetKyc = "pending_review";
      } else {
        normalizedTargetKyc = raw as CanonicalKycStatus;
      }
    }

    // Completeness Guard: Prevent accidentally approving an artisan with missing mandatory KYC documents
    if (normalizedTargetKyc === "verified") {
      const allowOverride =
        overrideIncomplete === true && actorScope === "super_admin";
      if (!allowOverride) {
        for (const row of previousRows) {
          const hasNin = hasArtisanNin(row) || Boolean(ninNumber);
          const hasDocs = hasArtisanKycDocs(row);
          const hasBank =
            hasArtisanBankDetails(row) ||
            Boolean(bankName && bankAccountNumber);
          if (!hasNin || !hasDocs || !hasBank) {
            return NextResponse.json(
              {
                error: `Cannot approve ${row.name}: mandatory KYC credentials (11-digit NIN, live selfie, government ID, and 10-digit NUBAN bank account) are incomplete.`,
                code: "INCOMPLETE_KYC_CANNOT_APPROVE",
              },
              { status: 400 }
            );
          }
        }
      }
    }

    const sanitizedRejectedFields: string[] = Array.isArray(kycRejectedFields)
      ? kycRejectedFields
          .map((item) => String(item).trim())
          .filter(Boolean)
      : [];

    const updateValues: Partial<typeof artisans.$inferInsert> = {
      updatedAt: now,
    };

    if (typeof name === "string" && name.trim()) updateValues.name = name.trim();
    if (typeof email === "string" && email.trim()) {
      updateValues.email = email.trim().toLowerCase();
    }
    if (typeof phone === "string" && phone.trim()) {
      updateValues.phone = phone.trim();
    }
    if (typeof trade === "string" && trade.trim()) {
      updateValues.trade = trade.trim();
    }
    if (typeof categoryId === "string") {
      updateValues.categoryId = categoryId.trim() || null;
    }
    if (typeof city === "string" && city.trim()) updateValues.city = city.trim();
    if (typeof hourlyRate === "string" && hourlyRate.trim()) {
      updateValues.hourlyRate = hourlyRate.trim();
    }
    if (
      typeof hourlyRateNumeric === "number" &&
      !Number.isNaN(hourlyRateNumeric)
    ) {
      updateValues.hourlyRateNumeric = hourlyRateNumeric;
    }
    if (typeof ninNumber === "string" && ninNumber.trim()) {
      const prepared = prepareNinStorage(ninNumber.trim());
      updateValues.ninNumber = prepared.ninMasked;
      updateValues.ninEncrypted = prepared.ninEncrypted;
      updateValues.ninHash = prepared.ninHash;
    }
    if (typeof bankName === "string") updateValues.bankName = bankName.trim();
    if (typeof bankAccountNumber === "string") {
      updateValues.bankAccountNumber = bankAccountNumber.trim();
    }

    if (normalizedTargetKyc) {
      updateValues.kycStatus = normalizedTargetKyc;
      updateValues.kycClaimedBy = null;
      updateValues.kycClaimedAt = null;

      if (normalizedTargetKyc === "verified") {
        updateValues.kycRejectionReason = null;
        updateValues.kycRejectedFields = [];
        updateValues.kycReviewedAt = now;
        updateValues.kycReviewedBy = actor.id;
        updateValues.bankVerified = true;
      } else if (
        normalizedTargetKyc === "resubmission_required" ||
        normalizedTargetKyc === "permanently_rejected" ||
        normalizedTargetKyc === "reverification_required" ||
        normalizedTargetKyc === "suspended"
      ) {
        const resolvedReason =
          (typeof kycRejectionReason === "string" &&
            kycRejectionReason.trim()) ||
          (typeof note === "string" && note.trim()) ||
          (normalizedTargetKyc === "permanently_rejected"
            ? "Your application did not meet Skilled4U Trust & Safety verification criteria."
            : normalizedTargetKyc === "reverification_required"
              ? "Please re-verify your updated identity or payout credentials before going back online."
              : "Your submitted NIN, selfie, or government ID could not be verified. Please re-upload clear documents.");
        updateValues.kycRejectionReason = resolvedReason;
        updateValues.kycRejectedFields = sanitizedRejectedFields;
        updateValues.kycReviewedAt = now;
        updateValues.kycReviewedBy = actor.id;
        updateValues.isOnline = false;
      }
    }

    if (typeof isOnline === "boolean") {
      // Even an admin cannot force an unverified artisan online
      if (isOnline && normalizedTargetKyc && normalizedTargetKyc !== "verified") {
        updateValues.isOnline = false;
      } else if (
        isOnline &&
        !normalizedTargetKyc &&
        previousRows.some((r) => !isArtisanVerified(r))
      ) {
        return NextResponse.json(
          {
            error: "Cannot set an unverified artisan online. Approve KYC first.",
            code: "KYC_NOT_VERIFIED",
          },
          { status: 400 }
        );
      } else {
        updateValues.isOnline = isOnline;
      }
    }

    const updatedRows = await db
      .update(artisans)
      .set(updateValues)
      .where(
        targetIds.length === 1
          ? eq(artisans.id, targetIds[0])
          : inArray(artisans.id, targetIds)
      )
      .returning();

    for (const updated of updatedRows) {
      const previous = previousRows.find((r) => r.id === updated.id);
      const prevCanonical = resolveCanonicalKycStatus(previous);
      const nextCanonical = resolveCanonicalKycStatus(updated);

      const [linkedUser] = await db
        .select()
        .from(userTable)
        .where(
          updated.userId
            ? or(
                eq(userTable.id, updated.userId),
                eq(userTable.email, updated.email)
              )
            : eq(userTable.email, updated.email)
        )
        .limit(1);

      if (linkedUser) {
        const isKycVerified = nextCanonical === "verified";
        const isKycRejected =
          nextCanonical === "resubmission_required" ||
          nextCanonical === "permanently_rejected";
        const isSuspended = nextCanonical === "suspended";

        await db
          .update(userTable)
          .set({
            name: updated.name,
            ...(updated.phone ? { phone: updated.phone } : {}),
            city: updated.city,
            onboardingStatus: isKycVerified
              ? "completed"
              : isKycRejected
                ? "kyc_rejected"
                : "pending_kyc",
            onboardingStep: isKycVerified ? 5 : 4,
            accountStatus: isSuspended
              ? "suspended"
              : isKycVerified
                ? "verified"
                : "pending",
            ...(isSuspended ? { banned: true } : {}),
            updatedAt: now,
          })
          .where(eq(userTable.id, linkedUser.id));

        // Immediately revoke active sessions if suspended
        if (isSuspended) {
          await db
            .delete(sessionTable)
            .where(eq(sessionTable.userId, linkedUser.id));
        }
      }

      if (normalizedTargetKyc && prevCanonical !== nextCanonical) {
        const historyAction =
          nextCanonical === "verified"
            ? "approved"
            : nextCanonical === "permanently_rejected"
              ? "permanently_rejected"
              : nextCanonical === "reverification_required"
                ? "reverification_triggered"
                : nextCanonical === "suspended"
                  ? "suspended"
                  : "resubmission_required";

        await recordKycReviewHistory({
          artisanId: updated.id,
          attemptNumber: Math.max(1, updated.kycSubmissionCount || 1),
          action: historyAction,
          actorUserId: actor.id,
          actorEmail: actor.email,
          rejectedFields: updated.kycRejectedFields || [],
          reason: updated.kycRejectionReason || null,
          internalNotes:
            typeof internalNotes === "string" ? internalNotes.trim() : null,
        });

        await recordAdminAudit({
          actorId: actor.id,
          actorEmail: actor.email,
          action:
            nextCanonical === "verified"
              ? "verify_artisan"
              : nextCanonical === "suspended"
                ? "suspend_user"
                : "reject_artisan",
          targetUserId: linkedUser?.id || updated.userId || null,
          targetUserEmail: updated.email,
          targetRole: "artisan",
          details: {
            artisanId: updated.id,
            previousKycStatus: prevCanonical,
            nextKycStatus: nextCanonical,
            rejectedFields: updated.kycRejectedFields || [],
            reason: updated.kycRejectionReason || null,
            overrideIncomplete: Boolean(overrideIncomplete),
          },
        });

        await notifyArtisanOfKycDecision({
          artisan: updated,
          userId: linkedUser?.id || updated.userId,
          nextStatus: nextCanonical,
          rejectedFields: updated.kycRejectedFields || [],
          reason: updated.kycRejectionReason || null,
        });
      }
    }

    const sanitizedUpdated = updatedRows.map((r) => ({
      ...r,
      kycStatus: resolveCanonicalKycStatus(r),
      ninEncrypted: null,
      ninHash: null,
    }));

    return NextResponse.json({
      data: targetIds.length === 1 ? sanitizedUpdated[0] : sanitizedUpdated,
    });
  } catch (error) {
    console.error("PATCH /api/v1/artisans error:", error);
    return NextResponse.json(
      { error: "Failed to update artisan" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const adminGuard = await requireAdmin(req, ["super_admin"]);
    if (!adminGuard.ok) return adminGuard.response;

    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    const idsParam = searchParams.get("ids");
    const targetIds = idsParam
      ? idsParam
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : id
        ? [id]
        : [];

    if (targetIds.length === 0) {
      return NextResponse.json(
        { error: "Artisan id or ids is required" },
        { status: 400 }
      );
    }

    await db
      .delete(artisans)
      .where(
        targetIds.length === 1
          ? eq(artisans.id, targetIds[0])
          : inArray(artisans.id, targetIds)
      );
    return NextResponse.json({ success: true, deletedCount: targetIds.length });
  } catch (error) {
    console.error("DELETE /api/v1/artisans error:", error);
    return NextResponse.json(
      { error: "Failed to delete artisan" },
      { status: 500 }
    );
  }
}
