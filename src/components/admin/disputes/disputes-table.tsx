"use client";

import * as React from "react";
import {
  CheckCircle2,
  Eye,
  Lock,
  Pencil,
  Plus,
  Scale,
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
import { formatCurrency } from "@/lib/utils";
import type { DisputeItem, DisputeStatus } from "./types";

export interface DisputesTableProps {
  items: DisputeItem[];
  selectedIds: string[];
  onToggleSelectAll: (checked: boolean, visibleIds: string[]) => void;
  onToggleSelectOne: (id: string) => void;
  onClearSelection: () => void;
  onResolveSelected: () => void;
  onDeleteSelected: () => void;
  onOpenCreate: () => void;
  onView: (item: DisputeItem) => void;
  onEdit: (item: DisputeItem) => void;
  onUpdateStatus: (id: string, nextStatus: DisputeStatus) => void;
  onDelete: (item: DisputeItem) => void;
}

export function DisputesTable({
  items,
  selectedIds,
  onToggleSelectAll,
  onToggleSelectOne,
  onClearSelection,
  onResolveSelected,
  onDeleteSelected,
  onOpenCreate,
  onView,
  onEdit,
  onUpdateStatus,
  onDelete,
}: DisputesTableProps) {
  const {
    page,
    totalPages,
    totalItems,
    startIndex,
    endIndex,
    paginatedItems,
    setPage,
  } = useTablePagination(items, { pageSize: 8 });

  const visibleIds = paginatedItems.map((d) => d.id);
  const allSelected =
    paginatedItems.length > 0 &&
    paginatedItems.every((d) => selectedIds.includes(d.id));
  const someSelected =
    paginatedItems.some((d) => selectedIds.includes(d.id)) && !allSelected;

  return (
    <AdminDataTable
      title="Job Disputes"
      subtitle="Arbitration claims between customers and artisans. Click a case code to inspect claim details."
      badge={`${items.length} Total`}
      selectedCount={selectedIds.length}
      bulkActions={
        <>
          <CtaButton variant="secondary" size="xs" onClick={onResolveSelected}>
            <CheckCircle2 className="h-3.5 w-3.5 text-accent-success" />
            <span>Resolve Selected</span>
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
          <span>Open Case</span>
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
          itemLabel="disputes"
        />
      }
    >
      {items.length === 0 ? (
        <AdminEmptyState
          title="No Matching Disputes"
          description="All clear! Adjust your filter or open a new arbitration case."
          icon={<Scale className="h-5 w-5 text-accent-sky" />}
          action={
            <CtaButton variant="primary" size="xs" onClick={onOpenCreate}>
              <Plus className="h-3.5 w-3.5" />
              <span>Open Case</span>
            </CtaButton>
          }
        />
      ) : (
        <AdminTable>
          <AdminTableHeader>
            <AdminTableRow>
              <AdminTableHead className="w-10">
                <AdminCheckbox
                  aria-label="Select visible disputes"
                  checked={allSelected}
                  indeterminate={someSelected}
                  onChange={(e) =>
                    onToggleSelectAll(e.target.checked, visibleIds)
                  }
                />
              </AdminTableHead>
              <AdminTableHead>Case</AdminTableHead>
              <AdminTableHead>Parties</AdminTableHead>
              <AdminTableHead>Escrow</AdminTableHead>
              <AdminTableHead>Status</AdminTableHead>
              <AdminTableHead className="text-right">Actions</AdminTableHead>
            </AdminTableRow>
          </AdminTableHeader>
          <AdminTableBody>
            {paginatedItems.map((item) => (
              <AdminTableRow
                key={item.id}
                isSelected={selectedIds.includes(item.id)}
              >
                <AdminTableCell className="w-10">
                  <AdminCheckbox
                    aria-label={`Select dispute ${item.caseCode}`}
                    checked={selectedIds.includes(item.id)}
                    onChange={() => onToggleSelectOne(item.id)}
                  />
                </AdminTableCell>

                <AdminTableCell className="whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => onView(item)}
                    className="text-left group cursor-pointer focus:outline-none"
                  >
                    <span className="font-mono text-xs font-extrabold text-brand-700 group-hover:text-brand-500 transition-colors">
                      {item.caseCode}
                    </span>
                  </button>
                </AdminTableCell>

                <AdminTableCell className="whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => onView(item)}
                    className="text-left group cursor-pointer focus:outline-none"
                  >
                    <div className="font-display text-xs sm:text-sm font-extrabold text-brand-950 group-hover:text-brand-600 transition-colors">
                      {item.clientName}
                    </div>
                    <div className="text-[11px] font-semibold text-ink-secondary">
                      vs {item.artisanName}
                    </div>
                  </button>
                </AdminTableCell>

                <AdminTableCell className="font-display text-xs sm:text-sm font-extrabold text-brand-950 whitespace-nowrap">
                  {formatCurrency(item.escrowAmount)}
                </AdminTableCell>

                <AdminTableCell>
                  <AdminStatusPill status={item.status} />
                </AdminTableCell>

                <AdminTableCell className="text-right whitespace-nowrap">
                  <AdminActionMenu
                    label={item.caseCode}
                    ariaLabel={`Actions for dispute ${item.caseCode}`}
                    items={[
                      {
                        id: "view",
                        label: "View Case Details",
                        icon: <Eye className="h-3.5 w-3.5" />,
                        variant: "primary",
                        onClick: () => onView(item),
                      },
                      ...(item.status !== "held"
                        ? [
                            {
                              id: "hold",
                              label: "Freeze Escrow",
                              icon: <Lock className="h-3.5 w-3.5" />,
                              onClick: () => onUpdateStatus(item.id, "held"),
                            },
                          ]
                        : []),
                      ...(item.status !== "resolved"
                        ? [
                            {
                              id: "resolve",
                              label: "Mark Resolved",
                              icon: <CheckCircle2 className="h-3.5 w-3.5" />,
                              onClick: () =>
                                onUpdateStatus(item.id, "resolved"),
                            },
                          ]
                        : []),
                      {
                        id: "edit",
                        label: "Edit Case",
                        icon: <Pencil className="h-3.5 w-3.5" />,
                        onClick: () => onEdit(item),
                      },
                      {
                        id: "delete",
                        label: "Delete Case",
                        icon: <Trash2 className="h-3.5 w-3.5" />,
                        variant: "danger",
                        dividerBefore: true,
                        onClick: () => onDelete(item),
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
