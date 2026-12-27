"use client";

import * as React from "react";
import {
  Eye,
  EyeOff,
  Layers,
  Pencil,
  Plus,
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
import type { CategoryRow } from "@/db/schema";
import { formatCurrency } from "@/lib/utils";

export interface CategoriesTableProps {
  filteredCategories: CategoryRow[];
  selectedIds: string[];
  onToggleSelectAll: (checked: boolean, visibleIds: string[]) => void;
  onToggleSelectOne: (id: string) => void;
  onClearSelection: () => void;
  onBatchSetActive: (nextActive: boolean) => void;
  onBatchDelete: () => void;
  onAddNewCategory: () => void;
  onViewCategory: (cat: CategoryRow) => void;
  onEditCategory: (cat: CategoryRow) => void;
  onToggleCategoryActive: (cat: CategoryRow) => void;
  onDeleteCategory: (cat: CategoryRow) => void;
}

export function CategoriesTable({
  filteredCategories,
  selectedIds,
  onToggleSelectAll,
  onToggleSelectOne,
  onClearSelection,
  onBatchSetActive,
  onBatchDelete,
  onAddNewCategory,
  onViewCategory,
  onEditCategory,
  onToggleCategoryActive,
  onDeleteCategory,
}: CategoriesTableProps) {
  const {
    page,
    totalPages,
    totalItems,
    startIndex,
    endIndex,
    paginatedItems,
    setPage,
  } = useTablePagination(filteredCategories, { pageSize: 8 });

  const visibleIds = paginatedItems.map((c) => c.id);
  const allSelected =
    paginatedItems.length > 0 &&
    paginatedItems.every((c) => selectedIds.includes(c.id));
  const someSelected =
    paginatedItems.some((c) => selectedIds.includes(c.id)) && !allSelected;

  return (
    <AdminDataTable
      title="Service Categories"
      subtitle="Trades and base rates available on Skilled4U. Click a service to view sub-services, artisans, and recent bookings."
      badge={`${filteredCategories.length} Total`}
      selectedCount={selectedIds.length}
      bulkActions={
        <>
          <CtaButton
            variant="secondary"
            size="xs"
            onClick={() => onBatchSetActive(true)}
          >
            <Eye className="h-3.5 w-3.5 text-accent-success" />
            <span>Publish Selected</span>
          </CtaButton>
          <CtaButton
            variant="secondary"
            size="xs"
            onClick={() => onBatchSetActive(false)}
          >
            <EyeOff className="h-3.5 w-3.5" />
            <span>Hide Selected</span>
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
        <CtaButton variant="primary" size="xs" onClick={onAddNewCategory}>
          <Plus className="h-3.5 w-3.5" />
          <span>Add Service</span>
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
          itemLabel="services"
        />
      }
    >
      {filteredCategories.length === 0 ? (
        <AdminEmptyState
          title="No Matching Services"
          description="Adjust your search or status filter, or add a new service category."
          icon={<Layers className="h-5 w-5 text-accent-sky" />}
          action={
            <CtaButton variant="primary" size="xs" onClick={onAddNewCategory}>
              <Plus className="h-3.5 w-3.5" />
              <span>Add Service Category</span>
            </CtaButton>
          }
        />
      ) : (
        <AdminTable>
          <AdminTableHeader>
            <AdminTableRow>
              <AdminTableHead className="w-10">
                <AdminCheckbox
                  aria-label="Select visible service categories"
                  checked={allSelected}
                  indeterminate={someSelected}
                  onChange={(e) =>
                    onToggleSelectAll(e.target.checked, visibleIds)
                  }
                />
              </AdminTableHead>
              <AdminTableHead>Service Category</AdminTableHead>
              <AdminTableHead>Starting Price</AdminTableHead>
              <AdminTableHead>Status</AdminTableHead>
              <AdminTableHead className="text-right">Actions</AdminTableHead>
            </AdminTableRow>
          </AdminTableHeader>
          <AdminTableBody>
            {paginatedItems.map((cat) => (
              <AdminTableRow
                key={cat.id}
                isSelected={selectedIds.includes(cat.id)}
              >
                <AdminTableCell className="w-10">
                  <AdminCheckbox
                    aria-label={`Select service ${cat.title}`}
                    checked={selectedIds.includes(cat.id)}
                    onChange={() => onToggleSelectOne(cat.id)}
                  />
                </AdminTableCell>

                <AdminTableCell className="whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => onViewCategory(cat)}
                    className="text-left group cursor-pointer focus:outline-none"
                  >
                    <span className="font-display text-xs sm:text-sm font-extrabold text-brand-950 group-hover:text-brand-600 transition-colors">
                      {cat.title}
                    </span>
                  </button>
                </AdminTableCell>

                <AdminTableCell className="font-display text-xs sm:text-sm font-extrabold text-brand-950 whitespace-nowrap">
                  {formatCurrency(cat.basePrice)}
                </AdminTableCell>

                <AdminTableCell>
                  <AdminStatusPill status={cat.isActive ? "active" : "hidden"} />
                </AdminTableCell>

                <AdminTableCell className="text-right whitespace-nowrap">
                  <AdminActionMenu
                    label={cat.title}
                    ariaLabel={`Actions for ${cat.title}`}
                    items={[
                      {
                        id: "view",
                        label: "View Details & Artisans",
                        icon: <Eye className="h-3.5 w-3.5" />,
                        variant: "primary",
                        onClick: () => onViewCategory(cat),
                      },
                      {
                        id: "edit",
                        label: "Edit Service",
                        icon: <Pencil className="h-3.5 w-3.5" />,
                        onClick: () => onEditCategory(cat),
                      },
                      {
                        id: "toggle",
                        label: cat.isActive
                          ? "Hide from App"
                          : "Publish to App",
                        icon: cat.isActive ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        ),
                        onClick: () => onToggleCategoryActive(cat),
                      },
                      {
                        id: "delete",
                        label: "Delete Service",
                        icon: <Trash2 className="h-3.5 w-3.5" />,
                        variant: "danger",
                        dividerBefore: true,
                        onClick: () => onDeleteCategory(cat),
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
