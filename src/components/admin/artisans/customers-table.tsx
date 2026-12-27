"use client";

import * as React from "react";
import {
  CheckCircle2,
  Eye,
  Pencil,
  Plus,
  ShieldAlert,
  Trash2,
  Users,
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
import type { CustomerRecord } from "./types";

export interface CustomersTableProps {
  filteredCustomers: CustomerRecord[];
  selectedIds: string[];
  onToggleSelectAll: (checked: boolean, visibleIds: string[]) => void;
  onToggleSelectOne: (id: string) => void;
  onClearSelection: () => void;
  onBatchDelete: () => void;
  onAddNewCustomer: () => void;
  onViewCustomer: (customer: CustomerRecord) => void;
  onEditCustomer: (customer: CustomerRecord) => void;
  onToggleStatus: (id: string) => void;
  onDeleteCustomer: (customer: CustomerRecord) => void;
}

export function CustomersTable({
  filteredCustomers,
  selectedIds,
  onToggleSelectAll,
  onToggleSelectOne,
  onClearSelection,
  onBatchDelete,
  onAddNewCustomer,
  onViewCustomer,
  onEditCustomer,
  onToggleStatus,
  onDeleteCustomer,
}: CustomersTableProps) {
  const {
    page,
    totalPages,
    totalItems,
    startIndex,
    endIndex,
    paginatedItems,
    setPage,
  } = useTablePagination(filteredCustomers, { pageSize: 8 });

  const visibleIds = paginatedItems.map((c) => c.id);
  const allSelected =
    paginatedItems.length > 0 &&
    paginatedItems.every((c) => selectedIds.includes(c.id));
  const someSelected =
    paginatedItems.some((c) => selectedIds.includes(c.id)) && !allSelected;

  return (
    <AdminDataTable
      title="Customers"
      subtitle="People who book skilled artisans. Click a customer or open the menu to view full details and bookings."
      badge={`${filteredCustomers.length} Total`}
      selectedCount={selectedIds.length}
      bulkActions={
        <>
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
        <CtaButton variant="primary" size="xs" onClick={onAddNewCustomer}>
          <Plus className="h-3.5 w-3.5" />
          <span>Add Customer</span>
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
          itemLabel="customers"
        />
      }
    >
      {filteredCustomers.length === 0 ? (
        <AdminEmptyState
          title="No Matching Customers"
          description="Try adjusting your search or filter, or register a new customer."
          icon={<Users className="h-5 w-5 text-accent-sky" />}
          action={
            <CtaButton variant="primary" size="xs" onClick={onAddNewCustomer}>
              <Plus className="h-3.5 w-3.5" />
              <span>Add Customer</span>
            </CtaButton>
          }
        />
      ) : (
        <AdminTable>
          <AdminTableHeader>
            <AdminTableRow>
              <AdminTableHead className="w-10">
                <AdminCheckbox
                  aria-label="Select visible customers"
                  checked={allSelected}
                  indeterminate={someSelected}
                  onChange={(e) =>
                    onToggleSelectAll(e.target.checked, visibleIds)
                  }
                />
              </AdminTableHead>
              <AdminTableHead>Customer</AdminTableHead>
              <AdminTableHead>City</AdminTableHead>
              <AdminTableHead>Status</AdminTableHead>
              <AdminTableHead className="text-right">Actions</AdminTableHead>
            </AdminTableRow>
          </AdminTableHeader>
          <AdminTableBody>
            {paginatedItems.map((cust) => {
              const isSuspended = cust.status === "suspended" || cust.banned;
              return (
                <AdminTableRow
                  key={cust.id}
                  isSelected={selectedIds.includes(cust.id)}
                >
                  <AdminTableCell className="w-10">
                    <AdminCheckbox
                      aria-label={`Select customer ${cust.name}`}
                      checked={selectedIds.includes(cust.id)}
                      onChange={() => onToggleSelectOne(cust.id)}
                    />
                  </AdminTableCell>

                  <AdminTableCell className="whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onViewCustomer(cust)}
                      className="text-left group cursor-pointer focus:outline-none"
                    >
                      <span className="font-display text-xs sm:text-sm font-extrabold text-brand-950 group-hover:text-brand-600 transition-colors">
                        {cust.name}
                      </span>
                    </button>
                  </AdminTableCell>

                  <AdminTableCell className="text-xs font-semibold text-ink-secondary whitespace-nowrap">
                    {cust.city}
                  </AdminTableCell>

                  <AdminTableCell>
                    <AdminStatusPill status={cust.status} />
                  </AdminTableCell>

                  <AdminTableCell className="text-right whitespace-nowrap">
                    <AdminActionMenu
                      label={cust.name}
                      ariaLabel={`Actions for customer ${cust.name}`}
                      items={[
                        {
                          id: "view",
                          label: "View Details & Bookings",
                          icon: <Eye className="h-3.5 w-3.5" />,
                          variant: "primary",
                          onClick: () => onViewCustomer(cust),
                        },
                        {
                          id: "edit",
                          label: "Edit Customer",
                          icon: <Pencil className="h-3.5 w-3.5" />,
                          onClick: () => onEditCustomer(cust),
                        },
                        {
                          id: "toggle-status",
                          label: isSuspended
                            ? "Reactivate Account"
                            : "Suspend Account",
                          icon: isSuspended ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-accent-success" />
                          ) : (
                            <ShieldAlert className="h-3.5 w-3.5 text-accent-warm" />
                          ),
                          onClick: () => onToggleStatus(cust.id),
                        },
                        {
                          id: "delete",
                          label: "Delete Customer",
                          icon: <Trash2 className="h-3.5 w-3.5" />,
                          variant: "danger",
                          dividerBefore: true,
                          onClick: () => onDeleteCustomer(cust),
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
