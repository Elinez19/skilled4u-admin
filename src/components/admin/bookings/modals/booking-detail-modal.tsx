"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  CalendarCheck,
  CheckCircle2,
  CreditCard,
  Pencil,
  Play,
  Users,
  Wrench,
} from "lucide-react";
import {
  AdminDetailGrid,
  AdminDetailModal,
} from "@/components/admin/ui/admin-detail-modal";
import { AdminStatusPill } from "@/components/admin/ui/admin-status-pill";
import { CtaButton } from "@/components/landing/ui/cta-button";
import type { BookingRow } from "@/db/schema";
import { formatCurrency } from "@/lib/utils";
import type { ConnectedPaymentSummary } from "../types";

export interface BookingDetailModalProps {
  booking: BookingRow | null;
  onClose: () => void;
  connectedPayment: ConnectedPaymentSummary | null;
  busy: boolean;
  onEdit: (booking: BookingRow) => void;
  onAdvanceStatus: (booking: BookingRow, nextStatus: string) => void;
}

export function resolveNextBookingStep(
  status: string
): { nextStatus: string; label: string; icon: React.ReactNode } | null {
  switch (status) {
    case "pending":
      return {
        nextStatus: "accepted",
        label: "Accept Booking",
        icon: <CalendarCheck className="h-3.5 w-3.5" />,
      };
    case "accepted":
      return {
        nextStatus: "in_progress",
        label: "Start Job",
        icon: <Play className="h-3.5 w-3.5" />,
      };
    case "in_progress":
      return {
        nextStatus: "completed",
        label: "Mark Completed",
        icon: <CheckCircle2 className="h-3.5 w-3.5" />,
      };
    default:
      return null;
  }
}

/**
 * Layer 3 Progressive Detail View for a Booking
 * Displays full schedule, address, connected Customer, connected Artisan, and linked Escrow Payment.
 */
export function BookingDetailModal({
  booking,
  onClose,
  connectedPayment,
  busy,
  onEdit,
  onAdvanceStatus,
}: BookingDetailModalProps) {
  if (!booking) return null;

  const nextStep = resolveNextBookingStep(booking.status);

  return (
    <AdminDetailModal
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      eyebrow={`Booking ${booking.bookingCode}`}
      title={booking.serviceTitle}
      subtitle={`${booking.scheduledDate} · ${booking.scheduledTime} · ${formatCurrency(booking.agreedAmount)}`}
      status={booking.status}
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
              onEdit(booking);
            }}
          >
            <Pencil className="h-3.5 w-3.5" />
            <span>Edit Booking</span>
          </CtaButton>
          {nextStep && (
            <CtaButton
              variant="primary"
              size="xs"
              disabled={busy}
              onClick={() => onAdvanceStatus(booking, nextStep.nextStatus)}
            >
              {nextStep.icon}
              <span>{nextStep.label}</span>
            </CtaButton>
          )}
        </>
      }
    >
      <AdminDetailGrid
        items={[
          { label: "Booking Code", value: booking.bookingCode },
          { label: "Agreed Amount", value: formatCurrency(booking.agreedAmount) },
          { label: "Scheduled Date", value: booking.scheduledDate },
          { label: "Time Window", value: booking.scheduledTime },
          { label: "Service Address", value: booking.address },
          {
            label: "Payment Status",
            value: <AdminStatusPill status={booking.paymentStatus} />,
          },
        ]}
      />

      {/* Connected People: Customer & Artisan */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="rounded-2xl border-2 border-brand-100 bg-white/90 p-3.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-display text-[11px] font-extrabold uppercase tracking-wider text-brand-700">
              <Users className="h-3.5 w-3.5" />
              <span>Customer</span>
            </span>
            <Link
              href="/admin/user-management?view=customers"
              className="inline-flex items-center gap-0.5 font-display text-[10px] font-extrabold text-brand-600 hover:text-brand-800"
            >
              <span>Directory</span>
              <ArrowUpRight className="h-3 w-3" />
            </Link>
          </div>
          <p className="font-display text-xs sm:text-sm font-extrabold text-brand-950">
            {booking.clientName}
          </p>
          <p className="text-[11px] font-medium text-ink-secondary truncate">
            {booking.clientEmail}
          </p>
          <p className="text-[11px] font-medium text-ink-secondary">
            {booking.clientPhone}
          </p>
        </div>

        <div className="rounded-2xl border-2 border-brand-100 bg-white/90 p-3.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-display text-[11px] font-extrabold uppercase tracking-wider text-brand-700">
              <Wrench className="h-3.5 w-3.5" />
              <span>Assigned Artisan</span>
            </span>
            <Link
              href="/admin/user-management?view=artisans"
              className="inline-flex items-center gap-0.5 font-display text-[10px] font-extrabold text-brand-600 hover:text-brand-800"
            >
              <span>Directory</span>
              <ArrowUpRight className="h-3 w-3" />
            </Link>
          </div>
          <p className="font-display text-xs sm:text-sm font-extrabold text-brand-950">
            {booking.artisanName}
          </p>
          <p className="text-[11px] font-medium text-ink-secondary">
            Service: {booking.serviceTitle}
          </p>
        </div>
      </div>

      {/* Connected Escrow Payment */}
      <div className="rounded-2xl border-2 border-brand-100 bg-white/90 p-4 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-display text-xs font-extrabold text-brand-950">
            <CreditCard className="h-4 w-4 text-brand-600" />
            <span>Linked Escrow Payment</span>
          </span>
          <Link
            href="/admin/payments"
            className="inline-flex items-center gap-1 font-display text-[11px] font-extrabold text-brand-600 hover:text-brand-800"
          >
            <span>Open Payments</span>
            <ArrowUpRight className="h-3 w-3" />
          </Link>
        </div>

        {connectedPayment ? (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div>
              <p className="font-mono text-xs font-extrabold text-brand-700">
                {connectedPayment.reference}
              </p>
              <p className="text-[11px] font-semibold text-ink-secondary">
                Gross {formatCurrency(connectedPayment.amount, connectedPayment.currency)}{" "}
                · Artisan 90%:{" "}
                {formatCurrency(
                  connectedPayment.artisanPayout,
                  connectedPayment.currency
                )}
              </p>
            </div>
            <AdminStatusPill status={connectedPayment.escrowStatus} />
          </div>
        ) : (
          <p className="text-xs font-medium text-ink-secondary">
            No escrow payment recorded for this booking yet.
          </p>
        )}
      </div>
    </AdminDetailModal>
  );
}
