"use client";

import * as React from "react";
import {
  CheckCircle2,
  Eye,
  Pencil,
  Plus,
  ShieldAlert,
  Star,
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
import type { ReviewModerationStatus, ReviewRecord } from "./types";

export interface ReviewsTableProps {
  items: ReviewRecord[];
  selectedIds: string[];
  onToggleSelectAll: (checked: boolean, visibleIds: string[]) => void;
  onToggleSelectOne: (id: string) => void;
  onClearSelection: () => void;
  onVerifySelected: () => void;
  onDeleteSelected: () => void;
  onOpenCreate: () => void;
  onView: (review: ReviewRecord) => void;
  onEdit: (review: ReviewRecord) => void;
  onUpdateStatus: (id: string, nextStatus: ReviewModerationStatus) => void;
  onDelete: (review: ReviewRecord) => void;
}

export function ReviewsTable({
  items,
  selectedIds,
  onToggleSelectAll,
  onToggleSelectOne,
  onClearSelection,
  onVerifySelected,
  onDeleteSelected,
  onOpenCreate,
  onView,
  onEdit,
  onUpdateStatus,
  onDelete,
}: ReviewsTableProps) {
  const {
    page,
    totalPages,
    totalItems,
    startIndex,
    endIndex,
    paginatedItems,
    setPage,
  } = useTablePagination(items, { pageSize: 8 });

  const visibleIds = paginatedItems.map((r) => r.id);
  const allSelected =
    paginatedItems.length > 0 &&
    paginatedItems.every((r) => selectedIds.includes(r.id));
  const someSelected =
    paginatedItems.some((r) => selectedIds.includes(r.id)) && !allSelected;

  return (
    <AdminDataTable
      title="Customer Reviews"
      subtitle="Verified customer ratings and feedback for completed jobs. Click a row to read the full comment."
      badge={`${items.length} Total`}
      selectedCount={selectedIds.length}
      bulkActions={
        <>
          <CtaButton variant="secondary" size="xs" onClick={onVerifySelected}>
            <CheckCircle2 className="h-3.5 w-3.5 text-accent-success" />
            <span>Verify Selected</span>
          </CtaButton>
          <CtaButton
            variant="secondary"
            size="xs"
            className="text-accent-error hover:border-accent-error/40 hover:text-accent-error"
            onClick={onDeleteSelected}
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
        <CtaButton variant="primary" size="xs" onClick={onOpenCreate}>
          <Plus className="h-3.5 w-3.5" />
          <span>Add Review</span>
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
          itemLabel="reviews"
        />
      }
    >
      {items.length === 0 ? (
        <AdminEmptyState
          title="No Matching Reviews"
          description="Try clearing your filter or log a customer review."
          icon={<Star className="h-5 w-5 text-accent-gold" />}
          action={
            <CtaButton variant="primary" size="xs" onClick={onOpenCreate}>
              <Plus className="h-3.5 w-3.5" />
              <span>Add Review</span>
            </CtaButton>
          }
        />
      ) : (
        <AdminTable>
          <AdminTableHeader>
            <AdminTableRow>
              <AdminTableHead className="w-10">
                <AdminCheckbox
                  aria-label="Select visible reviews"
                  checked={allSelected}
                  indeterminate={someSelected}
                  onChange={(e) =>
                    onToggleSelectAll(e.target.checked, visibleIds)
                  }
                />
              </AdminTableHead>
              <AdminTableHead>Customer &amp; Artisan</AdminTableHead>
              <AdminTableHead>Rating</AdminTableHead>
              <AdminTableHead>Status</AdminTableHead>
              <AdminTableHead className="text-right">Actions</AdminTableHead>
            </AdminTableRow>
          </AdminTableHeader>
          <AdminTableBody>
            {paginatedItems.map((rev) => (
              <AdminTableRow
                key={rev.id}
                isSelected={selectedIds.includes(rev.id)}
              >
                <AdminTableCell className="w-10">
                  <AdminCheckbox
                    aria-label={`Select review by ${rev.clientName}`}
                    checked={selectedIds.includes(rev.id)}
                    onChange={() => onToggleSelectOne(rev.id)}
                  />
                </AdminTableCell>

                <AdminTableCell className="whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => onView(rev)}
                    className="text-left group cursor-pointer focus:outline-none"
                  >
                    <div className="font-display text-xs sm:text-sm font-extrabold text-brand-950 group-hover:text-brand-600 transition-colors">
                      {rev.clientName}
                    </div>
                    <div className="text-[11px] font-semibold text-ink-secondary">
                      Artisan: {rev.artisanName}
                    </div>
                  </button>
                </AdminTableCell>

                <AdminTableCell className="whitespace-nowrap">
                  <span className="inline-flex items-center gap-1 rounded-pill border border-brand-100 bg-surface-porcelain px-2.5 py-0.5 font-display text-xs font-extrabold text-brand-950">
                    <Star className="h-3 w-3 fill-accent-gold text-accent-gold" />
                    <span>{rev.rating.toFixed(1)}</span>
                  </span>
                </AdminTableCell>

                <AdminTableCell>
                  <AdminStatusPill status={rev.status} />
                </AdminTableCell>

                <AdminTableCell className="text-right whitespace-nowrap">
                  <AdminActionMenu
                    label={rev.clientName}
                    ariaLabel={`Actions for review by ${rev.clientName}`}
                    items={[
                      {
                        id: "view",
                        label: "Read Full Review",
                        icon: <Eye className="h-3.5 w-3.5" />,
                        variant: "primary",
                        onClick: () => onView(rev),
                      },
                      ...(rev.status !== "verified"
                        ? [
                            {
                              id: "verify",
                              label: "Approve & Verify",
                              icon: <CheckCircle2 className="h-3.5 w-3.5" />,
                              onClick: () => onUpdateStatus(rev.id, "verified"),
                            },
                          ]
                        : []),
                      ...(rev.status !== "rejected"
                        ? [
                            {
                              id: "reject",
                              label: "Flag / Hide Review",
                              icon: <ShieldAlert className="h-3.5 w-3.5" />,
                              onClick: () => onUpdateStatus(rev.id, "rejected"),
                            },
                          ]
                        : []),
                      {
                        id: "edit",
                        label: "Edit Review",
                        icon: <Pencil className="h-3.5 w-3.5" />,
                        onClick: () => onEdit(rev),
                      },
                      {
                        id: "delete",
                        label: "Delete Review",
                        icon: <Trash2 className="h-3.5 w-3.5" />,
                        variant: "danger",
                        dividerBefore: true,
                        onClick: () => onDelete(rev),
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
