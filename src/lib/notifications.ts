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

/**
 * Notifies an artisan (in-app DB notification + Expo Push) when a customer submits a verified review.
 */
export async function notifyArtisanOfNewReview(params: {
  artisanUserId: string | null | undefined;
  artisanId: string;
  reviewId: string;
  clientName: string;
  serviceTitle: string;
  rating: number;
  comment: string;
}) {
  if (!params.artisanUserId) return;

  const stars = `${params.rating}★`;
  const title = `New ${stars} Review from ${params.clientName}`;
  const snippet = params.comment.trim()
    ? ` "${params.comment.trim().slice(0, 90)}${params.comment.trim().length > 90 ? "…" : ""}"`
    : "";
  const body = `Rated your ${params.serviceTitle} job ${stars}.${snippet}`;

  try {
    await createNotification({
      recipientUserId: params.artisanUserId,
      recipientRole: "artisan",
      type: "new_review",
      title,
      body,
      data: {
        reviewId: params.reviewId,
        artisanId: params.artisanId,
        rating: params.rating,
        route: "/reviews",
      },
    });
  } catch (err) {
    console.error("Failed to create artisan review notification:", err);
  }

  await sendExpoPushToUser({
    userId: params.artisanUserId,
    title,
    body,
    data: {
      type: "new_review",
      reviewId: params.reviewId,
      route: "/reviews",
    },
  });
}

/**
 * Notifies a customer (in-app DB notification + Expo Push) when an artisan replies to their review.
 */
export async function notifyClientOfReviewReply(params: {
  clientUserId: string | null | undefined;
  reviewId: string;
  artisanName: string;
  serviceTitle: string;
  reply: string;
}) {
  if (!params.clientUserId) return;

  const title = `${params.artisanName} replied to your review`;
  const body = `"${params.reply.trim().slice(0, 110)}${params.reply.trim().length > 110 ? "…" : ""}"`;

  try {
    await createNotification({
      recipientUserId: params.clientUserId,
      recipientRole: "client",
      type: "review_reply",
      title,
      body,
      data: {
        reviewId: params.reviewId,
        serviceTitle: params.serviceTitle,
        route: "/reviews",
      },
    });
  } catch (err) {
    console.error("Failed to create client review reply notification:", err);
  }

  await sendExpoPushToUser({
    userId: params.clientUserId,
    title,
    body,
    data: {
      type: "review_reply",
      reviewId: params.reviewId,
      route: "/reviews",
    },
  });
}

/**
 * Notifies chat recipients (in-app notification + Expo Push for mobile users)
 * whenever a new real-time chat message is sent.
 */
export async function notifyChatMessageRecipients(params: {
  conversationId: string;
  conversationTitle: string;
  senderUserId: string;
  senderName: string;
  senderRole: "client" | "artisan" | "admin" | "system";
  messagePreview: string;
  recipients: Array<{
    userId: string;
    role: "client" | "artisan" | "admin";
  }>;
}) {
  const uniqueRecipients = params.recipients.filter(
    (r) => r.userId && r.userId !== params.senderUserId
  );
  if (uniqueRecipients.length === 0) return;

  const snippet = params.messagePreview.trim().slice(0, 110);
  const title =
    params.senderRole === "admin"
      ? `Skilled4U Support · ${params.senderName}`
      : `New message from ${params.senderName}`;
  const body = snippet || "Sent an attachment";

  await Promise.allSettled(
    uniqueRecipients.map(async (recipient) => {
      const route =
        recipient.role === "admin"
          ? `/admin/chat?conversationId=${encodeURIComponent(params.conversationId)}`
          : `/chat/${encodeURIComponent(params.conversationId)}`;

      try {
        await createNotification({
          recipientUserId: recipient.userId,
          recipientRole: recipient.role,
          type: "chat_message",
          title,
          body,
          data: {
            conversationId: params.conversationId,
            conversationTitle: params.conversationTitle,
            senderName: params.senderName,
            senderRole: params.senderRole,
            route,
          },
        });
      } catch (err) {
        console.error("Failed to create chat notification:", err);
      }

      if (recipient.role !== "admin") {
        await sendExpoPushToUser({
          userId: recipient.userId,
          title,
          body,
          data: {
            type: "chat_message",
            conversationId: params.conversationId,
            route,
          },
        });
      }
    })
  );
}

export type BookingNotificationEvent =
  | "created"
  | "accepted"
  | "en_route"
  | "arrived"
  | "in_progress"
  | "completed"
  | "cancelled"
  | "expired"
  | "disputed"
  | "late_payment_refund";

/**
 * Dispatches in-app DB + Expo Push notifications for booking lifecycle transitions
 * to the relevant counterparty (client and/or artisan).
 */
export async function notifyBookingLifecycleEvent(params: {
  event: BookingNotificationEvent;
  bookingId: string;
  bookingCode: string;
  serviceTitle: string;
  clientUserId: string | null | undefined;
  clientName: string;
  artisanUserId: string | null | undefined;
  artisanName: string;
  amount: number;
  reason?: string | null;
}) {
  const formattedAmount = `₦${Math.round(params.amount || 0).toLocaleString()}`;
  const jobs: Array<{
    userId: string;
    role: "client" | "artisan";
    type: string;
    title: string;
    body: string;
    route: string;
  }> = [];

  if (params.event === "created") {
    if (params.artisanUserId) {
      jobs.push({
        userId: params.artisanUserId,
        role: "artisan",
        type: "booking_new_request",
        title: `New Booking Request (${params.bookingCode})`,
        body: `${params.clientName} booked "${params.serviceTitle}" (${formattedAmount}). Review and accept now.`,
        route: "/(tabs)/jobs",
      });
    }
    if (params.clientUserId) {
      jobs.push({
        userId: params.clientUserId,
        role: "client",
        type: "booking_created",
        title: `Booking Sent to ${params.artisanName}`,
        body: `${params.serviceTitle} (${formattedAmount}) is reserved while ${params.artisanName} confirms.`,
        route: `/booking-tracking/${encodeURIComponent(params.bookingId)}`,
      });
    }
  } else if (params.event === "accepted" && params.clientUserId) {
    jobs.push({
      userId: params.clientUserId,
      role: "client",
      type: "booking_accepted",
      title: `${params.artisanName} Accepted Your Booking!`,
      body: `Your ${params.serviceTitle} booking (${params.bookingCode}) is confirmed.`,
      route: `/booking-tracking/${encodeURIComponent(params.bookingId)}`,
    });
  } else if (params.event === "en_route" && params.clientUserId) {
    jobs.push({
      userId: params.clientUserId,
      role: "client",
      type: "booking_en_route",
      title: `${params.artisanName} Is On the Way`,
      body: `Heading to your location for ${params.serviceTitle}. Keep your Handshake PIN ready.`,
      route: `/booking-tracking/${encodeURIComponent(params.bookingId)}`,
    });
  } else if (params.event === "arrived" && params.clientUserId) {
    jobs.push({
      userId: params.clientUserId,
      role: "client",
      type: "booking_arrived",
      title: `${params.artisanName} Has Arrived`,
      body: `Meet your artisan for ${params.serviceTitle}. Share your Handshake PIN only after work is completed.`,
      route: `/booking-tracking/${encodeURIComponent(params.bookingId)}`,
    });
  } else if (params.event === "in_progress" && params.clientUserId) {
    jobs.push({
      userId: params.clientUserId,
      role: "client",
      type: "booking_in_progress",
      title: `Work Started on ${params.serviceTitle}`,
      body: `${params.artisanName} has started your service job (${params.bookingCode}).`,
      route: `/booking-tracking/${encodeURIComponent(params.bookingId)}`,
    });
  } else if (params.event === "completed") {
    if (params.clientUserId) {
      jobs.push({
        userId: params.clientUserId,
        role: "client",
        type: "booking_completed",
        title: `Job Completed (${params.bookingCode})`,
        body: `${params.serviceTitle} with ${params.artisanName} is complete. Rate your experience and release escrow.`,
        route: `/booking/rate?bookingId=${encodeURIComponent(params.bookingId)}`,
      });
    }
    if (params.artisanUserId) {
      jobs.push({
        userId: params.artisanUserId,
        role: "artisan",
        type: "booking_completed",
        title: `Job Completed (${params.bookingCode})`,
        body: `${params.serviceTitle} for ${params.clientName} has been marked completed.`,
        route: "/(tabs)/jobs",
      });
    }
  } else if (params.event === "cancelled" || params.event === "expired") {
    const label = params.event === "expired" ? "Expired" : "Cancelled";
    const suffix = params.reason ? ` Reason: ${params.reason}` : "";
    if (params.clientUserId) {
      jobs.push({
        userId: params.clientUserId,
        role: "client",
        type: `booking_${params.event}`,
        title: `Booking ${label} (${params.bookingCode})`,
        body: `${params.serviceTitle} with ${params.artisanName} was ${label.toLowerCase()}.${suffix}`,
        route: "/(tabs)/jobs",
      });
    }
    if (params.artisanUserId) {
      jobs.push({
        userId: params.artisanUserId,
        role: "artisan",
        type: `booking_${params.event}`,
        title: `Booking ${label} (${params.bookingCode})`,
        body: `${params.serviceTitle} for ${params.clientName} was ${label.toLowerCase()}.${suffix}`,
        route: "/(tabs)/jobs",
      });
    }
  } else if (params.event === "disputed") {
    if (params.clientUserId) {
      jobs.push({
        userId: params.clientUserId,
        role: "client",
        type: "booking_disputed",
        title: `Dispute Opened (${params.bookingCode})`,
        body: `Escrow funds are frozen while Skilled4U Trust & Safety reviews your case.`,
        route: "/(tabs)/support",
      });
    }
    if (params.artisanUserId) {
      jobs.push({
        userId: params.artisanUserId,
        role: "artisan",
        type: "booking_disputed",
        title: `Dispute Opened (${params.bookingCode})`,
        body: `Escrow payout is paused for ${params.serviceTitle} pending admin review.`,
        route: "/(tabs)/support",
      });
    }
  } else if (params.event === "late_payment_refund" && params.clientUserId) {
    jobs.push({
      userId: params.clientUserId,
      role: "client",
      type: "payment_refund_initiated",
      title: `Late Payment Refund Initiated (${params.bookingCode})`,
      body: `Your payment of ${formattedAmount} arrived after the booking closed. A refund has been queued automatically.`,
      route: "/(tabs)/market",
    });
  }

  await Promise.allSettled(
    jobs.map(async (job) => {
      try {
        await createNotification({
          recipientUserId: job.userId,
          recipientRole: job.role,
          type: job.type,
          title: job.title,
          body: job.body,
          data: {
            bookingId: params.bookingId,
            bookingCode: params.bookingCode,
            route: job.route,
          },
        });
      } catch (err) {
        console.error(`Failed to create booking notification (${job.type}):`, err);
      }

      await sendExpoPushToUser({
        userId: job.userId,
        title: job.title,
        body: job.body,
        data: {
          type: job.type,
          bookingId: params.bookingId,
          route: job.route,
        },
      });
    })
  );
}
