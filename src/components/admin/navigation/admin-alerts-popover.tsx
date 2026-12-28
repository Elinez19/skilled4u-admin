"use client";

import * as React from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { Bell, CheckCheck } from "lucide-react";
import { PillBadge } from "@/components/landing/ui/pill-badge";
import { motionTokens } from "@/lib/motion";
import { LIVE_ALERTS } from "./constants";
import type { AdminAlertItem } from "./types";

interface ApiNotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  data?: { route?: string; artisanId?: string };
  isRead: boolean;
  createdAt: string;
}

export interface AdminAlertsPopoverProps {
  alertsOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
  alertsRef: React.RefObject<HTMLDivElement | null>;
  alerts?: ReadonlyArray<AdminAlertItem>;
}

export function AdminAlertsPopover({
  alertsOpen,
  onToggle,
  onClose,
  alertsRef,
  alerts = LIVE_ALERTS,
}: AdminAlertsPopoverProps) {
  const [liveNotifications, setLiveNotifications] = React.useState<
    ApiNotificationItem[] | null
  >(null);

  const fetchNotifications = React.useCallback(async () => {
    try {
      const res = await fetch("/api/v1/notifications?limit=15", {
        cache: "no-store",
      });
      if (!res.ok) return;
      const json = (await res.json()) as {
        data?: { notifications?: ApiNotificationItem[] };
      };
      if (Array.isArray(json.data?.notifications)) {
        setLiveNotifications(json.data.notifications);
      }
    } catch {
      // Keep fallback alerts on transient error
    }
  }, []);

  React.useEffect(() => {
    const initialTimer = window.setTimeout(() => {
      void fetchNotifications();
    }, 0);
    const interval = window.setInterval(() => {
      void fetchNotifications();
    }, 30_000);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
    };
  }, [fetchNotifications]);

  const markAllRead = async () => {
    try {
      await fetch("/api/v1/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ markAll: true }),
      });
      setLiveNotifications((prev) =>
        prev ? prev.map((n) => ({ ...n, isRead: true })) : prev
      );
    } catch {
      // ignore
    }
  };

  const renderedItems = React.useMemo(() => {
    if (liveNotifications && liveNotifications.length > 0) {
      return liveNotifications.map((n) => ({
        id: n.id,
        title: n.title,
        detail: n.body,
        href:
          n.data?.route ||
          (n.data?.artisanId
            ? `/admin/user-management?view=artisans&review=${encodeURIComponent(n.data.artisanId)}`
            : "/admin/user-management?view=artisans"),
        unread: !n.isRead,
      }));
    }
    return alerts.map((a) => ({ ...a, unread: false }));
  }, [alerts, liveNotifications]);

  const unreadCount = liveNotifications
    ? liveNotifications.filter((n) => !n.isRead).length
    : alerts.length;

  return (
    <div ref={alertsRef} className="relative">
      <button
        type="button"
        onClick={() => {
          onToggle();
          void fetchNotifications();
        }}
        aria-label="View live operations alerts"
        className="relative grid h-9 w-9 place-items-center rounded-pill border-2 border-brand-100 bg-surface-porcelain text-brand-700 shadow-gloss-card transition-transform hover:scale-105 cursor-pointer"
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 ? (
          <span
            className="absolute -top-0.5 -right-0.5 grid h-3.5 min-w-3.5 px-0.5 place-items-center rounded-pill bg-brand-600 font-display text-[9px] font-extrabold text-ink-on-blue"
            aria-hidden="true"
          >
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        ) : null}
      </button>

      <AnimatePresence>
        {alertsOpen && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.98 }}
            transition={{ duration: motionTokens.duration.fast }}
            className="surface-gloss-card absolute right-0 top-full mt-2 w-[min(20rem,calc(100vw-2rem))] p-3 z-50 border-2 border-brand-200 space-y-2"
          >
            <div className="flex items-center justify-between border-b border-brand-100 pb-1.5">
              <span className="font-display text-xs font-extrabold text-brand-950">
                Admin Alerts &amp; KYC Queue
              </span>
              <div className="flex items-center gap-1.5">
                {unreadCount > 0 ? (
                  <button
                    type="button"
                    onClick={markAllRead}
                    className="inline-flex items-center gap-1 text-[10px] font-bold text-brand-600 hover:text-brand-800 cursor-pointer"
                    title="Mark all as read"
                  >
                    <CheckCheck className="h-3 w-3" />
                    Read all
                  </button>
                ) : null}
                <PillBadge
                  tone="sky"
                  icon="dot"
                  className="px-2 py-0.5 text-[10px]"
                >
                  {unreadCount} New
                </PillBadge>
              </div>
            </div>
            <div className="space-y-1.5 max-h-80 overflow-y-auto">
              {renderedItems.map((item) => (
                <Link
                  key={item.id}
                  href={item.href}
                  onClick={onClose}
                  className={`block rounded-xl border p-2 transition-colors hover:bg-brand-50 ${
                    item.unread
                      ? "border-brand-300 bg-brand-50/60"
                      : "border-brand-100 bg-surface-pearl/80"
                  }`}
                >
                  <p className="font-display text-xs font-extrabold text-brand-950">
                    {item.title}
                  </p>
                  <p className="mt-0.5 text-[11px] font-semibold text-ink-secondary line-clamp-2">
                    {item.detail}
                  </p>
                </Link>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
