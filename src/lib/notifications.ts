import crypto from "node:crypto";
import { and, eq, inArray, ne } from "drizzle-orm";
import { db } from "@/db";
import {
  kycReviewHistory,
  notifications,
  pushTokens,
  user as userTable,
  type ArtisanRow,
} from "@/db/schema";
import {
  formatRejectedFieldLabels,
  type CanonicalKycStatus,
} from "@/lib/kyc-lifecycle";
import {
  sendAdminNewKycSubmissionEmail,
  sendArtisanApplicationReceivedEmail,
  sendArtisanKycStatusEmail,
} from "@/lib/resend";

export interface CreateNotificationInput {
  recipientUserId: string;
  recipientRole: "admin" | "artisan" | "client";
  type: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
}

export async function createNotification(input: CreateNotificationInput) {
  const id = `ntf_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const [created] = await db
    .insert(notifications)
    .values({
      id,
      recipientUserId: input.recipientUserId,
      recipientRole: input.recipientRole,
      type: input.type,
      title: input.title,
      body: input.body,
      data: input.data || {},
      isRead: false,
    })
    .returning();
  return created;
}

export async function recordKycReviewHistory(params: {
  artisanId: string;
  attemptNumber: number;
  action:
    | "submitted"
    | "resubmitted"
    | "claimed"
    | "approved"
    | "resubmission_required"
    | "permanently_rejected"
    | "reverification_triggered"
    | "suspended"
    | "reinstated";
  actorUserId?: string | null;
  actorEmail?: string | null;
  rejectedFields?: string[];
  reason?: string | null;
  internalNotes?: string | null;
}) {
  const id = `krh_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  try {
    await db.insert(kycReviewHistory).values({
      id,
      artisanId: params.artisanId,
      attemptNumber: Math.max(1, params.attemptNumber || 1),
      action: params.action,
      actorUserId: params.actorUserId || null,
      actorEmail: params.actorEmail || null,
      rejectedFields: params.rejectedFields || [],
      reason: params.reason || null,
      internalNotes: params.internalNotes || null,
    });
  } catch (err) {
    console.error("Failed to record kyc_review_history:", err);
  }
}

/**
 * Sends Expo Push Notifications to all active mobile push tokens registered for a user.
 * Uses Expo's Push API directly via native fetch (no external SDK required).
 */
export async function sendExpoPushToUser(params: {
  userId: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
}) {
  try {
    const tokens = await db
      .select()
      .from(pushTokens)
      .where(eq(pushTokens.userId, params.userId));

    const validTokens = tokens
      .map((t) => t.token)
      .filter(
        (tok) =>
          tok.startsWith("ExponentPushToken[") ||
          tok.startsWith("ExpoPushToken[")
      );

    if (validTokens.length === 0) return { sent: 0 };

    const messages = validTokens.map((to) => ({
      to,
      sound: "default",
      channelId: "kyc-updates",
      title: params.title,
      body: params.body,
      data: params.data || {},
      priority: "high",
    }));

    const res = await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Accept-encoding": "gzip, deflate",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(messages),
    });

    if (!res.ok) {
      console.error("Expo push API returned non-OK status:", res.status);
      return { sent: 0 };
    }

    return { sent: validTokens.length };
  } catch (err) {
    console.error("Failed to dispatch Expo push notification:", err);
    return { sent: 0 };
  }
}

/**
 * Notifies all active `super_admin` and `kyc_moderator` administrators (in-app + Resend email)
 * AND sends an application-received confirmation email + in-app notification to the artisan.
 */
export async function notifyAdminsOfKycSubmission(params: {
  artisan: ArtisanRow;
  isResubmission: boolean;
  attemptNumber: number;
}) {
  const { artisan, isResubmission, attemptNumber } = params;
  const type = isResubmission ? "kyc_resubmitted" : "kyc_submitted";
  const title = isResubmission
    ? `KYC Re-submitted (#${attemptNumber}): ${artisan.name}`
    : `New Artisan Application: ${artisan.name}`;
  const body = `${artisan.name} (${artisan.trade || "Skilled Pro"} · ${artisan.city}) ${
    isResubmission
      ? "updated their verification documents and is ready for re-review."
      : "submitted their NIN, government ID, selfie, and bank details for KYC approval."
  }`;

  try {
    const reviewerAdmins = await db
      .select()
      .from(userTable)
      .where(
        and(
          eq(userTable.role, "admin"),
          ne(userTable.accountStatus, "suspended"),
          inArray(userTable.adminScope, ["super_admin", "kyc_moderator"])
        )
      );

    // Fallback to all active admins if adminScope was null on seeded admin rows
    const targetAdmins =
      reviewerAdmins.length > 0
        ? reviewerAdmins
        : await db
            .select()
            .from(userTable)
            .where(
              and(
                eq(userTable.role, "admin"),
                ne(userTable.accountStatus, "suspended")
              )
            );

    await Promise.allSettled(
      targetAdmins.map(async (adminUser) => {
        if (adminUser.banned) return;

        await createNotification({
          recipientUserId: adminUser.id,
          recipientRole: "admin",
          type,
          title,
          body,
          data: {
            artisanId: artisan.id,
            artisanName: artisan.name,
            trade: artisan.trade,
            city: artisan.city,
            attemptNumber,
            isResubmission,
            route: `/admin/artisans?review=${encodeURIComponent(artisan.id)}`,
          },
        });

        await sendAdminNewKycSubmissionEmail({
          to: adminUser.email,
          adminName: adminUser.name,
          artisanId: artisan.id,
          artisanName: artisan.name,
          artisanEmail: artisan.email,
          artisanPhone: artisan.phone,
          trade: artisan.trade || "Skilled Specialist",
          city: artisan.city,
          isResubmission,
          attemptNumber,
        });
      })
    );
  } catch (err) {
    console.error("Failed to notify admins of KYC submission:", err);
  }

  // Also confirm receipt to the artisan via in-app notification + email
  try {
    if (artisan.userId) {
      await createNotification({
        recipientUserId: artisan.userId,
        recipientRole: "artisan",
        type: "kyc_received",
        title: isResubmission
          ? "Updated Documents Received"
          : "Application Submitted for Review",
        body: "Our Trust & Safety team is reviewing your identity and payout details. Reviews usually complete within 24 hours.",
        data: {
          artisanId: artisan.id,
          kycStatus: "pending_review",
          route: "/artisan-status",
        },
      });
    }

    await sendArtisanApplicationReceivedEmail({
      to: artisan.email,
      name: artisan.name,
      trade: artisan.trade || "Skilled Specialist",
      city: artisan.city,
      isResubmission,
      attemptNumber,
    });
  } catch (err) {
    console.error("Failed to send artisan KYC receipt notification:", err);
  }
}

/**
 * Notifies an artisan across all channels (in-app DB notification, Resend email, and Expo Push)
 * whenever an Admin approves, requests fixes, permanently rejects, or triggers re-verification.
 */
export async function notifyArtisanOfKycDecision(params: {
  artisan: ArtisanRow;
  userId?: string | null;
  nextStatus: CanonicalKycStatus;
  rejectedFields?: string[];
  reason?: string | null;
}) {
  const { artisan, nextStatus, rejectedFields = [], reason } = params;
  const recipientUserId = params.userId || artisan.userId;
  const fieldLabels = formatRejectedFieldLabels(rejectedFields);

  let notifType = "kyc_update";
  let title = "KYC Verification Update";
  let body = "Your Skilled4U Artisan verification status has been updated.";
  let route = "/artisan-status";

  if (nextStatus === "verified") {
    notifType = "kyc_approved";
    title = "You're Approved! Ready to Go Online";
    body = `Congratulations ${artisan.name}! Your KYC verification is complete. Go online now to receive verified jobs and 90% escrow payouts.`;
    route = "/(tabs)?role=artisan";
  } else if (nextStatus === "resubmission_required") {
    notifType = "kyc_resubmission_required";
    title = "Action Needed on Your Application";
    body =
      fieldLabels.length > 0
        ? `Please update: ${fieldLabels.join(", ")}. ${reason || ""}`.trim()
        : reason ||
          "Please update your verification documents so we can activate your account.";
    route = "/artisan-kyc";
  } else if (nextStatus === "permanently_rejected") {
    notifType = "kyc_rejected";
    title = "Artisan Application Declined";
    body =
      reason ||
      "We were unable to approve your Artisan Pro application. Contact Skilled4U Trust & Safety for details.";
    route = "/artisan-status";
  } else if (nextStatus === "reverification_required") {
    notifType = "kyc_reverification_required";
    title = "Re-Verification Required";
    body =
      reason ||
      "Your online dispatch status is paused until we verify recent changes to your account details.";
    route = "/artisan-status";
  }

  if (recipientUserId) {
    try {
      await createNotification({
        recipientUserId,
        recipientRole: "artisan",
        type: notifType,
        title,
        body,
        data: {
          artisanId: artisan.id,
          kycStatus: nextStatus,
          rejectedFields,
          reason: reason || null,
          route,
        },
      });
    } catch (err) {
      console.error("Failed to create artisan KYC decision notification:", err);
    }

    await sendExpoPushToUser({
      userId: recipientUserId,
      title,
      body,
      data: {
        type: notifType,
        kycStatus: nextStatus,
        route,
      },
    });
  }

  try {
    await sendArtisanKycStatusEmail({
      to: artisan.email,
      name: artisan.name,
      trade: artisan.trade || "Skilled Specialist",
      kycStatus: nextStatus,
      note: reason || undefined,
      rejectedFields: fieldLabels,
    });
  } catch (err) {
    console.error("Failed to send artisan KYC status email:", err);
  }
}
