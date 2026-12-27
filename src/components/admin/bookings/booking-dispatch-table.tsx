"use client";

import * as React from "react";
import {
  CalendarCheck,
  CheckCircle2,
  Eye,
  Pencil,
  Plus,
  Trash2,
  XCircle,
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
import type { BookingRow } from "@/db/schema";
import { resolveNextBookingStep } from "./modals/booking-detail-modal";

export interface BookingDispatchTableProps {
  filteredBookings: BookingRow[];
  selectedIds: string[];
  busyId: string | null;
  onToggleSelectAll: (checked: boolean, visibleIds: string[]) => void;
  onToggleSelectOne: (id: string) => void;
  onClearSelection: () => void;
  onBatchComplete: () => void;
  onBatchDelete: () => void;
  onAddNewBooking: () => void;
  onViewBooking: (bk: BookingRow) => void;
  onEditBooking: (bk: BookingRow) => void;
  onAdvanceBookingStatus: (bk: BookingRow, nextStatus: string) => void;
  onCancelBooking: (bk: BookingRow) => void;
  onDeleteBooking: (bk: BookingRow) => void;
}

export function BookingDispatchTable({
  filteredBookings,
  selectedIds,
  busyId,
  onToggleSelectAll,
  onToggleSelectOne,
  onClearSelection,
  onBatchComplete,
  onBatchDelete,
  onAddNewBooking,
  onViewBooking,
  onEditBooking,
  onAdvanceBookingStatus,
  onCancelBooking,
  onDeleteBooking,
}: BookingDispatchTableProps) {
  const {
    page,
    totalPages,
    totalItems,
    startIndex,
    endIndex,
    paginatedItems,
    setPage,
  } = useTablePagination(filteredBookings, { pageSize: 8 });

  const visibleIds = paginatedItems.map((b) => b.id);
  const allSelected =
    paginatedItems.length > 0 &&
    paginatedItems.every((b) => selectedIds.includes(b.id));
  const someSelected =
    paginatedItems.some((b) => selectedIds.includes(b.id)) && !allSelected;

  return (
    <AdminDataTable
      title="Bookings"
      subtitle="Customer jobs paired with artisans. Click a booking to view full schedule, address, and linked escrow payment."
      badge={`${filteredBookings.length} Total`}
      selectedCount={selectedIds.length}
      bulkActions={
        <>
          <CtaButton variant="secondary" size="xs" onClick={onBatchComplete}>
            <CheckCircle2 className="h-3.5 w-3.5 text-accent-success" />
            <span>Mark Completed</span>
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
        <CtaButton variant="primary" size="xs" onClick={onAddNewBooking}>
          <Plus className="h-3.5 w-3.5" />
          <span>New Booking</span>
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
          itemLabel="bookings"
        />
      }
    >
      {filteredBookings.length === 0 ? (
        <AdminEmptyState
          title="No Matching Bookings"
          description="Try clearing your search or status filter, or create a new booking."
          icon={<CalendarCheck className="h-5 w-5 text-accent-sky" />}
          action={
            <CtaButton variant="primary" size="xs" onClick={onAddNewBooking}>
              <Plus className="h-3.5 w-3.5" />
              <span>New Booking</span>
            </CtaButton>
          }
        />
      ) : (
        <AdminTable>
          <AdminTableHeader>
            <AdminTableRow>
              <AdminTableHead className="w-10">
                <AdminCheckbox
                  aria-label="Select visible bookings"
                  checked={allSelected}
                  indeterminate={someSelected}
                  onChange={(e) =>
                    onToggleSelectAll(e.target.checked, visibleIds)
                  }
                />
              </AdminTableHead>
              <AdminTableHead>Booking Code</AdminTableHead>
              <AdminTableHead>Customer &amp; Artisan</AdminTableHead>
              <AdminTableHead>Status</AdminTableHead>
              <AdminTableHead className="text-right">Actions</AdminTableHead>
            </AdminTableRow>
          </AdminTableHeader>
          <AdminTableBody>
            {paginatedItems.map((bk) => {
              const nextStep = resolveNextBookingStep(bk.status);
              return (
                <AdminTableRow
                  key={bk.id}
                  isSelected={selectedIds.includes(bk.id)}
                >
                  <AdminTableCell className="w-10">
                    <AdminCheckbox
                      aria-label={`Select booking ${bk.bookingCode}`}
                      checked={selectedIds.includes(bk.id)}
                      onChange={() => onToggleSelectOne(bk.id)}
                    />
                  </AdminTableCell>

                  <AdminTableCell className="whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onViewBooking(bk)}
                      className="text-left group cursor-pointer focus:outline-none"
                    >
                      <span className="font-mono text-xs font-extrabold text-brand-700 group-hover:text-brand-500 transition-colors">
                        {bk.bookingCode}
                      </span>
                    </button>
                  </AdminTableCell>

                  <AdminTableCell className="whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onViewBooking(bk)}
                      className="text-left group cursor-pointer focus:outline-none"
                    >
                      <div className="font-display text-xs sm:text-sm font-extrabold text-brand-950 group-hover:text-brand-600 transition-colors">
                        {bk.clientName}
                      </div>
                      <div className="text-[11px] font-semibold text-ink-secondary">
                        Artisan: {bk.artisanName}
                      </div>
                    </button>
                  </AdminTableCell>

                  <AdminTableCell>
                    <AdminStatusPill status={bk.status} />
                  </AdminTableCell>

                  <AdminTableCell className="text-right whitespace-nowrap">
                    <AdminActionMenu
                      label={bk.bookingCode}
                      ariaLabel={`Actions for booking ${bk.bookingCode}`}
                      items={[
                        {
                          id: "view",
                          label: "View Details & Payment",
                          icon: <Eye className="h-3.5 w-3.5" />,
                          variant: "primary",
                          onClick: () => onViewBooking(bk),
                        },
                        ...(nextStep
                          ? [
                              {
                                id: "advance",
                                label: nextStep.label,
                                icon: nextStep.icon,
                                disabled: busyId === bk.id,
                                onClick: () =>
                                  onAdvanceBookingStatus(
                                    bk,
                                    nextStep.nextStatus
                                  ),
                              },
                            ]
                          : []),
                        {
                          id: "edit",
                          label: "Edit Booking",
                          icon: <Pencil className="h-3.5 w-3.5" />,
                          onClick: () => onEditBooking(bk),
                        },
                        ...(bk.status !== "cancelled" &&
                        bk.status !== "completed"
                          ? [
                              {
                                id: "cancel",
                                label: "Cancel Booking",
                                icon: <XCircle className="h-3.5 w-3.5" />,
                                variant: "danger" as const,
                                dividerBefore: true,
                                disabled: busyId === bk.id,
                                onClick: () => onCancelBooking(bk),
                              },
                            ]
                          : []),
                        {
                          id: "delete",
                          label: "Delete Booking",
                          icon: <Trash2 className="h-3.5 w-3.5" />,
                          variant: "danger",
                          dividerBefore:
                            bk.status === "cancelled" ||
                            bk.status === "completed",
                          onClick: () => onDeleteBooking(bk),
                        },
                      ]}
                    />
                  </AdminTableCell>
                </AdminTableRow>
              );
            })}
          </AdminTableBody>
        </AdminTable>
      )}
    </AdminDataTable>
  );
}
