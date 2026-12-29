"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarCheck,
  RefreshCw,
  Send,
  Wrench,
} from "lucide-react";
import {
  AdminDetailGrid,
  AdminDetailModal,
} from "@/components/admin/ui/admin-detail-modal";
import { AdminStatusPill } from "@/components/admin/ui/admin-status-pill";
import { CtaButton } from "@/components/landing/ui/cta-button";
import type { PaymentRow } from "@/db/schema";
import { formatCurrency } from "@/lib/utils";
import type { PaymentBookingOption } from "../types";

export interface PaymentDetailModalProps {
  payment: PaymentRow | null;
  onClose: () => void;
  linkedBooking: PaymentBookingOption | null;
  releasing: boolean;
  verifying?: boolean;
  onRequestRelease: (payment: PaymentRow) => void;
  onVerifyWithBachs?: (payment: PaymentRow) => void;
}

/**
 * Layer 3 Progressive Detail Modal for an Escrow Transaction
 * Displays the 90/10 split breakdown and links directly to the Booking & Artisan.
 */
export function PaymentDetailModal({
  payment,
  onClose,
  linkedBooking,
  releasing,
  verifying = false,
  onRequestRelease,
  onVerifyWithBachs,
}: PaymentDetailModalProps) {
  if (!payment) return null;

  const canRelease =
    payment.escrowStatus === "held" && payment.status === "escrowed";
  const canSync =
    Boolean(onVerifyWithBachs) &&
    (payment.status === "initialized" || payment.status === "settling");

  return (
    <AdminDetailModal
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      eyebrow="Escrow Transaction"
      title={payment.reference}
      subtitle={`${payment.clientName} → ${payment.artisanName}`}
      status={payment.escrowStatus}
      footer={
        <>
          <CtaButton variant="secondary" size="xs" onClick={onClose}>
            Close
          </CtaButton>
          {canSync && onVerifyWithBachs && (
            <CtaButton
              variant="secondary"
              size="xs"
              disabled={verifying}
              onClick={() => onVerifyWithBachs(payment)}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${verifying ? "animate-spin" : ""}`}
              />
              <span>{verifying ? "Syncing..." : "Sync with Bachs"}</span>
            </CtaButton>
          )}
          {canRelease && (
            <CtaButton
              variant="primary"
              size="xs"
              disabled={releasing}
              onClick={() => {
                onClose();
                onRequestRelease(payment);
              }}
            >
              <Send className="h-3.5 w-3.5" />
              <span>Release 90% Payout</span>
            </CtaButton>
          )}
        </>
      }
    >
      <AdminDetailGrid
        items={[
          {
            label: "Gross Amount",
            value: formatCurrency(payment.amount, payment.currency),
          },
          {
            label: "Artisan Payout (90%)",
            value: (
              <span className="text-brand-700">
                {formatCurrency(payment.artisanPayout, payment.currency)}
              </span>
            ),
          },
          {
            label: "Platform Fee (10%)",
            value: formatCurrency(payment.platformFee, payment.currency),
          },
          {
            label: "Payment Channel",
            value: payment.paymentMethod.replace(/_/g, " ").toUpperCase(),
          },
          { label: "Customer", value: `${payment.clientName} (${payment.clientEmail})` },
          {
            label: "Gateway Status",
            value: payment.status.replace(/_/g, " ").toUpperCase(),
          },
          {
            label: "Checkout / Charge ID",
            value:
              payment.bachsChargeId ||
              payment.bachsCheckoutSessionId ||
              payment.bachsTransactionId ||
              "Manual / Local Sandbox",
          },
          ...(payment.bachsPayoutId
            ? [
                {
                  label: "Bachs Payout ID",
                  value: payment.bachsPayoutId,
                },
              ]
            : []),
          ...(payment.bachsRefundId
            ? [
                {
                  label: "Bachs Refund ID",
                  value: payment.bachsRefundId,
                },
              ]
            : []),
        ]}
      />

      {payment.payoutFailureReason && (
        <div className="flex items-start gap-2 rounded-2xl border border-accent-error/30 bg-accent-error/5 p-3 text-xs text-accent-error">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-display font-extrabold">Gateway Notice</p>
            <p className="font-medium">{payment.payoutFailureReason}</p>
          </div>
        </div>
      )}

      {/* Connected Booking */}
      <div className="rounded-2xl border-2 border-brand-100 bg-white/90 p-3.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-display text-xs font-extrabold text-brand-950">
            <CalendarCheck className="h-4 w-4 text-brand-600" />
            <span>Linked Booking</span>
          </span>
          {linkedBooking && (
            <Link
              href={`/admin/bookings?booking=${encodeURIComponent(linkedBooking.id)}`}
              className="inline-flex items-center gap-1 font-display text-[11px] font-extrabold text-brand-600 hover:text-brand-800"
            >
              <span>Inspect Booking</span>
              <ArrowUpRight className="h-3 w-3" />
            </Link>
          )}
        </div>

        {linkedBooking ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-mono text-xs font-extrabold text-brand-700">
                {linkedBooking.bookingCode}
              </p>
              <p className="text-[11px] font-semibold text-ink-secondary">
                {linkedBooking.serviceTitle}
              </p>
            </div>
            <AdminStatusPill status={linkedBooking.status} />
          </div>
        ) : (
          <p className="text-xs font-medium text-ink-secondary">
            Standalone transaction (not linked to a booking ID).
          </p>
        )}
      </div>

      {/* Connected Artisan Beneficiary */}
      <div className="flex items-center justify-between gap-3 rounded-2xl border-2 border-brand-100 bg-white/90 p-3.5">
        <div className="flex items-center gap-2 min-w-0">
          <Wrench className="h-4 w-4 text-brand-600 shrink-0" />
          <div className="min-w-0">
            <span className="block font-display text-[10px] font-extrabold uppercase tracking-wider text-ink-muted">
              Artisan Beneficiary
            </span>
            <p className="truncate font-display text-xs sm:text-sm font-extrabold text-brand-950">
              {payment.artisanName}
            </p>
          </div>
        </div>
        <Link
          href="/admin/user-management?view=artisans"
          className="inline-flex items-center gap-1 font-display text-[11px] font-extrabold text-brand-600 hover:text-brand-800 shrink-0"
        >
          <span>View Artisans</span>
          <ArrowUpRight className="h-3 w-3" />
        </Link>
      </div>
    </AdminDetailModal>
  );
}
