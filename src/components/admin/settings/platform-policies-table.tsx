"use client";

import * as React from "react";
import {
  CheckCircle2,
  Eye,
  PauseCircle,
  Pencil,
  Plus,
  RotateCcw,
  Settings,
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
import type { PolicySettingItem } from "./types";

export interface PlatformPoliciesTableProps {
  policies: PolicySettingItem[];
  selectedIds: string[];
  onToggleSelectAll: (checked: boolean, visibleIds: string[]) => void;
  onToggleSelectOne: (id: string) => void;
  onClearSelection: () => void;
  onDeleteSelected: () => void;
  onOpenCreate: () => void;
  onView: (item: PolicySettingItem) => void;
  onEdit: (item: PolicySettingItem) => void;
  onToggleStatus: (id: string) => void;
  onResetToDefault: (id: string) => void;
  onDelete: (item: PolicySettingItem) => void;
}

export function PlatformPoliciesTable({
  policies,
  selectedIds,
  onToggleSelectAll,
  onToggleSelectOne,
  onClearSelection,
  onDeleteSelected,
  onOpenCreate,
  onView,
  onEdit,
  onToggleStatus,
  onResetToDefault,
  onDelete,
}: PlatformPoliciesTableProps) {
  const {
    page,
    totalPages,
    totalItems,
    startIndex,
    endIndex,
    paginatedItems,
    setPage,
  } = useTablePagination(policies, { pageSize: 8 });

  const visibleIds = paginatedItems.map((p) => p.id);
  const allSelected =
    paginatedItems.length > 0 &&
    paginatedItems.every((p) => selectedIds.includes(p.id));
  const someSelected =
    paginatedItems.some((p) => selectedIds.includes(p.id)) && !allSelected;

  return (
    <AdminDataTable
      title="Governance Policy Rules"
      subtitle="Platform rules across fees, dispatch, and KYC. Click any rule to inspect defaults and notes."
      badge={`${policies.length} Rules`}
      selectedCount={selectedIds.length}
      bulkActions={
        <>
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
          <span>Add Policy</span>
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
          itemLabel="policies"
        />
      }
    >
      {policies.length === 0 ? (
        <AdminEmptyState
          title="No Matching Policy Rules"
          description="Try adjusting your category filter or add a new policy rule."
          icon={<Settings className="h-5 w-5 text-accent-sky" />}
          action={
            <CtaButton variant="primary" size="xs" onClick={onOpenCreate}>
              <Plus className="h-3.5 w-3.5" />
              <span>Add Policy</span>
            </CtaButton>
          }
        />
      ) : (
        <AdminTable>
          <AdminTableHeader>
            <AdminTableRow>
              <AdminTableHead className="w-10">
                <AdminCheckbox
                  aria-label="Select visible policies"
                  checked={allSelected}
                  indeterminate={someSelected}
                  onChange={(e) =>
                    onToggleSelectAll(e.target.checked, visibleIds)
                  }
                />
              </AdminTableHead>
              <AdminTableHead>Policy Rule</AdminTableHead>
              <AdminTableHead>Value</AdminTableHead>
              <AdminTableHead>Status</AdminTableHead>
              <AdminTableHead className="text-right">Actions</AdminTableHead>
            </AdminTableRow>
          </AdminTableHeader>
          <AdminTableBody>
            {paginatedItems.map((pol) => (
              <AdminTableRow
                key={pol.id}
                isSelected={selectedIds.includes(pol.id)}
              >
                <AdminTableCell className="w-10">
                  <AdminCheckbox
                    aria-label={`Select policy ${pol.title}`}
                    checked={selectedIds.includes(pol.id)}
                    onChange={() => onToggleSelectOne(pol.id)}
                  />
                </AdminTableCell>

                <AdminTableCell className="whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => onView(pol)}
                    className="text-left group cursor-pointer focus:outline-none"
                  >
                    <span className="font-display text-xs sm:text-sm font-extrabold text-brand-950 group-hover:text-brand-600 transition-colors">
                      {pol.title}
                    </span>
                  </button>
                </AdminTableCell>

                <AdminTableCell className="font-display text-xs sm:text-sm font-extrabold text-brand-700 whitespace-nowrap">
                  {pol.value}
                </AdminTableCell>

                <AdminTableCell>
                  <AdminStatusPill status={pol.status} />
                </AdminTableCell>

                <AdminTableCell className="text-right whitespace-nowrap">
                  <AdminActionMenu
                    label={pol.keyCode}
                    ariaLabel={`Actions for policy ${pol.title}`}
                    items={[
                      {
                        id: "view",
                        label: "View Details",
                        icon: <Eye className="h-3.5 w-3.5" />,
                        variant: "primary",
                        onClick: () => onView(pol),
                      },
                      {
                        id: "edit",
                        label: "Edit Policy",
                        icon: <Pencil className="h-3.5 w-3.5" />,
                        onClick: () => onEdit(pol),
                      },
                      {
                        id: "toggle",
                        label:
                          pol.status === "active"
                            ? "Pause Policy"
                            : "Activate Policy",
                        icon:
                          pol.status === "active" ? (
                            <PauseCircle className="h-3.5 w-3.5" />
                          ) : (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          ),
                        onClick: () => onToggleStatus(pol.id),
                      },
                      {
                        id: "reset",
                        label: "Reset to Default",
                        icon: <RotateCcw className="h-3.5 w-3.5" />,
                        onClick: () => onResetToDefault(pol.id),
                      },
                      {
                        id: "delete",
                        label: "Delete Policy",
                        icon: <Trash2 className="h-3.5 w-3.5" />,
                        variant: "danger",
                        dividerBefore: true,
                        onClick: () => onDelete(pol),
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
