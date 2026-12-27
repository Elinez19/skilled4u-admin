"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  CalendarCheck,
  KeyRound,
  LogOut,
  Mail,
  Pencil,
  ShieldCheck,
  Star,
} from "lucide-react";
import {
  AdminDetailGrid,
  AdminDetailModal,
} from "@/components/admin/ui/admin-detail-modal";
import { AdminStatusPill } from "@/components/admin/ui/admin-status-pill";
import { CtaButton } from "@/components/landing/ui/cta-button";
import { PillBadge } from "@/components/landing/ui/pill-badge";
import type { ArtisanRow } from "@/db/schema";
import { formatCurrency } from "@/lib/utils";
import type {
  AdminRecord,
  ConnectedBookingSummary,
  CustomerRecord,
} from "../types";

export type DetailTarget =
  | { kind: "customer"; record: CustomerRecord }
  | { kind: "artisan"; record: ArtisanRow }
  | { kind: "admin"; record: AdminRecord }
  | null;

export interface UserDetailModalProps {
  target: DetailTarget;
  onClose: () => void;
  connectedBookings: ConnectedBookingSummary[];
  busyId: string | null;
  onEditCustomer: (customer: CustomerRecord) => void;
  onEditArtisan: (artisan: ArtisanRow) => void;
  onReviewKyc: (artisan: ArtisanRow) => void;
  onEditAdmin: (admin: AdminRecord) => void;
  onRevokeSessions: (id: string) => void;
  onResetPassword: (id: string) => void;
  onResendInvite: (id: string) => void;
}

/**
 * Layer 3 Progressive Detail View
 * Reveals full profile details, connected Bookings, and focused secondary actions
 * without crowding the main table.
 */
export function UserDetailModal({
  target,
  onClose,
  connectedBookings,
  busyId,
  onEditCustomer,
  onEditArtisan,
  onReviewKyc,
  onEditAdmin,
  onRevokeSessions,
  onResetPassword,
  onResendInvite,
}: UserDetailModalProps) {
  if (!target) return null;

  if (target.kind === "customer") {
    const cust = target.record;
    return (
      <AdminDetailModal
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        eyebrow="Customer Profile"
        title={cust.name}
        subtitle={`${cust.email} · ${cust.phone}`}
        status={cust.status}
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
                onEditCustomer(cust);
              }}
            >
              <Pencil className="h-3.5 w-3.5" />
              <span>Edit Customer</span>
            </CtaButton>
          </>
        }
      >
        <AdminDetailGrid
          items={[
            { label: "Email Address", value: cust.email },
            { label: "Phone Number", value: cust.phone },
            { label: "City / Area", value: cust.city },
            { label: "Joined", value: cust.joinedAt },
          ]}
        />

        <ConnectedBookingsBlock
          heading="Recent Bookings"
          emptyText="This customer has not placed any bookings yet."
          bookings={connectedBookings}
        />
      </AdminDetailModal>
    );
  }

  if (target.kind === "artisan") {
    const art = target.record;
    return (
      <AdminDetailModal
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        eyebrow="Artisan Profile"
        title={art.name}
        subtitle={`${art.trade} · ${art.city}`}
        status={art.kycStatus}
        avatar={
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={art.profileImage}
            alt={art.name}
            className="h-12 w-12 rounded-2xl object-cover border-2 border-brand-200 shadow-gloss-card"
          />
        }
        footer={
          <>
            <CtaButton variant="secondary" size="xs" onClick={onClose}>
              Close
            </CtaButton>
            <CtaButton
              variant="secondary"
              size="xs"
              onClick={() => {
                onClose();
                onEditArtisan(art);
              }}
            >
              <Pencil className="h-3.5 w-3.5" />
              <span>Edit Profile</span>
            </CtaButton>
            <CtaButton
              variant="primary"
              size="xs"
              onClick={() => {
                onClose();
                onReviewKyc(art);
              }}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>
                {art.kycStatus === "verified" ? "Manage KYC" : "Review KYC"}
              </span>
            </CtaButton>
          </>
        }
      >
        <AdminDetailGrid
          items={[
            { label: "Email Address", value: art.email },
            { label: "Phone Number", value: art.phone },
            { label: "Hourly Rate", value: `${art.hourlyRate}/hr` },
            {
              label: "Availability",
              value: art.isOnline ? "Available Online" : "Offline",
            },
            {
              label: "Rating & Jobs",
              value: (
                <span className="inline-flex items-center gap-1">
                  <Star className="h-3.5 w-3.5 fill-accent-gold text-accent-gold" />
                  <span>
                    {art.rating.toFixed(1)} ({art.reviewsCount} reviews ·{" "}
                    {art.completedJobs} jobs)
                  </span>
                </span>
              ),
            },
            { label: "NIN Reference", value: art.ninNumber || "Not submitted" },
            { label: "Payout Bank", value: art.bankName || "Not set" },
            {
              label: "Account Number",
              value: art.bankAccountNumber || "Not set",
            },
          ]}
        />

        {art.kycRejectionReason && (
          <div className="rounded-2xl border-2 border-rose-200 bg-rose-50/80 p-3.5 text-xs text-rose-950">
            <span className="font-display font-extrabold block">
              KYC Rejection Note
            </span>
            <p className="mt-0.5 font-medium">{art.kycRejectionReason}</p>
          </div>
        )}

        <ConnectedBookingsBlock
          heading="Assigned Bookings"
          emptyText="No bookings have been assigned to this artisan yet."
          bookings={connectedBookings}
        />
      </AdminDetailModal>
    );
  }

  const adm = target.record;
  const isBusy = busyId === adm.id;

  return (
    <AdminDetailModal
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      eyebrow="Administrator"
      title={adm.name}
      subtitle={`${adm.roleTitle} · ${adm.email}`}
      status={adm.status}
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
              onEditAdmin(adm);
            }}
          >
            <Pencil className="h-3.5 w-3.5" />
            <span>Edit Admin</span>
          </CtaButton>
        </>
      }
    >
      <AdminDetailGrid
        items={[
          { label: "Email Address", value: adm.email },
          { label: "Phone Number", value: adm.phone || "—" },
          {
            label: "Access Scope",
            value: adm.adminScope.replace(/_/g, " "),
          },
          {
            label: "Security Standing",
            value: adm.mustChangePassword
              ? "Must change password on next login"
              : adm.lastActive,
          },
          { label: "Role Title", value: adm.roleTitle },
          { label: "Permissions Scope", value: adm.permissions },
        ]}
      />

      {/* Focused Account Security Controls (Moved out of the main table menu) */}
      <div className="rounded-2xl border-2 border-brand-100 bg-surface-pearl/70 p-4 space-y-2.5">
        <span className="block font-display text-[11px] font-extrabold uppercase tracking-wider text-brand-700">
          Account Security Actions
        </span>
        <div className="flex flex-wrap gap-2">
          <CtaButton
            type="button"
            variant="secondary"
            size="xs"
            disabled={isBusy}
            onClick={() => onRevokeSessions(adm.id)}
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Force Sign-Out</span>
          </CtaButton>
          <CtaButton
            type="button"
            variant="secondary"
            size="xs"
            disabled={isBusy}
            onClick={() => onResetPassword(adm.id)}
          >
            <Mail className="h-3.5 w-3.5" />
            <span>Send Password Reset</span>
          </CtaButton>
          <CtaButton
            type="button"
            variant="secondary"
            size="xs"
            disabled={isBusy}
            onClick={() => onResendInvite(adm.id)}
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span>Resend Temp Password</span>
          </CtaButton>
        </div>
      </div>
    </AdminDetailModal>
  );
}

function ConnectedBookingsBlock({
  heading,
  emptyText,
  bookings,
}: {
  heading: string;
  emptyText: string;
  bookings: ConnectedBookingSummary[];
}) {
  return (
    <div className="rounded-2xl border-2 border-brand-100 bg-white/90 p-4 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CalendarCheck className="h-4 w-4 text-brand-600" />
          <span className="font-display text-xs font-extrabold text-brand-950">
            {heading}
          </span>
          <PillBadge tone="sky" className="px-2 py-0.5 text-[10px]">
            {bookings.length}
          </PillBadge>
        </div>

        <Link
          href="/admin/bookings"
          className="inline-flex items-center gap-1 font-display text-[11px] font-extrabold text-brand-600 hover:text-brand-800"
        >
          <span>Open Bookings</span>
          <ArrowUpRight className="h-3 w-3" />
        </Link>
      </div>

      {bookings.length === 0 ? (
        <p className="text-xs font-medium text-ink-secondary">{emptyText}</p>
      ) : (
        <div className="divide-y divide-surface-frost">
          {bookings.slice(0, 4).map((bk) => (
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
                    {bk.serviceTitle}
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
  );
}
