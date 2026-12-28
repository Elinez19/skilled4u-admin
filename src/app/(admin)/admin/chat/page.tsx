import { Suspense } from "react";
import { asc, ne } from "drizzle-orm";
import {
  AdminChatWorkspace,
  type ChatUserOption,
} from "@/components/admin/chat/admin-chat-workspace";
import { AdminLoadingState } from "@/components/admin/ui/admin-loading-state";
import { db } from "@/db";
import { user as userTable } from "@/db/schema";
import { normalizeUserRole, requireAdminPage } from "@/lib/auth-guard";
import { listConversationsForUser } from "@/lib/chat-realtime";

interface SearchParamsInput {
  conversationId?: string | string[];
}

async function ChatLoader({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  const adminSession = await requireAdminPage();
  const [resolvedParams, userRows, { conversations }] = await Promise.all([
    searchParams,
    db
      .select({
        id: userTable.id,
        name: userTable.name,
        email: userTable.email,
        role: userTable.role,
      })
      .from(userTable)
      .where(ne(userTable.role, "admin"))
      .orderBy(asc(userTable.name))
      .limit(200),
    listConversationsForUser(adminSession.user, {
      limit: 80,
    }),
  ]);

  const initialConvParam = Array.isArray(resolvedParams.conversationId)
    ? resolvedParams.conversationId[0]
    : resolvedParams.conversationId;

  const userOptions: ChatUserOption[] = userRows.map((u) => ({
    id: u.id,
    name: u.name || u.email,
    email: u.email,
    role: normalizeUserRole(u.role) === "artisan" ? "artisan" : "client",
  }));

  return (
    <AdminChatWorkspace
      currentAdminId={adminSession.user.id}
      currentAdminName={adminSession.user.name || "Skilled4U Admin"}
      initialConversations={conversations}
      initialConversationId={initialConvParam || null}
      users={userOptions}
    />
  );
}

export default function AdminChatPage({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  return (
    <Suspense
      fallback={<AdminLoadingState label="Connecting to live chat inbox..." />}
    >
      <ChatLoader searchParams={searchParams} />
    </Suspense>
  );
}
