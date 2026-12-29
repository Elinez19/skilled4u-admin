"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  Lock,
  Plus,
  RefreshCw,
} from "lucide-react";
import { AdminDialogModal } from "@/components/admin/ui/admin-dialog-modal";
import { AdminSearchInput } from "@/components/admin/ui/admin-form-controls";
import {
  AdminHeroBanner,
  AdminWorkspaceSlab,
} from "@/components/admin/ui/admin-hero-banner";
import { AdminHubCard } from "@/components/admin/ui/admin-hub-card";
import {
  AdminSegmentedTabs,
  type AdminTabOption,
} from "@/components/admin/ui/admin-segmented-tabs";
import { useAdminToast } from "@/components/admin/ui/admin-toast";
import { CtaButton } from "@/components/landing/ui/cta-button";
import type { PaymentRow } from "@/db/schema";
import { usePaymentsEscrow } from "@/hooks/admin/use-payments-escrow";
import { motionTokens } from "@/lib/motion";
import { formatCurrency } from "@/lib/utils";
import { PaymentDetailModal } from "./modals/payment-detail-modal";
import { PaymentRecordModal } from "./modals/payment-record-modal";
import { PaymentsEscrowTable } from "./payments-escrow-table";
import type { EscrowFilter, PaymentBookingOption } from "./types";

export interface PaymentsEscrowWorkspaceProps {
  initialPayments: PaymentRow[];
  bookings?: PaymentBookingOption[];
  initialStatusFilter?: EscrowFilter | null;
  gatewayMode?: "live" | "bachs_sandbox" | "mock_sandbox";
}

export function PaymentsEscrowWorkspace({
  initialPayments,
  bookings = [],
  initialStatusFilter = null,
  gatewayMode = "mock_sandbox",
}: PaymentsEscrowWorkspaceProps) {
  const {
    items,
    releasingId,
    verifyingId,
    reconciling,
    saving,
    handleReleaseEscrow,
    verifyPayment,
    runReconciliation,
    updateEscrowState,
    deletePayment,
    recordBookingDeposit,
    batchRelease,
    batchDelete,
    heldVolume,
    releasedVolume,
    totalFee,
  } = usePaymentsEscrow(initialPayments);

  const toast = useAdminToast();
  const tableSectionRef = React.useRef<HTMLDivElement | null>(null);

  // Layer 2: Progressive Disclosure — Table stays hidden until a money-flow card is clicked
  const [tableOpen, setTableOpen] = React.useState(initialStatusFilter !== null);
  const [filter, setFilter] = React.useState<EscrowFilter>(
    initialStatusFilter ?? "all"
  );
  const [search, setSearch] = React.useState("");
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);

  // Layer 3: Single-Action Modals & Confirm Dialogs
  const [recordModalOpen, setRecordModalOpen] = React.useState(false);
  const [viewingPayment, setViewingPayment] = React.useState<PaymentRow | null>(
    null
  );
  const [confirmRelease, setConfirmRelease] = React.useState<PaymentRow | null>(
    null
  );
  const [confirmDelete, setConfirmDelete] = React.useState<PaymentRow | null>(
    null
  );

  const openTable = React.useCallback((nextFilter: EscrowFilter) => {
    setTableOpen(true);
    setFilter(nextFilter);
    setSearch("");
    setSelectedIds([]);
    setTimeout(() => {
      tableSectionRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }, 60);
  }, []);

  const bookingsById = React.useMemo(() => {
    const map = new Map<string, PaymentBookingOption>();
    for (const b of bookings) {
      map.set(b.id, b);
    }
    return map;
  }, [bookings]);

  const heldCount = items.filter((p) => p.escrowStatus === "held").length;
  const releasedCount = items.filter((p) => p.escrowStatus === "released").length;
  const pendingCount = items.filter((p) => p.escrowStatus === "pending").length;

  const filteredPayments = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((p) => {
      const matchesStatus = filter === "all" || p.escrowStatus === filter;
      const matchesSearch =
        !q ||
        p.reference.toLowerCase().includes(q) ||
        p.clientName.toLowerCase().includes(q) ||
        p.artisanName.toLowerCase().includes(q);
      return matchesStatus && matchesSearch;
    });
  }, [items, filter, search]);

  const filterTabOptions: ReadonlyArray<AdminTabOption<EscrowFilter>> =
    React.useMemo(
      () => [
        { id: "all", label: "All", count: items.length },
        { id: "held", label: "Held in Escrow", count: heldCount },
        { id: "released", label: "Released", count: releasedCount },
        { id: "pending", label: "Pending", count: pendingCount },
      ],
      [items.length, heldCount, releasedCount, pendingCount]
    );

  const toggleSelectAllVisible = React.useCallback(
    (checked: boolean, visibleIds: string[]) => {
      if (checked) {
        setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
      } else {
        const removeSet = new Set(visibleIds);
        setSelectedIds((prev) => prev.filter((id) => !removeSet.has(id)));
      }
    },
    []
  );

  const toggleSelectOne = React.useCallback((id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]
    );
  }, []);

  const clearSelection = React.useCallback(() => setSelectedIds([]), []);

  return (
    <div className="space-y-3 sm:space-y-4">
      <AdminHeroBanner
        eyebrow={
          gatewayMode === "live"
            ? "Bachs.io Live • Escrow & 90/10 Payouts"
            : gatewayMode === "bachs_sandbox"
              ? "Bachs.io Sandbox • Escrow & 90/10 Payouts"
              : "Local Mock Mode (Set BACHS_SECRET_KEY) • Escrow & 90/10 Payouts"
        }
        eyebrowIcon="dot"
        headline="Payments & Escrow."
        highlightWords={["Payments", "Escrow."]}
        subtitle="Track customer booking deposits held safely in escrow and release 90% artisan payouts once jobs are completed."
        primaryCta={{
          label: "Record Deposit",
          onClick: () => setRecordModalOpen(true),
          variant: "primary",
          icon: <Plus className="h-4 w-4" />,
        }}
        secondaryCta={{
          label: reconciling ? "Syncing Bachs..." : "Sync & Reconcile",
          onClick: async () => {
            if (reconciling) return;
            const res = await runReconciliation();
            if (res.ok) {
              toast.success("Reconciliation Complete", res.message);
            } else {
              toast.error("Reconciliation Failed", res.message);
            }
          },
          variant: "secondary",
          icon: (
            <RefreshCw
              className={`h-4 w-4 ${reconciling ? "animate-spin" : ""}`}
            />
          ),
        }}
      />

      <AdminWorkspaceSlab tone="pearl" withPearlAsset>
        {/* LAYER 1: Progressive Money-Flow Hub */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <AdminHubCard
            title="Held in Escrow"
            description="Customer deposits safely held pending job completion."
            count={heldCount}
            countLabel={formatCurrency(heldVolume)}
            icon={<Lock className="h-4 w-4 text-accent-gold" />}
            ringTone="ink"
            alertBadge={heldCount > 0 ? "Ready for Payout" : "All Settled"}
            alertTone={heldCount > 0 ? "porcelain" : "sky"}
            isActive={tableOpen && filter === "held"}
            viewLabel="View Held Escrow"
            onView={() => openTable("held")}
          />

          <AdminHubCard
            title="Released Payouts"
            description="Settled jobs where the artisan received their 90% share."
            count={releasedCount}
            countLabel={formatCurrency(releasedVolume)}
            icon={<CheckCircle2 className="h-4 w-4 text-ink-on-blue" />}
            ringTone="blue"
            isActive={tableOpen && filter === "released"}
            viewLabel="View Released"
            onView={() => openTable("released")}
          />

          <AdminHubCard
            title="All Transactions"
            description="Full escrow ledger and 10% platform commission summary."
            count={items.length}
            countLabel={`10% Fee: ${formatCurrency(totalFee)}`}
            icon={<CreditCard className="h-4 w-4 text-brand-700" />}
            ringTone="porcelain"
            isActive={tableOpen && filter === "all"}
            viewLabel="View Ledger"
            onView={() => openTable("all")}
            addLabel="Record"
            onAdd={() => setRecordModalOpen(true)}
          />
        </div>

        {/* LAYER 2: On-Demand Minimal Paginated Table */}
        <div ref={tableSectionRef} className="mt-6 scroll-mt-24">
          <AnimatePresence mode="wait">
            {!tableOpen ? (
              <motion.div
                key="payments-hub-hint"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: motionTokens.duration.fast }}
                className="surface-gloss-card flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4"
              >
                <div className="space-y-0.5">
                  <p className="font-display text-sm font-extrabold text-brand-950">
                    Choose an escrow bucket above to inspect transactions
                  </p>
                  <p className="text-xs font-medium text-ink-secondary">
                    Open Held in Escrow to release completed artisan payouts, or click Record Deposit to log a booking payment.
                  </p>
                </div>
                <CtaButton
                  variant="secondary"
                  size="xs"
                  onClick={() => openTable("all")}
                  className="shrink-0"
                >
                  View Full Ledger
                </CtaButton>
              </motion.div>
            ) : (
              <motion.div
                key="payments-table-panel"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: motionTokens.duration.base }}
                className="space-y-4"
              >
                <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <CtaButton
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="h-10"
                      onClick={() => {
                        setTableOpen(false);
                        clearSelection();
                      }}
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      <span>Hide Table</span>
                    </CtaButton>

                    <AdminSegmentedTabs
                      options={filterTabOptions}
                      value={filter}
                      onChange={(next) => {
                        setFilter(next);
                        clearSelection();
                      }}
                      ariaLabel="Filter payments by escrow state"
                      layoutId="payments-escrow-filter-pill"
                    />
                  </div>

                  <AdminSearchInput
                    value={search}
                    onChange={setSearch}
                    placeholder="Search reference, customer, or artisan..."
                  />
                </div>

                <PaymentsEscrowTable
                  filteredPayments={filteredPayments}
                  selectedIds={selectedIds}
                  releasingId={releasingId}
                  onToggleSelectAll={toggleSelectAllVisible}
                  onToggleSelectOne={toggleSelectOne}
                  onClearSelection={clearSelection}
                  onBatchRelease={async () => {
                    const ids = [...selectedIds];
                    const result = await batchRelease(ids);
                    if (result.ok) {
                      toast.success("Payouts Released", result.message);
                    } else {
                      toast.error("Release Failed", result.message);
                    }
                    clearSelection();
                  }}
                  onBatchDelete={async () => {
                    const ids = [...selectedIds];
                    const result = await batchDelete(ids);
                    if (result.ok) {
                      toast.info("Records Removed", result.message);
                      clearSelection();
                    } else {
                      toast.error("Delete Blocked", result.message);
                    }
                  }}
                  onAddNewPayment={() => setRecordModalOpen(true)}
                  onViewPayment={(pay) => setViewingPayment(pay)}
                  onRequestRelease={(pay) => setConfirmRelease(pay)}
                  onMarkRefunded={async (pay) => {
                    const result = await updateEscrowState(pay.id, "refunded");
                    if (result.ok) {
                      toast.info(
                        "Marked Refunded",
                        `${pay.reference} updated to refunded.`
                      );
                    } else {
                      toast.error("Update Failed", result.message);
                    }
                  }}
                  onDeletePayment={(pay) => setConfirmDelete(pay)}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </AdminWorkspaceSlab>

      {/* LAYER 3: Single-Action Modals & Connected Detail View */}
      <PaymentRecordModal
        open={recordModalOpen}
        onOpenChange={setRecordModalOpen}
        bookings={bookings}
        saving={saving}
        onSubmit={async (values) => {
          const result = await recordBookingDeposit(values);
          if (result.ok) {
            toast.success("Deposit Recorded", result.message);
            return true;
          }
          toast.error("Recording Failed", result.message);
          return false;
        }}
      />

      <PaymentDetailModal
        payment={viewingPayment}
        onClose={() => setViewingPayment(null)}
        linkedBooking={
          viewingPayment?.bookingId
            ? bookingsById.get(viewingPayment.bookingId) ?? null
            : null
        }
        releasing={releasingId === viewingPayment?.id}
        verifying={verifyingId === viewingPayment?.id}
        onRequestRelease={(pay) => setConfirmRelease(pay)}
        onVerifyWithBachs={async (pay) => {
          const result = await verifyPayment(pay.id);
          if (result.ok) {
            toast.info("Bachs.io Sync", result.message);
          } else {
            toast.error("Sync Failed", result.message);
          }
        }}
      />

      <AdminDialogModal
        open={Boolean(confirmRelease)}
        onOpenChange={(open) => {
          if (!open) setConfirmRelease(null);
        }}
        eyebrow="Release Escrow Payout"
        title={`Release payout to ${confirmRelease?.artisanName}?`}
        description="Confirm the 90/10 settlement split below before disbursing funds from escrow."
        confirmLabel="Release 90% Payout"
        variant="success"
        confirmLoading={releasingId === confirmRelease?.id}
        onConfirm={async () => {
          if (!confirmRelease) return;
          const target = confirmRelease;
          const result = await handleReleaseEscrow(target.id);
          if (result.ok) {
            toast.success("Payout Released", result.message);
            setConfirmRelease(null);
          } else {
            toast.error("Release Failed", result.message);
          }
        }}
      >
        {confirmRelease && (
          <div className="space-y-2 rounded-2xl border border-brand-100 bg-surface-pearl/80 p-3.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-ink-secondary">Reference</span>
              <span className="font-mono font-extrabold text-brand-700">
                {confirmRelease.reference}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-semibold text-ink-secondary">Gross Deposit</span>
              <span className="font-display font-extrabold text-brand-950">
                {formatCurrency(confirmRelease.amount, confirmRelease.currency)}
              </span>
            </div>
            <div className="flex items-center justify-between border-t border-surface-frost pt-2">
              <span className="font-semibold text-ink-secondary">
                Artisan Payout (90%)
              </span>
              <span className="font-display text-sm font-extrabold text-brand-600">
                {formatCurrency(
                  confirmRelease.artisanPayout,
                  confirmRelease.currency
                )}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-semibold text-ink-secondary">
                Platform Fee (10%)
              </span>
              <span className="font-display font-extrabold text-brand-700">
                {formatCurrency(
                  confirmRelease.platformFee,
                  confirmRelease.currency
                )}
              </span>
            </div>
          </div>
        )}
      </AdminDialogModal>

      <AdminDialogModal
        open={Boolean(confirmDelete)}
        onOpenChange={(open) => {
          if (!open) setConfirmDelete(null);
        }}
        eyebrow="Remove Transaction"
        title={`Remove ${confirmDelete?.reference}?`}
        description="Permanently deletes unpaid or failed transaction records from NeonDB. Funded/settled escrow records are protected."
        confirmLabel="Remove Record"
        variant="danger"
        onConfirm={async () => {
          if (!confirmDelete) return;
          const target = confirmDelete;
          const result = await deletePayment(target.id);
          if (result.ok) {
            toast.info("Record Removed", `${target.reference} deleted.`);
            setConfirmDelete(null);
          } else {
            toast.error("Delete Blocked", result.message);
          }
        }}
      />
    </div>
  );
}
