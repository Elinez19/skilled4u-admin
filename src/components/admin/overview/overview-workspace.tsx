"use client";

import Link from "next/link";
import {
  ArrowUpRight,
  CalendarCheck,
  CheckCircle2,
  CreditCard,
  Layers,
  ShieldCheck,
  Users,
} from "lucide-react";
import {
  AdminHeroBanner,
  AdminWorkspaceSlab,
} from "@/components/admin/ui/admin-hero-banner";
import { AdminStatusPill } from "@/components/admin/ui/admin-status-pill";
import { OffsetRing } from "@/components/brand/offset-ring";
import { CtaButton } from "@/components/landing/ui/cta-button";
import { PillBadge } from "@/components/landing/ui/pill-badge";
import { Float } from "@/components/motion/float";
import { useOverviewDashboard } from "@/hooks/admin/use-overview-dashboard";
import { formatCurrency } from "@/lib/utils";
import { OverviewKpiSummary } from "./overview-kpi-summary";
import type { OverviewDashboardProps } from "./types";

export function OverviewWorkspace({
  artisans,
  bookings: initialBookings,
  payments,
  categories,
}: OverviewDashboardProps) {
  const { bookings, pendingKycArtisans, kpis } = useOverviewDashboard({
    artisans,
    initialBookings,
    payments,
    categories,
  });

  const pendingBookingsCount = bookings.filter(
    (b) => b.status === "pending"
  ).length;
  const heldEscrowCount = payments.filter(
    (p) => p.escrowStatus === "held"
  ).length;
  const activeCategoriesCount = categories.filter((c) => c.isActive).length;
  const recentBookings = bookings.slice(0, 5);

  const actionQueues = [
    {
      id: "kyc",
      title: "Artisans Waiting for KYC",
      detail:
        pendingKycArtisans.length > 0
          ? `${pendingKycArtisans.length} artisan${pendingKycArtisans.length === 1 ? "" : "s"} awaiting identity & payout verification`
          : "All registered artisans are verified",
      count: pendingKycArtisans.length,
      href: "/admin/user-management?view=artisans&kyc=pending",
      actionLabel: pendingKycArtisans.length > 0 ? "Review KYC" : "View Artisans",
      urgent: pendingKycArtisans.length > 0,
      icon: <ShieldCheck className="h-4 w-4 text-brand-600" />,
    },
    {
      id: "bookings",
      title: "Pending Booking Requests",
      detail:
        pendingBookingsCount > 0
          ? `${pendingBookingsCount} customer job${pendingBookingsCount === 1 ? "" : "s"} waiting for dispatch`
          : "No pending requests in queue",
      count: pendingBookingsCount,
      href: "/admin/bookings?status=pending",
      actionLabel: pendingBookingsCount > 0 ? "Dispatch" : "View Bookings",
      urgent: pendingBookingsCount > 0,
      icon: <CalendarCheck className="h-4 w-4 text-brand-600" />,
    },
    {
      id: "escrow",
      title: "Escrow Ready to Release",
      detail:
        heldEscrowCount > 0
          ? `${formatCurrency(kpis.escrowHeldAmount)} held across ${heldEscrowCount} transaction${heldEscrowCount === 1 ? "" : "s"}`
          : "All funded escrow payouts have been released",
      count: heldEscrowCount,
      href: "/admin/payments?status=held",
      actionLabel: heldEscrowCount > 0 ? "Release" : "View Payments",
      urgent: heldEscrowCount > 0,
      icon: <CreditCard className="h-4 w-4 text-brand-600" />,
    },
    {
      id: "services",
      title: "Active Service Categories",
      detail: `${activeCategoriesCount} published trade${activeCategoriesCount === 1 ? "" : "s"} available for customer bookings`,
      count: activeCategoriesCount,
      href: "/admin/categories?view=active",
      actionLabel: "Manage",
      urgent: false,
      icon: <Layers className="h-4 w-4 text-brand-600" />,
    },
  ] as const;

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* 1. Glossy Marketplace Home Hero Banner */}
      <AdminHeroBanner
        eyebrow="Skilled4U Operations"
        eyebrowIcon="dot"
        headline="Marketplace Home."
        highlightWords={["Marketplace", "Home."]}
        subtitle="See what needs your attention right now across verified artisans, live customer bookings, and 90/10 escrow payouts."
        primaryCta={
          pendingKycArtisans.length > 0
            ? {
                label: `Review Pending KYC (${pendingKycArtisans.length})`,
                href: "/admin/user-management?view=artisans&kyc=pending",
                variant: "primary",
                icon: <ShieldCheck className="h-3.5 w-3.5" />,
                trailingArrow: true,
              }
            : {
                label: "Open Bookings",
                href: "/admin/bookings?status=all",
                variant: "primary",
                icon: <CalendarCheck className="h-3.5 w-3.5" />,
                trailingArrow: true,
              }
        }
        secondaryCta={{
          label: "Manage Users",
          href: "/admin/user-management",
          variant: "secondary",
          icon: <Users className="h-3.5 w-3.5" />,
        }}
        rightSlot={
          <div className="hidden xl:flex items-center gap-3.5 pr-1">
            <Float amplitude={5} duration={4.8}>
              <OffsetRing
                size="md"
                faceTone="ink"
                className="h-20 w-20 text-xs"
              >
                <div className="space-y-0.5 leading-tight">
                  <span className="block text-accent-sky text-lg font-extrabold">
                    {kpis.verifiedArtisansCount}
                  </span>
                  <span className="block text-[9px] font-bold text-ink-on-blue-muted">
                    Verified Pros
                  </span>
                </div>
              </OffsetRing>
            </Float>
            <Float amplitude={6} duration={5.4} delay={0.3}>
              <OffsetRing
                size="sm"
                faceTone="porcelain"
                className="h-15 w-15 text-[10px]"
              >
                <div className="space-y-0.5 leading-tight">
                  <span className="block text-brand-700 text-xs font-extrabold">
                    90/10
                  </span>
                  <span className="block text-[8px] font-bold text-ink-secondary">
                    Escrow Split
                  </span>
                </div>
              </OffsetRing>
            </Float>
          </div>
        }
      />

      {/* 2. Glossy KPI Summary & Connected Action Queues */}
      <AdminWorkspaceSlab tone="pearl" withPearlAsset>
        <OverviewKpiSummary kpis={kpis} />

        <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left 5 Cols: Needs Attention Action Queue */}
          <div className="lg:col-span-5 min-w-0">
            <div className="surface-gloss-card p-4 sm:p-5 space-y-3.5 h-full">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base sm:text-lg font-extrabold text-brand-950">
                    Needs Your Attention
                  </h2>
                  <p className="text-xs font-medium text-ink-secondary">
                    Jump straight to open tasks across the platform.
                  </p>
                </div>
                <PillBadge tone="sky" className="px-2.5 py-0.5 text-[11px] shrink-0">
                  Live
                </PillBadge>
              </div>

              <div className="space-y-2.5">
                {actionQueues.map((item) => (
                  <Link
                    key={item.id}
                    href={item.href}
                    className="group flex items-center justify-between gap-3 rounded-2xl border border-brand-100 bg-surface-porcelain/95 p-3 shadow-xs transition-all hover:border-brand-300 hover:bg-brand-50/50"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-brand-100 bg-surface-pearl">
                        {item.icon}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="truncate font-display text-xs sm:text-sm font-extrabold text-brand-950 group-hover:text-brand-700">
                            {item.title}
                          </p>
                          {item.urgent && (
                            <span className="inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-brand-600 px-1.5 font-display text-[10px] font-extrabold text-white">
                              {item.count}
                            </span>
                          )}
                        </div>
                        <p className="truncate text-[11px] font-medium text-ink-secondary">
                          {item.detail}
                        </p>
                      </div>
                    </div>

                    <span className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-brand-200 bg-white px-2.5 py-1 font-display text-[11px] font-extrabold text-brand-700 transition-colors group-hover:border-brand-400 group-hover:bg-brand-50">
                      <span>{item.actionLabel}</span>
                      <ArrowUpRight className="h-3 w-3" />
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          </div>

          {/* Right 7 Cols: Clean Recent Bookings Feed (Click any row to inspect) */}
          <div className="lg:col-span-7 min-w-0">
            <div className="surface-gloss-card p-4 sm:p-5 space-y-3.5 h-full">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base sm:text-lg font-extrabold text-brand-950">
                    Recent Bookings
                  </h2>
                  <p className="text-xs font-medium text-ink-secondary">
                    Latest customer requests. Click any booking to inspect full details.
                  </p>
                </div>
                <CtaButton
                  variant="secondary"
                  size="xs"
                  href="/admin/bookings?status=all"
                >
                  <span>View All</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </CtaButton>
              </div>

              {recentBookings.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-2xl border border-brand-100 bg-surface-pearl/70 py-10 px-4 text-center">
                  <CheckCircle2 className="h-6 w-6 text-brand-500" />
                  <p className="mt-2 font-display text-sm font-extrabold text-brand-950">
                    No Bookings Yet
                  </p>
                  <p className="mt-0.5 text-xs font-medium text-ink-secondary">
                    New service bookings will appear here automatically.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-surface-frost rounded-2xl border border-brand-100 bg-surface-porcelain overflow-hidden">
                  {recentBookings.map((bk) => (
                    <Link
                      key={bk.id}
                      href={`/admin/bookings?booking=${encodeURIComponent(bk.id)}`}
                      className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 px-3.5 py-3 transition-colors hover:bg-brand-50/60"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[11px] font-extrabold text-brand-700 shrink-0">
                            {bk.bookingCode}
                          </span>
                          <span className="truncate font-display text-xs sm:text-sm font-extrabold text-brand-950">
                            {bk.clientName}
                          </span>
                        </div>
                        <p className="truncate text-[11px] font-medium text-ink-secondary">
                          {bk.serviceTitle} · Artisan: {bk.artisanName}
                        </p>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <span className="font-display text-xs sm:text-sm font-extrabold text-brand-950">
                          {formatCurrency(bk.agreedAmount)}
                        </span>
                        <AdminStatusPill status={bk.status} />
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </AdminWorkspaceSlab>
    </div>
  );
}
