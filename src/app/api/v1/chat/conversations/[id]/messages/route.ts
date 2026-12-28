import crypto from "node:crypto";
import { NextRequest, NextResponse, after, connection } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  chatConversations,
  chatMessages,
  chatParticipants,
  user as userTable,
} from "@/db/schema";
import { protectMutationApi } from "@/lib/arcjet";
import { normalizeUserRole, requireAuth } from "@/lib/auth-guard";
import {
  canUserAccessConversation,
  emitChatEvent,
  ensureChatParticipant,
  getConversationById,
  hydrateConversationsForUser,
  incrementUnreadForOtherParticipants,
  listMessagesForConversation,
  serializeChatMessage,
  type ChatRole,
} from "@/lib/chat-realtime";
import { externalizeIfDataUri } from "@/lib/kyc-storage";
import { notifyChatMessageRecipients } from "@/lib/notifications";

const sendMessageSchema = z
  .object({
    body: z.string().trim().max(4000).optional().default(""),
    messageType: z.enum(["text", "image", "system"]).optional().default("text"),
    attachmentUrl: z.string().trim().max(8_000_000).nullable().optional(),
    clientTempId: z.string().trim().max(120).nullable().optional(),
  })
  .refine(
    (val) => Boolean(val.body.trim()) || Boolean(val.attachmentUrl?.trim()),
    { message: "Message text or attachment is required" }
  );

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await connection();
  } catch {
    // Ignore outside Next.js request store
  }

  try {
    const authGuard = await requireAuth(req);
    if (!authGuard.ok) return authGuard.response;

    const { id } = await context.params;
    const conv = await getConversationById(id);
    if (!conv) {
      return NextResponse.json(
        { error: "Conversation not found" },
        { status: 404 }
      );
    }

    const allowed = await canUserAccessConversation(authGuard.auth.user, conv);
    if (!allowed) {
      return NextResponse.json(
        { error: "Forbidden: You cannot view this conversation." },
        { status: 403 }
      );
    }

    const url = new URL(req.url);
    const afterParam = url.searchParams.get("after");
    const limitParam = Number(url.searchParams.get("limit") || 80);

    const [result, hydrated] = await Promise.all([
      listMessagesForConversation(id, authGuard.auth.user.id, {
        after: afterParam,
        limit: Number.isFinite(limitParam) ? limitParam : 80,
      }),
      hydrateConversationsForUser(authGuard.auth.user, [conv]),
    ]);

    return NextResponse.json({
      data: result.messages,
      conversation: hydrated.conversations[0] ?? null,
      counterpartyLastReadAt: result.counterpartyLastReadAt,
    });
  } catch (error) {
    console.error("GET /api/v1/chat/conversations/[id]/messages error:", error);
    return NextResponse.json(
      { error: "Failed to load chat messages" },
      { status: 500 }
    );
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const authGuard = await requireAuth(req);
    if (!authGuard.ok) return authGuard.response;

    const { id: conversationId } = await context.params;
    const conv = await getConversationById(conversationId);
    if (!conv) {
      return NextResponse.json(
        { error: "Conversation not found" },
        { status: 404 }
      );
    }

    const caller = authGuard.auth.user;
    const callerRole: ChatRole = normalizeUserRole(caller.role);

    const allowed = await canUserAccessConversation(caller, conv);
    if (!allowed) {
      return NextResponse.json(
        { error: "Forbidden: You cannot send messages in this conversation." },
        { status: 403 }
      );
    }

    const rawBody = await req.json().catch(() => ({}));
    const parsed = sendMessageSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid message payload" },
        { status: 400 }
      );
    }

    const input = parsed.data;

    // Deduplicate optimistic retries via clientTempId
    if (input.clientTempId) {
      const [dup] = await db
        .select()
        .from(chatMessages)
        .where(
          and(
            eq(chatMessages.conversationId, conversationId),
            eq(chatMessages.senderUserId, caller.id),
            eq(chatMessages.clientTempId, input.clientTempId)
          )
        )
        .limit(1);

      if (dup) {
        return NextResponse.json({ data: serializeChatMessage(dup) });
      }
    }

    // Externalize base64 image attachments if sent inline
    let resolvedAttachmentUrl: string | null = null;
    if (input.attachmentUrl) {
      const ext = await externalizeIfDataUri({
        value: input.attachmentUrl,
        ownerUserId: caller.id,
        documentType: "chat_attachment",
      });
      if (!ext.ok) {
        return NextResponse.json({ error: ext.error }, { status: ext.status });
      }
      resolvedAttachmentUrl = ext.url;
    }

    const resolvedType =
      resolvedAttachmentUrl && !input.body.trim()
        ? "image"
        : input.messageType === "system" && callerRole === "admin"
          ? "system"
          : resolvedAttachmentUrl
            ? "image"
            : "text";

    const msgId = `msg_${Date.now()}_${crypto.randomBytes(5).toString("hex")}`;
    const now = new Date();
    const senderName =
      caller.name?.trim() ||
      (callerRole === "admin"
        ? "Skilled4U Support"
        : callerRole === "artisan"
          ? "Skilled4U Pro"
          : "Skilled4U Client");

    const [created] = await db
      .insert(chatMessages)
      .values({
        id: msgId,
        conversationId,
        senderUserId: caller.id,
        senderName,
        senderRole: callerRole,
        body: input.body.trim(),
        messageType: resolvedType,
        attachmentUrl: resolvedAttachmentUrl,
        clientTempId: input.clientTempId ?? null,
        createdAt: now,
      })
      .returning();

    const previewText =
      input.body.trim() || (resolvedAttachmentUrl ? "📷 Photo attachment" : "");

    // Ensure sender is a participant with read state up to this message
    await ensureChatParticipant({
      conversationId,
      userId: caller.id,
      role: callerRole,
    });

    await Promise.all([
      db
        .update(chatConversations)
        .set({
          lastMessageText: previewText.slice(0, 240),
          lastMessageSenderId: caller.id,
          lastMessageAt: now,
          updatedAt: now,
          ...(callerRole === "admin" && !conv.assignedAdminId
            ? { assignedAdminId: caller.id }
            : {}),
        })
        .where(eq(chatConversations.id, conversationId)),
      db
        .update(chatParticipants)
        .set({
          unreadCount: 0,
          lastReadMessageId: created.id,
          lastReadAt: now,
        })
        .where(
          and(
            eq(chatParticipants.conversationId, conversationId),
            eq(chatParticipants.userId, caller.id)
          )
        ),
    ]);

    // If a non-admin sends in a support thread, make sure active admins are attached
    if (conv.type === "support" && callerRole !== "admin") {
      const activeAdmins = await db
        .select({ id: userTable.id })
        .from(userTable)
        .where(eq(userTable.role, "admin"))
        .limit(12);
      await Promise.all(
        activeAdmins.map((adm) =>
          ensureChatParticipant({
            conversationId,
            userId: adm.id,
            role: "admin",
          })
        )
      );
    }

    const otherParticipants = await incrementUnreadForOtherParticipants(
      conversationId,
      caller.id
    );
    const recipientUserIds = otherParticipants.map((p) => p.userId);
    const notifyAdmins = conv.type === "support" || callerRole !== "admin";

    const dto = serializeChatMessage(created);

    // Emit immediate real-time SSE events on the local instance
    emitChatEvent({
      type: "message.created",
      conversationId,
      message: dto,
      recipientUserIds,
      notifyAdmins,
    });
    emitChatEvent({
      type: "conversation.updated",
      conversationId,
      lastMessageText: previewText.slice(0, 240),
      lastMessageAt: dto.createdAt,
      lastMessageSenderId: caller.id,
      recipientUserIds,
      notifyAdmins,
    });

    // Dispatch in-app & Expo Push notifications asynchronously after response
    const dispatchNotifications = async () => {
      await notifyChatMessageRecipients({
        conversationId,
        conversationTitle: conv.title,
        senderUserId: caller.id,
        senderName,
        senderRole: callerRole,
        messagePreview: previewText,
        recipients: otherParticipants,
      });
    };

    try {
      after(dispatchNotifications);
    } catch {
      void dispatchNotifications().catch((err) =>
        console.error("Chat push dispatch failed:", err)
      );
    }

    return NextResponse.json({ data: dto }, { status: 201 });
  } catch (error) {
    console.error("POST /api/v1/chat/conversations/[id]/messages error:", error);
    return NextResponse.json(
      { error: "Failed to send chat message" },
      { status: 500 }
    );
  }
}
