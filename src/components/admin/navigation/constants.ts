import {
  CalendarCheck,
  CreditCard,
  Settings,
  Users,
} from "lucide-react";
import type {
  AdminAlertItem,
  AdminNavItem,
  AdminProfileShortcut,
} from "./types";

export const ADMIN_NAV_ITEMS: ReadonlyArray<AdminNavItem> = [
  {
    label: "Home",
    subtitle: "Live marketplace pulse",
    href: "/admin",
    icon: "overview",
    group: "core",
  },
  {
    label: "Users",
    subtitle: "Customers, Artisans & Team",
    href: "/admin/user-management",
    icon: "user-management",
    group: "core",
  },
  {
    label: "Bookings",
    subtitle: "Customer jobs & dispatch",
    href: "/admin/bookings",
    icon: "bookings",
    group: "core",
  },
  {
    label: "Services",
    subtitle: "Trades & starting prices",
    href: "/admin/categories",
    icon: "categories",
    group: "core",
  },
  {
    label: "Payments",
    subtitle: "Escrow & artisan payouts",
    href: "/admin/payments",
    icon: "financials",
    group: "core",
  },
  {
    label: "Live Chat",
    subtitle: "Real-time client & artisan messaging",
    href: "/admin/chat",
    icon: "chat",
    group: "operations",
  },
  {
    label: "Support",
    subtitle: "Helpdesk, Disputes & Reviews",
    href: "/admin/support",
    icon: "support",
    group: "operations",
  },
  {
    label: "Settings",
    subtitle: "Platform rules & fees",
    href: "/admin/settings",
    icon: "settings",
    group: "operations",
  },
] as const;

export const ADMIN_PROFILE_SHORTCUTS: ReadonlyArray<AdminProfileShortcut> = [
  {
    label: "Users",
    subtitle: "Customers, artisans & admin team",
    href: "/admin/user-management",
    icon: Users,
  },
  {
    label: "Bookings",
    subtitle: "Customer jobs & dispatch",
    href: "/admin/bookings",
    icon: CalendarCheck,
  },
  {
    label: "Payments",
    subtitle: "Escrow & 90/10 artisan payouts",
    href: "/admin/payments",
    icon: CreditCard,
  },
  {
    label: "Settings",
    subtitle: "Platform fees & rules",
    href: "/admin/settings",
    icon: Settings,
  },
] as const;

export const LIVE_ALERTS: ReadonlyArray<AdminAlertItem> = [
  {
    id: "alert-escrow",
    title: "Artisan Payout Ready",
    detail: "Completed A.C servicing job verified and ready for payout release.",
    href: "/admin/payments",
  },
  {
    id: "alert-kyc",
    title: "Artisan KYC Waiting",
    detail: "New artisan identity and payout credentials awaiting review.",
    href: "/admin/user-management?view=artisans&kyc=pending",
  },
  {
    id: "alert-dispute",
    title: "Support & Disputes Queue",
    detail: "Review open customer helpdesk tickets and job claims.",
    href: "/admin/support",
  },
] as const;

export const ADMIN_IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes
export const ADMIN_WARNING_THRESHOLD_MS = 28 * 60 * 1000; // Warn at 28 minutes (2m before timeout)

export function isAdminLinkActive(
  pathname: string | null,
  href: string
): boolean {
  if (!pathname) return href === "/admin";
  if (href === "/admin") {
    return pathname === "/admin";
  }
  if (href === "/admin/payments" || href === "/admin/financials") {
    return (
      pathname.startsWith("/admin/payments") ||
      pathname.startsWith("/admin/financials")
    );
  }
  if (href === "/admin/user-management") {
    return (
      pathname.startsWith("/admin/user-management") ||
      pathname.startsWith("/admin/artisans")
    );
  }
  if (href === "/admin/chat") {
    return pathname.startsWith("/admin/chat");
  }
  if (href === "/admin/support") {
    return (
      pathname.startsWith("/admin/support") ||
      pathname.startsWith("/admin/disputes") ||
      pathname.startsWith("/admin/reviews")
    );
  }
  return pathname.startsWith(href);
}

export function resolveActiveNavItem(pathname: string | null): AdminNavItem {
  return (
    ADMIN_NAV_ITEMS.find((item) => isAdminLinkActive(pathname, item.href)) ??
    ADMIN_NAV_ITEMS[0]
  );
}

export function getInitials(name?: string | null): string {
  if (!name) return "AD";
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "AD";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

