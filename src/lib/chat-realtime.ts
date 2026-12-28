import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { and, asc, desc, eq, gt, inArray, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  artisans,
  bookings,
  chatConversations,
  chatMessages,
  chatParticipants,
  supportTickets,
  user as userTable,
  type ChatConversationRow,
  type ChatMessageRow,
  type ChatParticipantRow,
} from "@/db/schema";
import { normalizeUserRole } from "@/lib/auth-guard";

export type ChatRole = "client" | "artisan" | "admin";

export interface ChatParticipantDto {
  userId: string;
  name: string;
  email: string;
  role: ChatRole;
  avatarUrl: string | null;
  trade: string | null;
  lastReadMessageId: string | null;
  lastReadAt: string | null;
  unreadCount: number;
}

export interface ChatConversationDto {
  id: string;
  type: "booking" | "direct" | "support";
  status: "open" | "closed" | "archived";
  title: string;
  bookingId: string | null;
  bookingCode: string | null;
  supportTicketId: string | null;
  ticketCode: string | null;
  clientUserId: string | null;
  artisanUserId: string | null;
  assignedAdminId: string | null;
  lastMessageText: string | null;
  lastMessageSenderId: string | null;
  lastMessageAt: string;
  createdAt: string;
  updatedAt: string;
  unreadCount: number;
  counterparty: {
    userId: string | null;
    name: string;
    role: ChatRole;
    roleLabel: string;
    avatarUrl: string | null;
    trade: string | null;
  };
  participants: ChatParticipantDto[];
}

export interface ChatMessageDto {
  id: string;
  conversationId: string;
  senderUserId: string | null;
  senderName: string;
  senderRole: "client" | "artisan" | "admin" | "system";
  body: string;
  messageType: "text" | "image" | "system";
  attachmentUrl: string | null;
  clientTempId: string | null;
  createdAt: string;
}

export type ChatRealtimeEvent =
  | {
      type: "message.created";
      conversationId: string;
      message: ChatMessageDto;
      recipientUserIds: string[];
      notifyAdmins: boolean;
    }
  | {
      type: "conversation.read";
      conversationId: string;
      userId: string;
      lastReadMessageId: string | null;
      lastReadAt: string;
      recipientUserIds: string[];
    }
  | {
      type: "conversation.updated";
      conversationId: string;
      lastMessageText: string | null;
      lastMessageAt: string;
      lastMessageSenderId: string | null;
      recipientUserIds: string[];
      notifyAdmins: boolean;
    };

const globalForChat = globalThis as unknown as {
  __skilled4uChatBus?: EventEmitter;
};

function getChatBus(): EventEmitter {
  if (!globalForChat.__skilled4uChatBus) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(500);
    globalForChat.__skilled4uChatBus = emitter;
  }
  return globalForChat.__skilled4uChatBus;
}

export function emitChatEvent(event: ChatRealtimeEvent): void {
  const bus = getChatBus();
  bus.emit("chat:event", event);
}

export function subscribeChatEvents(
  listener: (event: ChatRealtimeEvent) => void
): () => void {
  const bus = getChatBus();
  bus.on("chat:event", listener);
  return () => {
    bus.off("chat:event", listener);
  };
}

export function serializeChatMessage(row: ChatMessageRow): ChatMessageDto {
  const senderRole =
    row.senderRole === "artisan" ||
    row.senderRole === "admin" ||
    row.senderRole === "system"
      ? row.senderRole
      : "client";
  const messageType =
    row.messageType === "image" || row.messageType === "system"
      ? row.messageType
      : "text";

  return {
    id: row.id,
    conversationId: row.conversationId,
    senderUserId: row.senderUserId ?? null,
    senderName: row.senderName,
    senderRole,
    body: row.body,
    messageType,
    attachmentUrl: row.attachmentUrl ?? null,
    clientTempId: row.clientTempId ?? null,
    createdAt:
      row.createdAt instanceof Date
        ? row.createdAt.toISOString()
        : new Date(row.createdAt).toISOString(),
  };
}

export async function ensureChatParticipant(params: {
  conversationId: string;
  userId: string;
  role: ChatRole;
}) {
  const id = `cpart_${crypto.randomBytes(8).toString("hex")}`;
  await db
    .insert(chatParticipants)
    .values({
      id,
      conversationId: params.conversationId,
      userId: params.userId,
      role: params.role,
      unreadCount: 0,
    })
    .onConflictDoNothing({
      target: [chatParticipants.conversationId, chatParticipants.userId],
    });
}

export async function canUserAccessConversation(
  caller: { id: string; role: string | null | undefined },
  conversation: ChatConversationRow
): Promise<boolean> {
  const normalizedRole = normalizeUserRole(caller.role);
  if (normalizedRole === "admin") return true;

  if (
    conversation.clientUserId === caller.id ||
    conversation.artisanUserId === caller.id ||
    conversation.assignedAdminId === caller.id
  ) {
    return true;
  }

  const [participant] = await db
    .select({ id: chatParticipants.id })
    .from(chatParticipants)
    .where(
      and(
        eq(chatParticipants.conversationId, conversation.id),
        eq(chatParticipants.userId, caller.id)
      )
    )
    .limit(1);

  return Boolean(participant);
}

export async function getConversationById(
  conversationId: string
): Promise<ChatConversationRow | null> {
  const [row] = await db
    .select()
    .from(chatConversations)
    .where(eq(chatConversations.id, conversationId))
    .limit(1);
  return row ?? null;
}

export async function hydrateConversationsForUser(
  caller: { id: string; role: string | null | undefined },
  convRows: ChatConversationRow[]
): Promise<{ conversations: ChatConversationDto[]; totalUnreadCount: number }> {
  if (convRows.length === 0) {
    return { conversations: [], totalUnreadCount: 0 };
  }

  const callerRole = normalizeUserRole(caller.role);
  const convIds = convRows.map((c) => c.id);

  const participantRows = await db
    .select()
    .from(chatParticipants)
    .where(inArray(chatParticipants.conversationId, convIds));

  const userIds = new Set<string>();
  const bookingIds = new Set<string>();
  const ticketIds = new Set<string>();

  for (const conv of convRows) {
    if (conv.clientUserId) userIds.add(conv.clientUserId);
    if (conv.artisanUserId) userIds.add(conv.artisanUserId);
    if (conv.assignedAdminId) userIds.add(conv.assignedAdminId);
    if (conv.bookingId) bookingIds.add(conv.bookingId);
    if (conv.supportTicketId) ticketIds.add(conv.supportTicketId);
  }
  for (const p of participantRows) {
    userIds.add(p.userId);
  }

  const userIdList = Array.from(userIds);
  const bookingIdList = Array.from(bookingIds);
  const ticketIdList = Array.from(ticketIds);

  const [users, artisanRows, bookingRows, ticketRows] = await Promise.all([
    userIdList.length > 0
      ? db
          .select({
            id: userTable.id,
            name: userTable.name,
            email: userTable.email,
            role: userTable.role,
            image: userTable.image,
          })
          .from(userTable)
          .where(inArray(userTable.id, userIdList))
      : Promise.resolve([]),
    userIdList.length > 0
      ? db
          .select({
            userId: artisans.userId,
            name: artisans.name,
            trade: artisans.trade,
            profileImage: artisans.profileImage,
          })
          .from(artisans)
          .where(inArray(artisans.userId, userIdList))
      : Promise.resolve([]),
    bookingIdList.length > 0
      ? db
          .select({
            id: bookings.id,
            bookingCode: bookings.bookingCode,
          })
          .from(bookings)
          .where(inArray(bookings.id, bookingIdList))
      : Promise.resolve([]),
    ticketIdList.length > 0
      ? db
          .select({
            id: supportTickets.id,
            ticketCode: supportTickets.ticketCode,
          })
          .from(supportTickets)
          .where(inArray(supportTickets.id, ticketIdList))
      : Promise.resolve([]),
  ]);

  const userMap = new Map(users.map((u) => [u.id, u]));
  const artisanByUserMap = new Map(
    artisanRows
      .filter((a): a is typeof a & { userId: string } => Boolean(a.userId))
      .map((a) => [a.userId, a])
  );
  const bookingMap = new Map(bookingRows.map((b) => [b.id, b.bookingCode]));
  const ticketMap = new Map(ticketRows.map((t) => [t.id, t.ticketCode]));

  const participantsByConv = new Map<string, ChatParticipantRow[]>();
  for (const p of participantRows) {
    const existing = participantsByConv.get(p.conversationId) ?? [];
    existing.push(p);
    participantsByConv.set(p.conversationId, existing);
  }

  let totalUnreadCount = 0;

  const hydrated: ChatConversationDto[] = convRows.map((conv) => {
    const convParts = participantsByConv.get(conv.id) ?? [];

    const serializedParticipants: ChatParticipantDto[] = convParts.map((p) => {
      const u = userMap.get(p.userId);
      const art = artisanByUserMap.get(p.userId);
      const pRole: ChatRole =
        p.role === "admin" || p.role === "artisan" ? p.role : "client";
      return {
        userId: p.userId,
        name: art?.name || u?.name || "Skilled4U User",
        email: u?.email || "",
        role: pRole,
        avatarUrl: art?.profileImage || u?.image || null,
        trade: art?.trade || null,
        lastReadMessageId: p.lastReadMessageId ?? null,
        lastReadAt: p.lastReadAt ? p.lastReadAt.toISOString() : null,
        unreadCount: p.unreadCount ?? 0,
      };
    });

    const callerPart = convParts.find((p) => p.userId === caller.id);
    // If an admin views a support thread they haven't formally joined yet, still show unread if last msg came from user
    const unreadCount = callerPart
      ? callerPart.unreadCount
      : callerRole === "admin" &&
          conv.type === "support" &&
          Boolean(conv.lastMessageText) &&
          conv.lastMessageSenderId !== caller.id
        ? 1
        : 0;

    totalUnreadCount += unreadCount;

    const convType =
      conv.type === "booking" || conv.type === "support" ? conv.type : "direct";
    const convStatus =
      conv.status === "closed" || conv.status === "archived"
        ? conv.status
        : "open";

    // Resolve counterparty for the caller's perspective
    let counterparty: ChatConversationDto["counterparty"];

    if (convType === "support" && callerRole !== "admin") {
      const adminPart = serializedParticipants.find((p) => p.role === "admin");
      counterparty = {
        userId: adminPart?.userId ?? conv.assignedAdminId ?? null,
        name: adminPart?.name || "Skilled4U Support",
        role: "admin",
        roleLabel: "Skilled4U Support Team",
        avatarUrl: adminPart?.avatarUrl ?? null,
        trade: null,
      };
    } else if (callerRole === "admin") {
      // Admin sees the non-admin user (or client/artisan pair)
      const primaryUser =
        serializedParticipants.find((p) => p.role !== "admin") ||
        (conv.clientUserId ? userMap.get(conv.clientUserId) : undefined) ||
        (conv.artisanUserId ? userMap.get(conv.artisanUserId) : undefined);

      if (primaryUser && "role" in primaryUser && "avatarUrl" in primaryUser) {
        counterparty = {
          userId: primaryUser.userId,
          name: primaryUser.name,
          role: primaryUser.role,
          roleLabel:
            primaryUser.role === "artisan"
              ? primaryUser.trade || "Artisan Pro"
              : "Client",
          avatarUrl: primaryUser.avatarUrl,
          trade: primaryUser.trade,
        };
      } else {
        const fallbackId = conv.clientUserId || conv.artisanUserId || null;
        const u = fallbackId ? userMap.get(fallbackId) : undefined;
        const art = fallbackId ? artisanByUserMap.get(fallbackId) : undefined;
        const roleGuess: ChatRole =
          art || (u && normalizeUserRole(u.role) === "artisan")
            ? "artisan"
            : "client";
        counterparty = {
          userId: fallbackId,
          name: art?.name || u?.name || conv.title,
          role: roleGuess,
          roleLabel:
            roleGuess === "artisan" ? art?.trade || "Artisan Pro" : "Client",
          avatarUrl: art?.profileImage || u?.image || null,
          trade: art?.trade || null,
        };
      }
    } else {
      // Client <-> Artisan direct/booking chat
      const otherPart = serializedParticipants.find(
        (p) => p.userId !== caller.id && p.role !== "admin"
      );
      const otherUserId =
        otherPart?.userId ||
        (conv.clientUserId === caller.id
          ? conv.artisanUserId
          : conv.clientUserId) ||
        null;
      const otherUser = otherUserId ? userMap.get(otherUserId) : undefined;
      const otherArtisan = otherUserId
        ? artisanByUserMap.get(otherUserId)
        : undefined;
      const otherRole: ChatRole =
        otherPart?.role ||
        (otherArtisan || (otherUser && normalizeUserRole(otherUser.role) === "artisan")
          ? "artisan"
          : "client");

      counterparty = {
        userId: otherUserId,
        name:
          otherPart?.name ||
          otherArtisan?.name ||
          otherUser?.name ||
          conv.title ||
          "Skilled4U User",
        role: otherRole,
        roleLabel:
          otherRole === "artisan"
            ? otherPart?.trade || otherArtisan?.trade || "Verified Artisan"
            : "Client",
        avatarUrl:
          otherPart?.avatarUrl ||
          otherArtisan?.profileImage ||
          otherUser?.image ||
          null,
        trade: otherPart?.trade || otherArtisan?.trade || null,
      };
    }

    return {
      id: conv.id,
      type: convType,
      status: convStatus,
      title: conv.title,
      bookingId: conv.bookingId ?? null,
      bookingCode: conv.bookingId ? (bookingMap.get(conv.bookingId) ?? null) : null,
      supportTicketId: conv.supportTicketId ?? null,
      ticketCode: conv.supportTicketId
        ? (ticketMap.get(conv.supportTicketId) ?? null)
        : null,
      clientUserId: conv.clientUserId ?? null,
      artisanUserId: conv.artisanUserId ?? null,
      assignedAdminId: conv.assignedAdminId ?? null,
      lastMessageText: conv.lastMessageText ?? null,
      lastMessageSenderId: conv.lastMessageSenderId ?? null,
      lastMessageAt: conv.lastMessageAt.toISOString(),
      createdAt: conv.createdAt.toISOString(),
      updatedAt: conv.updatedAt.toISOString(),
      unreadCount,
      counterparty,
      participants: serializedParticipants,
    };
  });

  return { conversations: hydrated, totalUnreadCount };
}

export async function listConversationsForUser(
  caller: { id: string; role: string | null | undefined },
  options?: { type?: string | null; limit?: number }
): Promise<{ conversations: ChatConversationDto[]; totalUnreadCount: number }> {
  const callerRole = normalizeUserRole(caller.role);
  const limit = Math.min(Math.max(options?.limit ?? 80, 1), 150);
  const typeFilter =
    options?.type === "booking" ||
    options?.type === "direct" ||
    options?.type === "support"
      ? options.type
      : null;

  let convRows: ChatConversationRow[];

  if (callerRole === "admin") {
    convRows = await db
      .select()
      .from(chatConversations)
      .where(typeFilter ? eq(chatConversations.type, typeFilter) : undefined)
      .orderBy(desc(chatConversations.lastMessageAt), desc(chatConversations.createdAt))
      .limit(limit);
  } else {
    const myParticipations = await db
      .select({ conversationId: chatParticipants.conversationId })
      .from(chatParticipants)
      .where(eq(chatParticipants.userId, caller.id));

    const partConvIds = myParticipations.map((p) => p.conversationId);

    const ownershipPredicate =
      partConvIds.length > 0
        ? or(
            eq(chatConversations.clientUserId, caller.id),
            eq(chatConversations.artisanUserId, caller.id),
            inArray(chatConversations.id, partConvIds)
          )
        : or(
            eq(chatConversations.clientUserId, caller.id),
            eq(chatConversations.artisanUserId, caller.id)
          );

    convRows = await db
      .select()
      .from(chatConversations)
      .where(
        typeFilter
          ? and(ownershipPredicate, eq(chatConversations.type, typeFilter))
          : ownershipPredicate
      )
      .orderBy(desc(chatConversations.lastMessageAt), desc(chatConversations.createdAt))
      .limit(limit);
  }

  return hydrateConversationsForUser(caller, convRows);
}

export async function listMessagesForConversation(
  conversationId: string,
  callerUserId: string,
  options?: { after?: string | null; limit?: number }
): Promise<{
  messages: ChatMessageDto[];
  counterpartyLastReadAt: string | null;
}> {
  const limit = Math.min(Math.max(options?.limit ?? 80, 1), 200);
  const afterDate =
    options?.after && !Number.isNaN(Date.parse(options.after))
      ? new Date(options.after)
      : null;

  const [rows, otherParts] = await Promise.all([
    afterDate
      ? db
          .select()
          .from(chatMessages)
          .where(
            and(
              eq(chatMessages.conversationId, conversationId),
              gt(chatMessages.createdAt, afterDate)
            )
          )
          .orderBy(asc(chatMessages.createdAt))
          .limit(limit)
      : db
          .select()
          .from(chatMessages)
          .where(eq(chatMessages.conversationId, conversationId))
          .orderBy(desc(chatMessages.createdAt))
          .limit(limit)
          .then((list) => list.reverse()),
    db
      .select({
        userId: chatParticipants.userId,
        lastReadAt: chatParticipants.lastReadAt,
      })
      .from(chatParticipants)
      .where(eq(chatParticipants.conversationId, conversationId)),
  ]);

  let counterpartyLastReadAt: string | null = null;
  for (const part of otherParts) {
    if (part.userId === callerUserId || !part.lastReadAt) continue;
    const iso = part.lastReadAt.toISOString();
    if (!counterpartyLastReadAt || iso > counterpartyLastReadAt) {
      counterpartyLastReadAt = iso;
    }
  }

  return {
    messages: rows.map(serializeChatMessage),
    counterpartyLastReadAt,
  };
}

export async function incrementUnreadForOtherParticipants(
  conversationId: string,
  senderUserId: string
): Promise<Array<{ userId: string; role: ChatRole }>> {
  const parts = await db
    .select()
    .from(chatParticipants)
    .where(eq(chatParticipants.conversationId, conversationId));

  const others = parts.filter((p) => p.userId !== senderUserId);
  if (others.length > 0) {
    await db
      .update(chatParticipants)
      .set({
        unreadCount: sql`${chatParticipants.unreadCount} + 1`,
      })
      .where(
        and(
          eq(chatParticipants.conversationId, conversationId),
          inArray(
            chatParticipants.userId,
            others.map((o) => o.userId)
          )
        )
      );
  }

  return others.map((o) => ({
    userId: o.userId,
    role: o.role === "admin" || o.role === "artisan" ? o.role : "client",
  }));
}
