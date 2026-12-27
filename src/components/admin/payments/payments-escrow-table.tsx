"use client";

import * as React from "react";
import {
  CalendarCheck,
  CheckCircle2,
  CreditCard,
  Eye,
  Plus,
  RotateCcw,
  Send,
  Trash2,
} from "lucide-react";
import { AdminActionMenu } from "@/components/admin/ui/admin-action-menu";
import {
  AdminCheckbox,
  AdminDataTable,
  AdminEmptyState,
  AdminTable,
  AdminTableBody,
  AdminTableCell,
  AdminTableHead,
  AdminTableHeader,
  AdminTablePagination,
  AdminTableRow,
} from "@/components/admin/ui/admin-data-table";
import { AdminStatusPill } from "@/components/admin/ui/admin-status-pill";
import { CtaButton } from "@/components/landing/ui/cta-button";
import { useTablePagination } from "@/hooks/admin/use-table-pagination";
import type { PaymentRow } from "@/db/schema";
import { formatCurrency } from "@/lib/utils";

export interface PaymentsEscrowTableProps {
  filteredPayments: PaymentRow[];
  selectedIds: string[];
  releasingId: string | null;
  onToggleSelectAll: (checked: boolean, visibleIds: string[]) => void;
  onToggleSelectOne: (id: string) => void;
  onClearSelection: () => void;
  onBatchRelease: () => void;
  onBatchDelete: () => void;
  onAddNewPayment: () => void;
  onViewPayment: (pay: PaymentRow) => void;
  onRequestRelease: (pay: PaymentRow) => void;
  onMarkRefunded: (pay: PaymentRow) => void;
  onDeletePayment: (pay: PaymentRow) => void;
}

export function PaymentsEscrowTable({
  filteredPayments,
  selectedIds,
  releasingId,
  onToggleSelectAll,
  onToggleSelectOne,
  onClearSelection,
  onBatchRelease,
  onBatchDelete,
  onAddNewPayment,
  onViewPayment,
  onRequestRelease,
  onMarkRefunded,
  onDeletePayment,
}: PaymentsEscrowTableProps) {
  const {
    page,
    totalPages,
    totalItems,
    startIndex,
    endIndex,
    paginatedItems,
    setPage,
  } = useTablePagination(filteredPayments, { pageSize: 8 });

  const visibleIds = paginatedItems.map((p) => p.id);
  const allSelected =
    paginatedItems.length > 0 &&
    paginatedItems.every((p) => selectedIds.includes(p.id));
  const someSelected =
    paginatedItems.some((p) => selectedIds.includes(p.id)) && !allSelected;

  return (
    <AdminDataTable
      title="Escrow & Payout Ledger"
      subtitle="Customer booking deposits and 90/10 artisan payouts. Click a reference to view the full split and linked booking."
      badge={`${filteredPayments.length} Total`}
      selectedCount={selectedIds.length}
      bulkActions={
        <>
          <CtaButton variant="secondary" size="xs" onClick={onBatchRelease}>
            <CheckCircle2 className="h-3.5 w-3.5 text-accent-success" />
            <span>Release Selected</span>
          </CtaButton>
          <CtaButton
            variant="secondary"
            size="xs"
            className="text-accent-error hover:border-accent-error/40 hover:text-accent-error"
            onClick={onBatchDelete}
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Remove Selected</span>
          </CtaButton>
          <button
            type="button"
            onClick={onClearSelection}
            className="text-xs font-bold text-ink-secondary hover:text-brand-900 transition-colors px-1 cursor-pointer"
          >
            Clear
          </button>
        </>
      }
      headerAction={
        <CtaButton variant="primary" size="xs" onClick={onAddNewPayment}>
          <Plus className="h-3.5 w-3.5" />
          <span>Record Deposit</span>
        </CtaButton>
      }
      footer={
        <AdminTablePagination
          page={page}
          totalPages={totalPages}
          totalItems={totalItems}
          startIndex={startIndex}
          endIndex={endIndex}
          onPageChange={setPage}
          itemLabel="transactions"
        />
      }
    >
      {filteredPayments.length === 0 ? (
        <AdminEmptyState
          title="No Matching Transactions"
          description="Try clearing your search or status filter, or record an escrow deposit for a booking."
          icon={<CreditCard className="h-5 w-5 text-accent-sky" />}
          action={
            <CtaButton variant="primary" size="xs" onClick={onAddNewPayment}>
              <Plus className="h-3.5 w-3.5" />
              <span>Record Deposit</span>
            </CtaButton>
          }
        />
      ) : (
        <AdminTable>
          <AdminTableHeader>
            <AdminTableRow>
              <AdminTableHead className="w-10">
                <AdminCheckbox
                  aria-label="Select visible transactions"
                  checked={allSelected}
                  indeterminate={someSelected}
                  onChange={(e) =>
                    onToggleSelectAll(e.target.checked, visibleIds)
                  }
                />
              </AdminTableHead>
              <AdminTableHead>Reference</AdminTableHead>
              <AdminTableHead>Artisan</AdminTableHead>
              <AdminTableHead>Amount</AdminTableHead>
              <AdminTableHead>Escrow Status</AdminTableHead>
              <AdminTableHead className="text-right">Actions</AdminTableHead>
            </AdminTableRow>
          </AdminTableHeader>
          <AdminTableBody>
            {paginatedItems.map((pay) => (
              <AdminTableRow
                key={pay.id}
                isSelected={selectedIds.includes(pay.id)}
              >
                <AdminTableCell className="w-10">
                  <AdminCheckbox
                    aria-label={`Select transaction ${pay.reference}`}
                    checked={selectedIds.includes(pay.id)}
                    onChange={() => onToggleSelectOne(pay.id)}
                  />
                </AdminTableCell>

                <AdminTableCell className="whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => onViewPayment(pay)}
                    className="text-left group cursor-pointer focus:outline-none"
                  >
                    <span className="font-mono text-xs font-extrabold text-brand-700 group-hover:text-brand-500 transition-colors">
                      {pay.reference}
                    </span>
                  </button>
                </AdminTableCell>

                <AdminTableCell className="font-display text-xs sm:text-sm font-extrabold text-brand-950 whitespace-nowrap">
                  {pay.artisanName}
                </AdminTableCell>

                <AdminTableCell className="font-display text-xs sm:text-sm font-extrabold text-brand-950 whitespace-nowrap">
                  {formatCurrency(pay.amount, pay.currency)}
                </AdminTableCell>

                <AdminTableCell>
                  <AdminStatusPill status={pay.escrowStatus} />
                </AdminTableCell>

                <AdminTableCell className="text-right whitespace-nowrap">
                  <AdminActionMenu
                    label={pay.reference}
                    ariaLabel={`Actions for transaction ${pay.reference}`}
                    items={[
                      {
                        id: "view",
                        label: "View Details & Split",
                        icon: <Eye className="h-3.5 w-3.5" />,
                        variant: "primary",
                        onClick: () => onViewPayment(pay),
                      },
                      ...(pay.escrowStatus === "held"
                        ? [
                            {
                              id: "release",
                              label: "Release 90% Payout",
                              icon: <Send className="h-3.5 w-3.5" />,
                              disabled: releasingId === pay.id,
                              onClick: () => onRequestRelease(pay),
                            },
                          ]
                        : []),
                      ...(pay.bookingId
                        ? [
                            {
                              id: "booking",
                              label: "Open Linked Booking",
                              icon: <CalendarCheck className="h-3.5 w-3.5" />,
                              href: `/admin/bookings?booking=${encodeURIComponent(pay.bookingId)}`,
                            },
                          ]
                        : []),
                      ...(pay.escrowStatus !== "refunded" &&
                      pay.escrowStatus !== "released"
                        ? [
                            {
                              id: "refund",
                              label: "Mark Refunded",
                              icon: <RotateCcw className="h-3.5 w-3.5" />,
                              onClick: () => onMarkRefunded(pay),
                            },
                          ]
                        : []),
                      {
                        id: "delete",
                        label: "Remove Record",
                        icon: <Trash2 className="h-3.5 w-3.5" />,
                        variant: "danger",
                        dividerBefore: true,
                        onClick: () => onDeletePayment(pay),
                      },
                    ]}
                  />
                </AdminTableCell>
              </AdminTableRow>
            ))}
          </AdminTableBody>
        </AdminTable>
      )}
    </AdminDataTable>
  );
}
