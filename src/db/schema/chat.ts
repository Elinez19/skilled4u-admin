import {
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { user } from "./auth";
import { bookings } from "./bookings";
import { supportTickets } from "./support";

export const chatConversations = pgTable(
  "chat_conversations",
  {
    id: text("id").primaryKey(),
    type: text("type").notNull().default("direct"), // "booking" | "direct" | "support"
    status: text("status").notNull().default("open"), // "open" | "closed" | "archived"
    title: text("title").notNull().default("Direct Conversation"),
    bookingId: text("booking_id").references(() => bookings.id, {
      onDelete: "set null",
    }),
    supportTicketId: text("support_ticket_id").references(
      () => supportTickets.id,
      { onDelete: "set null" }
    ),
    clientUserId: text("client_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    artisanUserId: text("artisan_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    assignedAdminId: text("assigned_admin_id").references(() => user.id, {
      onDelete: "set null",
    }),
    lastMessageText: text("last_message_text"),
    lastMessageSenderId: text("last_message_sender_id"),
    lastMessageAt: timestamp("last_message_at").notNull().defaultNow(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("chat_conversations_type_idx").on(table.type),
    index("chat_conversations_status_idx").on(table.status),
    index("chat_conversations_booking_id_idx").on(table.bookingId),
    index("chat_conversations_ticket_id_idx").on(table.supportTicketId),
    index("chat_conversations_client_user_idx").on(table.clientUserId),
    index("chat_conversations_artisan_user_idx").on(table.artisanUserId),
    index("chat_conversations_last_msg_at_idx").on(table.lastMessageAt),
  ]
);

export const chatParticipants = pgTable(
  "chat_participants",
  {
    id: text("id").primaryKey(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => chatConversations.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("client"), // "client" | "artisan" | "admin"
    lastReadMessageId: text("last_read_message_id"),
    lastReadAt: timestamp("last_read_at"),
    unreadCount: integer("unread_count").notNull().default(0),
    joinedAt: timestamp("joined_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("chat_participants_conv_user_unique").on(
      table.conversationId,
      table.userId
    ),
    index("chat_participants_user_unread_idx").on(
      table.userId,
      table.unreadCount
    ),
    index("chat_participants_conversation_idx").on(table.conversationId),
  ]
);

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: text("id").primaryKey(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => chatConversations.id, { onDelete: "cascade" }),
    senderUserId: text("sender_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    senderName: text("sender_name").notNull(),
    senderRole: text("sender_role").notNull().default("client"), // "client" | "artisan" | "admin" | "system"
    body: text("body").notNull().default(""),
    messageType: text("message_type").notNull().default("text"), // "text" | "image" | "system"
    attachmentUrl: text("attachment_url"),
    clientTempId: text("client_temp_id"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    index("chat_messages_conv_created_idx").on(
      table.conversationId,
      table.createdAt
    ),
    index("chat_messages_sender_idx").on(table.senderUserId),
  ]
);

export type ChatConversationRow = typeof chatConversations.$inferSelect;
export type NewChatConversationRow = typeof chatConversations.$inferInsert;
export type ChatParticipantRow = typeof chatParticipants.$inferSelect;
export type NewChatParticipantRow = typeof chatParticipants.$inferInsert;
export type ChatMessageRow = typeof chatMessages.$inferSelect;
export type NewChatMessageRow = typeof chatMessages.$inferInsert;
