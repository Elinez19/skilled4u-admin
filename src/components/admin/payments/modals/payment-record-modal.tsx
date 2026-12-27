"use client";

import * as React from "react";
import { CreditCard } from "lucide-react";
import { AdminFormModal } from "@/components/admin/ui/admin-form-modal";
import { AdminSelectField } from "@/components/admin/ui/admin-form-controls";
import { formatCurrency } from "@/lib/utils";
import { CHANNEL_OPTIONS } from "../constants";
import type {
  PaymentBookingOption,
  PaymentChannel,
  RecordDepositValues,
} from "../types";

export interface PaymentRecordModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bookings: PaymentBookingOption[];
  saving: boolean;
  onSubmit: (values: RecordDepositValues) => Promise<boolean>;
}

const DEPOSIT_STATE_OPTIONS = [
  { id: "held", label: "Held in Escrow (Funded)" },
  { id: "pending", label: "Pending Customer Payment" },
] as const;

type DepositStateChoice = "held" | "pending";

function buildInitialDeposit(
  bookings: PaymentBookingOption[]
): {
  bookingId: string;
  paymentMethod: PaymentChannel;
  depositState: DepositStateChoice;
} {
  const unpaidFirst =
    bookings.find((b) => b.paymentStatus === "unpaid") || bookings[0];
  return {
    bookingId: unpaidFirst?.id || "",
    paymentMethod: "card",
    depositState: "held",
  };
}

/**
 * Single-Action Modal: Record Escrow Deposit for an Existing Booking
 * Pulls real bookings directly from PostgreSQL and computes the 90/10 split automatically.
 */
export function PaymentRecordModal(props: PaymentRecordModalProps) {
  const formKey = props.open ? "record-deposit-open" : "closed";
  return <PaymentRecordModalInner key={formKey} {...props} />;
}

function PaymentRecordModalInner({
  open,
  onOpenChange,
  bookings,
  saving,
  onSubmit,
}: PaymentRecordModalProps) {
  const [state, setState] = React.useState(() => buildInitialDeposit(bookings));

  const sortedBookings = React.useMemo(() => {
    return [...bookings].sort((a, b) => {
      const aUnpaid = a.paymentStatus === "unpaid" ? 1 : 0;
      const bUnpaid = b.paymentStatus === "unpaid" ? 1 : 0;
      return bUnpaid - aUnpaid;
    });
  }, [bookings]);

  const bookingOptions = React.useMemo(
    () =>
      sortedBookings.map((b) => ({
        id: b.id,
        label: `${b.bookingCode} — ${b.clientName} → ${b.artisanName} (${formatCurrency(b.agreedAmount)})`,
      })),
    [sortedBookings]
  );

  const selectedBooking = React.useMemo(
    () => bookings.find((b) => b.id === state.bookingId) ?? null,
    [bookings, state.bookingId]
  );

  const gross = selectedBooking?.agreedAmount || 0;
  const platformFee = Math.round(gross * 0.1);
  const artisanPayout = gross - platformFee;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!state.bookingId) return;
    const ok = await onSubmit({
      bookingId: state.bookingId,
      paymentMethod: state.paymentMethod,
      simulateEscrowed: state.depositState === "held",
    });
    if (ok) {
      onOpenChange(false);
    }
  };

  return (
    <AdminFormModal
      open={open}
      onOpenChange={onOpenChange}
      eyebrow="Escrow Ledger"
      title="Record Escrow Deposit"
      description="Link a customer payment directly to a booking. Amount, client, and artisan are pulled automatically from the booking."
      icon={<CreditCard className="h-5 w-5" />}
      submitLabel="Record Escrow Deposit"
      saving={saving}
      submitDisabled={!state.bookingId}
      onSubmit={handleSubmit}
    >
      <div className="space-y-3.5">
        {bookingOptions.length > 0 ? (
          <AdminSelectField
            label="Select Booking"
            options={bookingOptions}
            value={state.bookingId}
            onChange={(bookingId) =>
              setState((prev) => ({ ...prev, bookingId }))
            }
            hint="Unpaid bookings appear at the top."
          />
        ) : (
          <div className="rounded-2xl border-2 border-amber-200 bg-amber-50/80 p-3.5 text-xs font-semibold text-amber-950">
            No bookings found in the database. Create a booking first in Bookings before recording an escrow payment.
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <AdminSelectField<PaymentChannel>
            label="Payment Method"
            options={CHANNEL_OPTIONS}
            value={state.paymentMethod}
            onChange={(paymentMethod) =>
              setState((prev) => ({ ...prev, paymentMethod }))
            }
          />
          <AdminSelectField<DepositStateChoice>
            label="Initial Escrow State"
            options={DEPOSIT_STATE_OPTIONS}
            value={state.depositState}
            onChange={(depositState) =>
              setState((prev) => ({ ...prev, depositState }))
            }
          />
        </div>

        {selectedBooking && (
          <div className="surface-slab-ink rounded-2xl border border-brand-700 p-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2 text-ink-on-blue-muted">
              <span>Service: {selectedBooking.serviceTitle}</span>
              <span className="font-display font-extrabold text-white">
                {formatCurrency(gross)}
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-brand-800 pt-2">
              <span className="font-semibold text-ink-on-blue-muted">
                Artisan Payout (90%):{" "}
                <strong className="font-display text-accent-sky">
                  {formatCurrency(artisanPayout)}
                </strong>
              </span>
              <span className="font-semibold text-ink-on-blue-muted">
                Platform Fee (10%):{" "}
                <strong className="font-display text-accent-gold">
                  {formatCurrency(platformFee)}
                </strong>
              </span>
            </div>
          </div>
        )}
      </div>
    </AdminFormModal>
  );
}
