import { NextRequest, NextResponse, connection } from "next/server";
import { and, asc, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { chatMessages, chatParticipants } from "@/db/schema";
import { normalizeUserRole, requireAuth } from "@/lib/auth-guard";
import {
  canUserAccessConversation,
  getConversationById,
  listConversationsForUser,
  serializeChatMessage,
  subscribeChatEvents,
  type ChatRealtimeEvent,
} from "@/lib/chat-realtime";

// Fluid Compute Node.js long-lived SSE stream (Hobby supports up to 300s).
export const maxDuration = 300;

const DB_SYNC_INTERVAL_MS = 1500;
const HEARTBEAT_INTERVAL_MS = 15000;
const STREAM_MAX_LIFETIME_MS = 240_000;

export async function GET(req: NextRequest) {
  try {
    await connection();
  } catch {
    // Ignore outside Next.js request store
  }

  const authGuard = await requireAuth(req);
  if (!authGuard.ok) return authGuard.response;

  const caller = authGuard.auth.user;
  const callerRole = normalizeUserRole(caller.role);
  const url = new URL(req.url);
  const conversationId = url.searchParams.get("conversationId")?.trim() || null;
  const afterParam =
    url.searchParams.get("after") || req.headers.get("last-event-id") || null;

  if (conversationId) {
    const conv = await getConversationById(conversationId);
    if (!conv) {
      return NextResponse.json(
        { error: "Conversation not found" },
        { status: 404 }
      );
    }
    const allowed = await canUserAccessConversation(caller, conv);
    if (!allowed) {
      return NextResponse.json(
        { error: "Forbidden: You cannot stream this conversation." },
        { status: 403 }
      );
    }
  }

  const encoder = new TextEncoder();
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const seenMessageIds = new Set<string>();
      let cursorDate =
        afterParam && !Number.isNaN(Date.parse(afterParam))
          ? new Date(afterParam)
          : new Date();
      let lastReadWatermark = "";
      let lastInboxDigest = "";

      const sendFrame = (eventName: string, payload: unknown, id?: string) => {
        if (closed) return;
        try {
          let frame = "";
          if (id) frame += `id: ${id}\n`;
          frame += `event: ${eventName}\n`;
          frame += `data: ${JSON.stringify(payload)}\n\n`;
          controller.enqueue(encoder.encode(frame));
        } catch {
          cleanup();
        }
      };

      const sendComment = (comment: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`: ${comment}\n\n`));
        } catch {
          cleanup();
        }
      };

      // 1. Subscribe to instant in-process pub/sub events
      const unsubscribe = subscribeChatEvents((event: ChatRealtimeEvent) => {
        if (closed) return;

        if (conversationId) {
          if (event.conversationId !== conversationId) return;

          if (event.type === "message.created") {
            if (seenMessageIds.has(event.message.id)) return;
            seenMessageIds.add(event.message.id);
            const msgDate = new Date(event.message.createdAt);
            if (msgDate > cursorDate) cursorDate = msgDate;
            sendFrame("message.created", event.message, event.message.createdAt);
          } else if (
            event.type === "conversation.read" &&
            event.userId !== caller.id
          ) {
            if (event.lastReadAt !== lastReadWatermark) {
              lastReadWatermark = event.lastReadAt;
              sendFrame("conversation.read", {
                conversationId: event.conversationId,
                userId: event.userId,
                lastReadMessageId: event.lastReadMessageId,
                lastReadAt: event.lastReadAt,
              });
            }
          }
          return;
        }

        // Inbox-wide stream
        const isTargeted =
          event.recipientUserIds.includes(caller.id) ||
          (callerRole === "admin" &&
            "notifyAdmins" in event &&
            event.notifyAdmins);

        const isSender =
          (event.type === "message.created" &&
            event.message.senderUserId === caller.id) ||
          (event.type === "conversation.updated" &&
            event.lastMessageSenderId === caller.id);

        if (!isTargeted && !isSender) return;

        if (event.type === "conversation.updated") {
          sendFrame("conversation.updated", {
            conversationId: event.conversationId,
            lastMessageText: event.lastMessageText,
            lastMessageAt: event.lastMessageAt,
            lastMessageSenderId: event.lastMessageSenderId,
          });
        } else if (event.type === "message.created") {
          sendFrame(
            "inbox.message",
            {
              conversationId: event.conversationId,
              message: event.message,
            },
            event.message.createdAt
          );
        }
      });

      // 2. Lightweight Neon DB cursor catch-up for multi-instance Vercel parity
      let syncRunning = false;
      const runDbSync = async () => {
        if (closed || syncRunning) return;
        syncRunning = true;
        try {
          if (conversationId) {
            const [newRows, participants] = await Promise.all([
              db
                .select()
                .from(chatMessages)
                .where(
                  and(
                    eq(chatMessages.conversationId, conversationId),
                    gt(chatMessages.createdAt, cursorDate)
                  )
                )
                .orderBy(asc(chatMessages.createdAt))
                .limit(50),
              db
                .select({
                  userId: chatParticipants.userId,
                  lastReadMessageId: chatParticipants.lastReadMessageId,
                  lastReadAt: chatParticipants.lastReadAt,
                })
                .from(chatParticipants)
                .where(eq(chatParticipants.conversationId, conversationId)),
            ]);

            for (const row of newRows) {
              if (seenMessageIds.has(row.id)) continue;
              seenMessageIds.add(row.id);
              if (row.createdAt > cursorDate) cursorDate = row.createdAt;
              const dto = serializeChatMessage(row);
              sendFrame("message.created", dto, dto.createdAt);
            }

            let latestOtherRead: {
              userId: string;
              lastReadMessageId: string | null;
              lastReadAt: string;
            } | null = null;

            for (const p of participants) {
              if (p.userId === caller.id || !p.lastReadAt) continue;
              const iso = p.lastReadAt.toISOString();
              if (!latestOtherRead || iso > latestOtherRead.lastReadAt) {
                latestOtherRead = {
                  userId: p.userId,
                  lastReadMessageId: p.lastReadMessageId ?? null,
                  lastReadAt: iso,
                };
              }
            }

            if (
              latestOtherRead &&
              latestOtherRead.lastReadAt !== lastReadWatermark
            ) {
              lastReadWatermark = latestOtherRead.lastReadAt;
              sendFrame("conversation.read", {
                conversationId,
                ...latestOtherRead,
              });
            }
          } else {
            // Inbox-wide digest check
            const inbox = await listConversationsForUser(caller, { limit: 40 });
            const digest = `${inbox.totalUnreadCount}|${inbox.conversations
              .slice(0, 15)
              .map((c) => `${c.id}:${c.lastMessageAt}:${c.unreadCount}`)
              .join(",")}`;
            if (lastInboxDigest && digest !== lastInboxDigest) {
              sendFrame("inbox.sync", {
                conversations: inbox.conversations,
                totalUnreadCount: inbox.totalUnreadCount,
              });
            }
            lastInboxDigest = digest;
          }
        } catch (err) {
          console.error("GET /api/v1/chat/stream sync error:", err);
        } finally {
          syncRunning = false;
        }
      };

      const syncInterval = setInterval(() => {
        void runDbSync();
      }, DB_SYNC_INTERVAL_MS);

      const heartbeatInterval = setInterval(() => {
        sendComment(`ping ${Date.now()}`);
      }, HEARTBEAT_INTERVAL_MS);

      const lifetimeTimer = setTimeout(() => {
        sendFrame("reconnect", {
          reason: "stream_refresh",
          after: cursorDate.toISOString(),
        });
        cleanup();
      }, STREAM_MAX_LIFETIME_MS);

      const cleanup = () => {
        if (closed) return;
        closed = true;
        unsubscribe();
        clearInterval(syncInterval);
        clearInterval(heartbeatInterval);
        clearTimeout(lifetimeTimer);
        try {
          controller.close();
        } catch {
          // Stream already closed
        }
      };

      req.signal.addEventListener("abort", cleanup, { once: true });

      // Send initial handshake + immediate catch-up if ?after= was passed
      sendFrame("connected", {
        conversationId,
        serverTime: new Date().toISOString(),
      });
      void runDbSync();
    },
    cancel() {
      closed = true;
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
