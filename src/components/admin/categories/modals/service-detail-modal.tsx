"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  CalendarCheck,
  CheckCircle2,
  Pencil,
  Wrench,
} from "lucide-react";
import {
  AdminDetailGrid,
  AdminDetailModal,
} from "@/components/admin/ui/admin-detail-modal";
import { AdminStatusPill } from "@/components/admin/ui/admin-status-pill";
import { CtaButton } from "@/components/landing/ui/cta-button";
import { PillBadge } from "@/components/landing/ui/pill-badge";
import type { CategoryRow } from "@/db/schema";
import { formatCurrency } from "@/lib/utils";
import type {
  ConnectedArtisanSummary,
  ConnectedServiceBookingSummary,
} from "../types";

export interface ServiceDetailModalProps {
  category: CategoryRow | null;
  onClose: () => void;
  connectedArtisans: ConnectedArtisanSummary[];
  connectedBookings: ConnectedServiceBookingSummary[];
  onEdit: (category: CategoryRow) => void;
}

/**
 * Layer 3 Progressive Detail Modal for a Service Category
 * Displays description, sub-services, connected Artisans, and recent Bookings.
 */
export function ServiceDetailModal({
  category,
  onClose,
  connectedArtisans,
  connectedBookings,
  onEdit,
}: ServiceDetailModalProps) {
  if (!category) return null;

  const subs = category.subServices || [];

  return (
    <AdminDetailModal
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      eyebrow="Service Category"
      title={category.title}
      subtitle={`/${category.slug} · Starting from ${formatCurrency(category.basePrice)}`}
      status={category.isActive ? "active" : "hidden"}
      footer={
        <>
          <CtaButton variant="secondary" size="xs" onClick={onClose}>
            Close
          </CtaButton>
          <CtaButton
            variant="primary"
            size="xs"
            onClick={() => {
              onClose();
              onEdit(category);
            }}
          >
            <Pencil className="h-3.5 w-3.5" />
            <span>Edit Service</span>
          </CtaButton>
        </>
      }
    >
      <AdminDetailGrid
        items={[
          { label: "Starting Price", value: formatCurrency(category.basePrice) },
          { label: "URL Slug", value: `/${category.slug}` },
          {
            label: "Sub-Services",
            value: `${subs.length} bookable option${subs.length === 1 ? "" : "s"}`,
          },
          {
            label: "Registered Artisans",
            value: `${connectedArtisans.length} artisan${connectedArtisans.length === 1 ? "" : "s"}`,
          },
        ]}
      />

      {category.description && (
        <div className="rounded-2xl border border-brand-100 bg-white/90 p-3.5">
          <span className="block font-display text-[10px] font-extrabold uppercase tracking-wider text-ink-muted">
            Description
          </span>
          <p className="mt-1 text-xs font-medium text-ink-primary leading-relaxed">
            {category.description}
          </p>
        </div>
      )}

      {/* Bookable Sub-Services */}
      <div className="rounded-2xl border-2 border-brand-100 bg-white/90 p-4 space-y-2.5">
        <span className="block font-display text-xs font-extrabold text-brand-950">
          Bookable Sub-Services ({subs.length})
        </span>
        {subs.length === 0 ? (
          <p className="text-xs font-medium text-ink-secondary">
            No sub-services added yet.
          </p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {subs.map((sub) => (
              <span
                key={sub}
                className="inline-flex items-center gap-1 rounded-pill border border-brand-100 bg-brand-50 px-2.5 py-0.5 font-display text-[11px] font-bold text-brand-700"
              >
                <CheckCircle2 className="h-3 w-3 text-brand-600 shrink-0" />
                <span>{sub}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Connected Artisans */}
      <div className="rounded-2xl border-2 border-brand-100 bg-white/90 p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Wrench className="h-4 w-4 text-brand-600" />
            <span className="font-display text-xs font-extrabold text-brand-950">
              Artisans in this Category
            </span>
            <PillBadge tone="sky" className="px-2 py-0.5 text-[10px]">
              {connectedArtisans.length}
            </PillBadge>
          </div>
          <Link
            href="/admin/user-management?view=artisans"
            className="inline-flex items-center gap-1 font-display text-[11px] font-extrabold text-brand-600 hover:text-brand-800"
          >
            <span>Open Artisans</span>
            <ArrowUpRight className="h-3 w-3" />
          </Link>
        </div>

        {connectedArtisans.length === 0 ? (
          <p className="text-xs font-medium text-ink-secondary">
            No artisans are linked to this service category yet.
          </p>
        ) : (
          <div className="divide-y divide-surface-frost">
            {connectedArtisans.slice(0, 4).map((art) => (
              <div
                key={art.id}
                className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
              >
                <div className="min-w-0">
                  <p className="truncate font-display text-xs font-extrabold text-brand-950">
                    {art.name}
                  </p>
                  <p className="truncate text-[11px] font-medium text-ink-secondary">
                    {art.trade} · {art.city} · {art.hourlyRate}/hr
                  </p>
                </div>
                <AdminStatusPill status={art.kycStatus} />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Recent Connected Bookings */}
      <div className="rounded-2xl border-2 border-brand-100 bg-white/90 p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarCheck className="h-4 w-4 text-brand-600" />
            <span className="font-display text-xs font-extrabold text-brand-950">
              Recent Bookings
            </span>
            <PillBadge tone="sky" className="px-2 py-0.5 text-[10px]">
              {connectedBookings.length}
            </PillBadge>
          </div>
          <Link
            href="/admin/bookings?status=all"
            className="inline-flex items-center gap-1 font-display text-[11px] font-extrabold text-brand-600 hover:text-brand-800"
          >
            <span>Open Bookings</span>
            <ArrowUpRight className="h-3 w-3" />
          </Link>
        </div>

        {connectedBookings.length === 0 ? (
          <p className="text-xs font-medium text-ink-secondary">
            No bookings placed under this service category yet.
          </p>
        ) : (
          <div className="divide-y divide-surface-frost">
            {connectedBookings.slice(0, 4).map((bk) => (
              <Link
                key={bk.id}
                href={`/admin/bookings?booking=${encodeURIComponent(bk.id)}`}
                className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0 rounded-xl hover:bg-surface-pearl/70 transition-colors"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] font-extrabold text-brand-700">
                      {bk.bookingCode}
                    </span>
                    <span className="truncate font-display text-xs font-bold text-brand-950">
                      {bk.clientName} → {bk.artisanName}
                    </span>
                  </div>
                  <p className="text-[11px] font-medium text-ink-secondary">
                    {bk.scheduledDate} · {formatCurrency(bk.agreedAmount)}
                  </p>
                </div>
                <AdminStatusPill status={bk.status} />
              </Link>
            ))}
          </div>
        )}
      </div>
    </AdminDetailModal>
  );
}
