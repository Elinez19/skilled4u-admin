"use client";

import * as React from "react";
import Link from "next/link";
import {
  Check,
  CheckCheck,
  ImagePlus,
  Loader2,
  MessageSquare,
  Plus,
  Radio,
  RefreshCw,
  Send,
  UserRound,
  Wrench,
  X,
} from "lucide-react";
import { AdminFormModal } from "@/components/admin/ui/admin-form-modal";
import {
  AdminSearchInput,
  AdminSelectField,
  AdminTextField,
} from "@/components/admin/ui/admin-form-controls";
import {
  AdminHeroBanner,
  AdminWorkspaceSlab,
} from "@/components/admin/ui/admin-hero-banner";
import {
  AdminSegmentedTabs,
  type AdminTabOption,
} from "@/components/admin/ui/admin-segmented-tabs";
import { useAdminToast } from "@/components/admin/ui/admin-toast";
import { CtaButton } from "@/components/landing/ui/cta-button";
import { PillBadge } from "@/components/landing/ui/pill-badge";
import type {
  ChatConversationDto,
  ChatMessageDto,
} from "@/lib/chat-realtime";
import { cn } from "@/lib/utils";

export interface ChatUserOption {
  id: string;
  name: string;
  email: string;
  role: "client" | "artisan";
}

export interface AdminChatWorkspaceProps {
  currentAdminId: string;
  currentAdminName: string;
  initialConversations: ChatConversationDto[];
  initialConversationId?: string | null;
  users: ChatUserOption[];
}

type InboxFilter = "all" | "support" | "booking" | "unread";

function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();

  if (sameDay) {
    return d.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
    });
  }
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "SU";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function AdminChatWorkspace({
  currentAdminId,
  currentAdminName,
  initialConversations,
  initialConversationId = null,
  users,
}: AdminChatWorkspaceProps) {
  const toast = useAdminToast();
  const [conversations, setConversations] =
    React.useState<ChatConversationDto[]>(initialConversations);
  const [selectedId, setSelectedId] = React.useState<string | null>(
    initialConversationId || initialConversations[0]?.id || null
  );
  const [filter, setFilter] = React.useState<InboxFilter>("all");
  const [search, setSearch] = React.useState("");

  const [messages, setMessages] = React.useState<ChatMessageDto[]>([]);
  const [counterpartyLastReadAt, setCounterpartyLastReadAt] = React.useState<
    string | null
  >(null);
  const [loadingMessages, setLoadingMessages] = React.useState(false);
  const [streamStatus, setStreamStatus] = React.useState<
    "connecting" | "live" | "reconnecting"
  >("connecting");

  const [draft, setDraft] = React.useState("");
  const [pendingAttachment, setPendingAttachment] = React.useState<
    string | null
  >(null);
  const [sending, setSending] = React.useState(false);
  const [lightboxUrl, setLightboxUrl] = React.useState<string | null>(null);

  // New conversation modal
  const [newChatOpen, setNewChatOpen] = React.useState(false);
  const [targetUserId, setTargetUserId] = React.useState(users[0]?.id || "");
  const [newChatTitle, setNewChatTitle] = React.useState("");
  const [creatingChat, setCreatingChat] = React.useState(false);

  const messagesEndRef = React.useRef<HTMLDivElement | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const selectedConversation = React.useMemo(
    () => conversations.find((c) => c.id === selectedId) ?? null,
    [conversations, selectedId]
  );

  const totalUnread = React.useMemo(
    () => conversations.reduce((sum, c) => sum + (c.unreadCount || 0), 0),
    [conversations]
  );

  const filterTabs: ReadonlyArray<AdminTabOption<InboxFilter>> = React.useMemo(
    () => [
      { id: "all", label: "All", count: conversations.length },
      {
        id: "support",
        label: "Support",
        count: conversations.filter((c) => c.type === "support").length,
      },
      {
        id: "booking",
        label: "Bookings",
        count: conversations.filter(
          (c) => c.type === "booking" || c.type === "direct"
        ).length,
      },
      {
        id: "unread",
        label: "Unread",
        count: conversations.filter((c) => c.unreadCount > 0).length,
      },
    ],
    [conversations]
  );

  const filteredConversations = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return conversations.filter((c) => {
      if (filter === "support" && c.type !== "support") return false;
      if (
        filter === "booking" &&
        c.type !== "booking" &&
        c.type !== "direct"
      ) {
        return false;
      }
      if (filter === "unread" && c.unreadCount <= 0) return false;
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        c.counterparty.name.toLowerCase().includes(q) ||
        (c.bookingCode?.toLowerCase().includes(q) ?? false) ||
        (c.ticketCode?.toLowerCase().includes(q) ?? false) ||
        (c.lastMessageText?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [conversations, filter, search]);

  const refreshConversations = React.useCallback(async () => {
    try {
      const res = await fetch("/api/v1/chat/conversations?limit=80", {
        cache: "no-store",
      });
      if (!res.ok) return;
      const json = (await res.json()) as { data?: ChatConversationDto[] };
      if (Array.isArray(json.data)) {
        setConversations(json.data);
      }
    } catch {
      // ignore transient error
    }
  }, []);

  const markConversationRead = React.useCallback(async (convId: string) => {
    setConversations((prev) =>
      prev.map((c) => (c.id === convId ? { ...c, unreadCount: 0 } : c))
    );
    try {
      await fetch(`/api/v1/chat/conversations/${encodeURIComponent(convId)}/read`, {
        method: "PATCH",
      });
    } catch {
      // ignore
    }
  }, []);

  // Load messages when active conversation changes
  const loadMessages = React.useCallback(
    async (convId: string) => {
      setLoadingMessages(true);
      try {
        const res = await fetch(
          `/api/v1/chat/conversations/${encodeURIComponent(convId)}/messages?limit=100`,
          { cache: "no-store" }
        );
        if (!res.ok) return;
        const json = (await res.json()) as {
          data?: ChatMessageDto[];
          counterpartyLastReadAt?: string | null;
        };
        if (Array.isArray(json.data)) {
          setMessages(json.data);
        }
        setCounterpartyLastReadAt(json.counterpartyLastReadAt ?? null);
        void markConversationRead(convId);
      } catch {
        toast.error("Sync Error", "Could not load conversation history.");
      } finally {
        setLoadingMessages(false);
      }
    },
    [markConversationRead, toast]
  );

  React.useEffect(() => {
    if (!selectedId) {
      setMessages([]);
      return;
    }
    void loadMessages(selectedId);
  }, [selectedId, loadMessages]);

  // Auto-scroll when messages arrive
  React.useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, selectedId]);

  // 1. Inbox-wide SSE stream (keeps left sidebar sorted & live unread counts updated)
  React.useEffect(() => {
    let eventSource: EventSource | null = null;
    let reconnectTimer: number | null = null;
    let retryDelay = 1200;
    let disposed = false;

    const connectInbox = () => {
      if (disposed) return;
      eventSource = new EventSource("/api/v1/chat/stream");

      eventSource.addEventListener("inbox.sync", (ev) => {
        try {
          const payload = JSON.parse((ev as MessageEvent).data) as {
            conversations?: ChatConversationDto[];
          };
          if (Array.isArray(payload.conversations)) {
            setConversations(payload.conversations);
          }
        } catch {
          // ignore malformed frame
        }
      });

      eventSource.addEventListener("conversation.updated", () => {
        void refreshConversations();
      });

      eventSource.addEventListener("inbox.message", () => {
        void refreshConversations();
      });

      eventSource.addEventListener("reconnect", () => {
        eventSource?.close();
        retryDelay = 800;
        reconnectTimer = window.setTimeout(connectInbox, retryDelay);
      });

      eventSource.onerror = () => {
        eventSource?.close();
        if (disposed) return;
        reconnectTimer = window.setTimeout(() => {
          retryDelay = Math.min(retryDelay * 1.6, 12_000);
          connectInbox();
        }, retryDelay);
      };
    };

    connectInbox();

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void refreshConversations();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      disposed = true;
      eventSource?.close();
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [refreshConversations]);

  // 2. Active conversation SSE stream (instant incoming messages + read receipts)
  React.useEffect(() => {
    if (!selectedId) return;

    let eventSource: EventSource | null = null;
    let reconnectTimer: number | null = null;
    let retryDelay = 1000;
    let disposed = false;
    let lastCursor = new Date().toISOString();

    const connectThread = () => {
      if (disposed) return;
      setStreamStatus((prev) => (prev === "live" ? "reconnecting" : "connecting"));
      const url = `/api/v1/chat/stream?conversationId=${encodeURIComponent(
        selectedId
      )}&after=${encodeURIComponent(lastCursor)}`;

      eventSource = new EventSource(url);

      eventSource.addEventListener("connected", () => {
        retryDelay = 1000;
        setStreamStatus("live");
      });

      eventSource.addEventListener("message.created", (ev) => {
        try {
          const incoming = JSON.parse((ev as MessageEvent).data) as ChatMessageDto;
          lastCursor = incoming.createdAt;
          setMessages((prev) => {
            const exists = prev.some(
              (m) =>
                m.id === incoming.id ||
                (incoming.clientTempId && m.clientTempId === incoming.clientTempId)
            );
            if (exists) {
              return prev.map((m) =>
                m.id === incoming.id ||
                (incoming.clientTempId && m.clientTempId === incoming.clientTempId)
                  ? incoming
                  : m
              );
            }
            return [...prev, incoming];
          });

          if (incoming.senderUserId !== currentAdminId) {
            void markConversationRead(selectedId);
          }
          void refreshConversations();
        } catch {
          // ignore
        }
      });

      eventSource.addEventListener("conversation.read", (ev) => {
        try {
          const payload = JSON.parse((ev as MessageEvent).data) as {
            lastReadAt?: string;
          };
          if (payload.lastReadAt) {
            setCounterpartyLastReadAt(payload.lastReadAt);
          }
        } catch {
          // ignore
        }
      });

      eventSource.addEventListener("reconnect", (ev) => {
        try {
          const payload = JSON.parse((ev as MessageEvent).data) as {
            after?: string;
          };
          if (payload.after) lastCursor = payload.after;
        } catch {
          // ignore
        }
        eventSource?.close();
        if (!disposed) {
          reconnectTimer = window.setTimeout(connectThread, 500);
        }
      });

      eventSource.onerror = () => {
        eventSource?.close();
        if (disposed) return;
        setStreamStatus("reconnecting");
        reconnectTimer = window.setTimeout(() => {
          retryDelay = Math.min(retryDelay * 1.6, 10_000);
          connectThread();
        }, retryDelay);
      };
    };

    connectThread();

    return () => {
      disposed = true;
      eventSource?.close();
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
    };
  }, [selectedId, currentAdminId, markConversationRead, refreshConversations]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Unsupported File", "Please pick a JPEG, PNG, or WebP image.");
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      toast.error("Image Too Large", "Please choose an image under 4 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setPendingAttachment(reader.result);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!selectedId || sending) return;
    const text = draft.trim();
    const attachment = pendingAttachment;
    if (!text && !attachment) return;

    const clientTempId = `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const optimistic: ChatMessageDto = {
      id: clientTempId,
      conversationId: selectedId,
      senderUserId: currentAdminId,
      senderName: currentAdminName,
      senderRole: "admin",
      body: text,
      messageType: attachment ? "image" : "text",
      attachmentUrl: attachment,
      clientTempId,
      createdAt: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, optimistic]);
    setDraft("");
    setPendingAttachment(null);
    setSending(true);

    try {
      const res = await fetch(
        `/api/v1/chat/conversations/${encodeURIComponent(selectedId)}/messages`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            body: text,
            attachmentUrl: attachment,
            messageType: attachment ? "image" : "text",
            clientTempId,
          }),
        }
      );

      const json = (await res.json()) as {
        data?: ChatMessageDto;
        error?: string;
      };
      if (!res.ok || !json.data) {
        throw new Error(json.error || "Could not send message");
      }

      const persisted = json.data;
      setMessages((prev) =>
        prev.map((m) =>
          m.clientTempId === clientTempId || m.id === persisted.id
            ? persisted
            : m
        )
      );
      void refreshConversations();
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.clientTempId !== clientTempId));
      setDraft(text);
      setPendingAttachment(attachment);
      toast.error(
        "Message Failed",
        err instanceof Error ? err.message : "Could not send message"
      );
    } finally {
      setSending(false);
    }
  };

  const handleCreateConversation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetUserId) {
      toast.error("Choose User", "Select a client or artisan to message.");
      return;
    }

    setCreatingChat(true);
    try {
      const res = await fetch("/api/v1/chat/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "support",
          targetUserId,
          title: newChatTitle.trim() || undefined,
        }),
      });
      const json = (await res.json()) as {
        data?: ChatConversationDto;
        error?: string;
      };
      if (!res.ok || !json.data) {
        throw new Error(json.error || "Failed to start conversation");
      }

      const created = json.data;
      setConversations((prev) => {
        const rest = prev.filter((c) => c.id !== created.id);
        return [created, ...rest];
      });
      setSelectedId(created.id);
      setNewChatTitle("");
      setNewChatOpen(false);
      toast.success("Chat Ready", `Connected with ${created.counterparty.name}.`);
    } catch (err) {
      toast.error(
        "Could Not Start Chat",
        err instanceof Error ? err.message : "Please try again."
      );
    } finally {
      setCreatingChat(false);
    }
  };

  return (
    <div className="space-y-5">
      <AdminHeroBanner
        eyebrow="Real-Time Communications"
        eyebrowIcon="dot"
        headline="Live Chat Command Inbox"
        highlightWords={["Live Chat"]}
        subtitle="Respond to customers and artisans in real time, monitor active booking conversations, and resolve issues directly from the console."
        primaryCta={{
          label: "Start New Chat",
          icon: <Plus className="h-3.5 w-3.5" />,
          onClick: () => setNewChatOpen(true),
        }}
        secondaryCta={{
          label: "Refresh Inbox",
          icon: <RefreshCw className="h-3.5 w-3.5" />,
          onClick: () => void refreshConversations(),
        }}
        rightSlot={
          <div className="flex items-center gap-3 rounded-2xl border border-white/25 bg-white/12 px-4 py-3 backdrop-blur-md">
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-white/20 text-white">
              <Radio className="h-5 w-5" />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-ink-on-blue-muted">
                Unread Threads
              </p>
              <p className="font-display text-2xl font-extrabold text-white leading-tight">
                {totalUnread}
              </p>
            </div>
          </div>
        }
      />

      <AdminWorkspaceSlab innerClassName="p-3 sm:p-4 lg:p-5">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[640px]">
          {/* LEFT PANE: LIVE INBOX */}
          <aside className="lg:col-span-4 flex flex-col rounded-2xl border-2 border-brand-100 bg-surface-porcelain/95 shadow-gloss-card overflow-hidden max-h-[700px]">
            <div className="p-3.5 border-b border-surface-frost space-y-3 bg-surface-pearl/70">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MessageSquare className="h-4 w-4 text-brand-600" />
                  <h2 className="font-display text-sm font-extrabold text-brand-950">
                    Conversations
                  </h2>
                </div>
                <CtaButton
                  type="button"
                  variant="primary"
                  size="xs"
                  onClick={() => setNewChatOpen(true)}
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>New</span>
                </CtaButton>
              </div>

              <AdminSearchInput
                value={search}
                onChange={setSearch}
                placeholder="Search user, booking, or text..."
                className="max-w-none"
              />

              <AdminSegmentedTabs
                options={filterTabs}
                value={filter}
                onChange={setFilter}
                ariaLabel="Filter chat conversations"
                layoutId="admin-chat-inbox-filter"
                className="w-full"
              />
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-brand-50">
              {filteredConversations.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-14 px-6 text-center">
                  <div className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-600 mb-3">
                    <MessageSquare className="h-5 w-5" />
                  </div>
                  <p className="font-display text-sm font-extrabold text-brand-950">
                    No conversations yet
                  </p>
                  <p className="mt-1 text-xs font-medium text-ink-secondary">
                    Start a new conversation with any customer or artisan, or
                    wait for incoming mobile messages.
                  </p>
                </div>
              ) : (
                filteredConversations.map((conv) => {
                  const isActive = conv.id === selectedId;
                  return (
                    <button
                      key={conv.id}
                      type="button"
                      onClick={() => setSelectedId(conv.id)}
                      className={cn(
                        "w-full text-left p-3.5 transition-colors cursor-pointer flex items-start gap-3",
                        isActive
                          ? "bg-brand-50/90 border-l-4 border-l-brand-600"
                          : "hover:bg-surface-pearl/90"
                      )}
                    >
                      <div className="relative grid h-10 w-10 shrink-0 place-items-center rounded-full bg-gradient-to-br from-brand-500 to-brand-700 text-xs font-display font-extrabold text-white shadow-sm">
                        {getInitials(conv.counterparty.name)}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="truncate font-display text-xs sm:text-sm font-extrabold text-brand-950">
                            {conv.counterparty.name}
                          </p>
                          <span className="shrink-0 text-[10px] font-semibold text-ink-muted">
                            {formatShortTime(conv.lastMessageAt)}
                          </span>
                        </div>

                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-[10px] font-bold text-brand-700 border border-brand-100">
                            {conv.counterparty.role === "artisan" ? (
                              <Wrench className="h-2.5 w-2.5" />
                            ) : (
                              <UserRound className="h-2.5 w-2.5" />
                            )}
                            {conv.counterparty.roleLabel}
                          </span>
                          <span className="inline-flex rounded-full bg-surface-mist px-2 py-0.5 text-[10px] font-bold uppercase text-ink-secondary">
                            {conv.bookingCode || conv.ticketCode || conv.type}
                          </span>
                        </div>

                        <div className="mt-1.5 flex items-center justify-between gap-2">
                          <p className="truncate text-xs font-medium text-ink-secondary">
                            {conv.lastMessageText || conv.title}
                          </p>
                          {conv.unreadCount > 0 ? (
                            <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-brand-600 px-1.5 font-display text-[10px] font-extrabold text-white">
                              {conv.unreadCount}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {/* RIGHT PANE: ACTIVE REAL-TIME THREAD */}
          <section className="lg:col-span-8 flex flex-col rounded-2xl border-2 border-brand-100 bg-surface-porcelain/95 shadow-gloss-card overflow-hidden max-h-[700px]">
            {!selectedConversation ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
                <div className="grid h-16 w-16 place-items-center rounded-3xl bg-brand-50 text-brand-600 mb-4 border-2 border-brand-100">
                  <MessageSquare className="h-7 w-7" />
                </div>
                <h3 className="font-display text-lg font-extrabold text-brand-950">
                  Select a Conversation
                </h3>
                <p className="mt-1 max-w-sm text-xs sm:text-sm font-medium text-ink-secondary">
                  Pick a live thread from the inbox or start a new chat with a
                  customer or artisan to message them in real time.
                </p>
                <div className="mt-5">
                  <CtaButton
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() => setNewChatOpen(true)}
                  >
                    <Plus className="h-4 w-4" />
                    <span>Start New Conversation</span>
                  </CtaButton>
                </div>
              </div>
            ) : (
              <>
                {/* Thread Header */}
                <header className="flex flex-wrap items-center justify-between gap-3 border-b border-surface-frost bg-surface-pearl/80 px-4 py-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-gradient-to-br from-brand-500 to-brand-700 text-xs font-display font-extrabold text-white">
                      {getInitials(selectedConversation.counterparty.name)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="truncate font-display text-sm sm:text-base font-extrabold text-brand-950">
                          {selectedConversation.counterparty.name}
                        </h3>
                        <PillBadge
                          tone="sky"
                          icon="dot"
                          className="px-2 py-0.5 text-[10px]"
                        >
                          {selectedConversation.counterparty.roleLabel}
                        </PillBadge>
                      </div>
                      <p className="truncate text-xs font-semibold text-ink-secondary">
                        {selectedConversation.title}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {selectedConversation.bookingCode ? (
                      <Link
                        href="/admin/bookings"
                        className="inline-flex h-8 items-center rounded-xl border border-brand-200 bg-white px-2.5 font-display text-[11px] font-extrabold text-brand-700 hover:bg-brand-50"
                      >
                        Booking {selectedConversation.bookingCode}
                      </Link>
                    ) : null}

                    <span
                      className={cn(
                        "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 font-display text-[11px] font-extrabold",
                        streamStatus === "live"
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                          : "border-amber-200 bg-amber-50 text-amber-800"
                      )}
                    >
                      <span
                        className={cn(
                          "h-2 w-2 rounded-full",
                          streamStatus === "live"
                            ? "bg-emerald-500 animate-pulse"
                            : "bg-amber-500"
                        )}
                      />
                      {streamStatus === "live"
                        ? "Live"
                        : streamStatus === "connecting"
                          ? "Connecting..."
                          : "Reconnecting..."}
                    </span>
                  </div>
                </header>

                {/* Messages Stream */}
                <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3 bg-gradient-to-b from-surface-pearl/40 to-white">
                  {loadingMessages ? (
                    <div className="flex items-center justify-center py-12 gap-2 text-xs font-semibold text-ink-secondary">
                      <Loader2 className="h-4 w-4 animate-spin text-brand-600" />
                      <span>Loading conversation...</span>
                    </div>
                  ) : messages.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-12 text-center">
                      <p className="font-display text-sm font-extrabold text-brand-950">
                        No messages yet
                      </p>
                      <p className="mt-1 text-xs font-medium text-ink-secondary">
                        Send the first message below — it delivers instantly to
                        the user&apos;s mobile app.
                      </p>
                    </div>
                  ) : (
                    messages.map((msg) => {
                      const isMine =
                        msg.senderUserId === currentAdminId ||
                        msg.senderRole === "admin";
                      const isReadByOther =
                        isMine &&
                        Boolean(counterpartyLastReadAt) &&
                        new Date(msg.createdAt) <=
                          new Date(counterpartyLastReadAt!);

                      return (
                        <div
                          key={msg.id}
                          className={cn(
                            "flex flex-col max-w-[82%] sm:max-w-[74%]",
                            isMine ? "ml-auto items-end" : "mr-auto items-start"
                          )}
                        >
                          <span className="mb-1 px-1 text-[10px] font-bold text-ink-muted">
                            {isMine ? "You · Admin" : msg.senderName}
                          </span>

                          <div
                            className={cn(
                              "rounded-2xl px-3.5 py-2.5 shadow-sm text-xs sm:text-sm leading-relaxed",
                              isMine
                                ? "rounded-tr-sm bg-gradient-to-br from-brand-500 via-brand-600 to-brand-700 text-white"
                                : "rounded-tl-sm border border-brand-100 bg-white text-brand-950"
                            )}
                          >
                            {msg.attachmentUrl ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setLightboxUrl(msg.attachmentUrl)
                                }
                                className="mb-2 block overflow-hidden rounded-xl border border-white/25 cursor-pointer"
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={msg.attachmentUrl}
                                  alt="Chat attachment"
                                  className="max-h-56 w-auto object-cover"
                                />
                              </button>
                            ) : null}

                            {msg.body ? (
                              <p className="whitespace-pre-wrap break-words">
                                {msg.body}
                              </p>
                            ) : null}

                            <div
                              className={cn(
                                "mt-1 flex items-center justify-end gap-1 text-[10px]",
                                isMine ? "text-blue-100" : "text-ink-muted"
                              )}
                            >
                              <span>{formatShortTime(msg.createdAt)}</span>
                              {isMine ? (
                                isReadByOther ? (
                                  <CheckCheck className="h-3 w-3 text-accent-sky" />
                                ) : (
                                  <Check className="h-3 w-3 opacity-80" />
                                )
                              ) : null}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {/* Pending Attachment Preview */}
                {pendingAttachment ? (
                  <div className="border-t border-surface-frost bg-brand-50/70 px-4 py-2 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={pendingAttachment}
                        alt="Pending upload"
                        className="h-11 w-11 rounded-lg object-cover border border-brand-200"
                      />
                      <span className="text-xs font-semibold text-brand-950">
                        Photo ready to send
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPendingAttachment(null)}
                      aria-label="Remove photo"
                      className="rounded-full p-1 text-brand-700 hover:bg-brand-100 cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ) : null}

                {/* Real-Time Message Composer */}
                <form
                  onSubmit={handleSend}
                  className="border-t border-surface-frost bg-surface-porcelain px-3.5 py-3 flex items-end gap-2.5"
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={handleFileChange}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    aria-label="Attach photo"
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-brand-200 bg-surface-pearl text-brand-700 hover:bg-brand-50 transition-colors cursor-pointer"
                  >
                    <ImagePlus className="h-4 w-4" />
                  </button>

                  <textarea
                    rows={1}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void handleSend();
                      }
                    }}
                    placeholder={`Message ${selectedConversation.counterparty.name}...`}
                    className="flex-1 min-h-10 max-h-28 resize-none rounded-xl border-2 border-brand-100 bg-surface-pearl/70 px-3.5 py-2.5 text-xs sm:text-sm font-medium text-brand-950 placeholder:text-ink-muted focus:border-brand-500 focus:bg-white focus:outline-none"
                  />

                  <CtaButton
                    type="submit"
                    variant="primary"
                    size="sm"
                    disabled={
                      sending || (!draft.trim() && !pendingAttachment)
                    }
                    className="h-10 shrink-0 px-4"
                  >
                    {sending ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Send className="h-4 w-4" />
                    )}
                    <span className="hidden sm:inline">Send</span>
                  </CtaButton>
                </form>
              </>
            )}
          </section>
        </div>
      </AdminWorkspaceSlab>

      {/* Start New Conversation Modal */}
      <AdminFormModal
        open={newChatOpen}
        onOpenChange={setNewChatOpen}
        eyebrow="Direct Support"
        title="Start Real-Time Conversation"
        description="Pick a customer or artisan to open an instant chat thread."
        icon={<MessageSquare className="h-4 w-4" />}
        submitLabel="Open Chat Thread"
        saving={creatingChat}
        submitDisabled={!targetUserId}
        onSubmit={handleCreateConversation}
      >
        <AdminSelectField
          label="Recipient (Client or Artisan)"
          value={targetUserId}
          onChange={(e) => setTargetUserId(e.target.value)}
          required
        >
          {users.length === 0 ? (
            <option value="">No users available</option>
          ) : (
            users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} ({u.role === "artisan" ? "Artisan Pro" : "Client"}) ·{" "}
                {u.email}
              </option>
            ))
          )}
        </AdminSelectField>

        <AdminTextField
          label="Topic / Subject (Optional)"
          placeholder="e.g. KYC Document Follow-up, Booking Assistance"
          value={newChatTitle}
          onChange={(e) => setNewChatTitle(e.target.value)}
        />
      </AdminFormModal>

      {/* Attachment Lightbox */}
      {lightboxUrl ? (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-brand-950/85 p-4 backdrop-blur-sm"
          onClick={() => setLightboxUrl(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            aria-label="Close image preview"
            className="absolute top-5 right-5 grid h-10 w-10 place-items-center rounded-full bg-white/15 text-white hover:bg-white/25 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={lightboxUrl}
            alt="Full chat attachment"
            className="max-h-[85vh] max-w-[92vw] rounded-2xl object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      ) : null}
    </div>
  );
}
