import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { chatMessages, chatParticipants } from "@/db/schema";
import { protectMutationApi } from "@/lib/arcjet";
import { normalizeUserRole, requireAuth } from "@/lib/auth-guard";
import {
  canUserAccessConversation,
  emitChatEvent,
  ensureChatParticipant,
  getConversationById,
  type ChatRole,
} from "@/lib/chat-realtime";

export async function PATCH(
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
        { error: "Forbidden: You cannot update this conversation." },
        { status: 403 }
      );
    }

    const now = new Date();
    const [latestMsg] = await db
      .select({ id: chatMessages.id })
      .from(chatMessages)
      .where(eq(chatMessages.conversationId, conversationId))
      .orderBy(desc(chatMessages.createdAt))
      .limit(1);

    await ensureChatParticipant({
      conversationId,
      userId: caller.id,
      role: callerRole,
    });

    await db
      .update(chatParticipants)
      .set({
        unreadCount: 0,
        lastReadMessageId: latestMsg?.id ?? null,
        lastReadAt: now,
      })
      .where(
        and(
          eq(chatParticipants.conversationId, conversationId),
          eq(chatParticipants.userId, caller.id)
        )
      );

    const parts = await db
      .select({ userId: chatParticipants.userId })
      .from(chatParticipants)
      .where(eq(chatParticipants.conversationId, conversationId));

    emitChatEvent({
      type: "conversation.read",
      conversationId,
      userId: caller.id,
      lastReadMessageId: latestMsg?.id ?? null,
      lastReadAt: now.toISOString(),
      recipientUserIds: parts
        .map((p) => p.userId)
        .filter((uid) => uid !== caller.id),
    });

    return NextResponse.json({
      data: {
        conversationId,
        lastReadMessageId: latestMsg?.id ?? null,
        lastReadAt: now.toISOString(),
      },
    });
  } catch (error) {
    console.error("PATCH /api/v1/chat/conversations/[id]/read error:", error);
    return NextResponse.json(
      { error: "Failed to mark conversation as read" },
      { status: 500 }
    );
  }
}
