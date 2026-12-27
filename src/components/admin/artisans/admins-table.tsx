"use client";

import * as React from "react";
import {
  Eye,
  Pencil,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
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
import type { AdminRecord } from "./types";

export interface AdminsTableProps {
  filteredAdmins: AdminRecord[];
  selectedIds: string[];
  onToggleSelectAll: (checked: boolean, visibleIds: string[]) => void;
  onToggleSelectOne: (id: string) => void;
  onClearSelection: () => void;
  onBatchDelete: () => void;
  onAddNewAdmin: () => void;
  onViewAdmin: (admin: AdminRecord) => void;
  onEditAdmin: (admin: AdminRecord) => void;
  onSoftDeleteAdmin: (admin: AdminRecord) => void;
  onReactivateAdmin: (admin: AdminRecord) => void;
  onHardDeleteAdmin: (admin: AdminRecord) => void;
}

export function AdminsTable({
  filteredAdmins,
  selectedIds,
  onToggleSelectAll,
  onToggleSelectOne,
  onClearSelection,
  onBatchDelete,
  onAddNewAdmin,
  onViewAdmin,
  onEditAdmin,
  onSoftDeleteAdmin,
  onReactivateAdmin,
  onHardDeleteAdmin,
}: AdminsTableProps) {
  const {
    page,
    totalPages,
    totalItems,
    startIndex,
    endIndex,
    paginatedItems,
    setPage,
  } = useTablePagination(filteredAdmins, { pageSize: 8 });

  const visibleIds = paginatedItems.map((a) => a.id);
  const allSelected =
    paginatedItems.length > 0 &&
    paginatedItems.every((a) => selectedIds.includes(a.id));
  const someSelected =
    paginatedItems.some((a) => selectedIds.includes(a.id)) && !allSelected;

  const renderScopeBadge = (scope: string) => {
    switch (scope) {
      case "super_admin":
        return (
          <span className="inline-flex items-center gap-1 rounded-pill bg-brand-950 px-2.5 py-0.5 font-display text-[10px] font-extrabold text-accent-gold border border-accent-gold/40 whitespace-nowrap shadow-gloss-card">
            <Sparkles className="h-2.5 w-2.5" />
            <span>Super Admin</span>
          </span>
        );
      case "kyc_moderator":
        return (
          <span className="inline-flex items-center gap-1 rounded-pill bg-surface-mist px-2.5 py-0.5 font-display text-[10px] font-extrabold text-brand-700 border border-brand-200 whitespace-nowrap">
            <ShieldCheck className="h-2.5 w-2.5" />
            <span>KYC Moderator</span>
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 rounded-pill bg-brand-50 px-2.5 py-0.5 font-display text-[10px] font-extrabold text-brand-700 border border-brand-200 whitespace-nowrap">
            <ShieldCheck className="h-2.5 w-2.5" />
            <span>Dispatch Support</span>
          </span>
        );
    }
  };

  return (
    <AdminDataTable
      title="Admin Team"
      subtitle="Internal staff managing the marketplace. Open Details for security actions like password resets and session revocation."
      badge={`${filteredAdmins.length} Total`}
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
        <CtaButton variant="primary" size="xs" onClick={onAddNewAdmin}>
          <Plus className="h-3.5 w-3.5" />
          <span>Add Admin</span>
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
          itemLabel="admins"
        />
      }
    >
      {filteredAdmins.length === 0 ? (
        <AdminEmptyState
          title="No Matching Administrators"
          description="Try adjusting your search or add a new team member."
          icon={<ShieldCheck className="h-5 w-5 text-accent-sky" />}
          action={
            <CtaButton variant="primary" size="xs" onClick={onAddNewAdmin}>
              <Plus className="h-3.5 w-3.5" />
              <span>Add Admin</span>
            </CtaButton>
          }
        />
      ) : (
        <AdminTable>
          <AdminTableHeader>
            <AdminTableRow>
              <AdminTableHead className="w-10">
                <AdminCheckbox
                  aria-label="Select visible administrators"
                  checked={allSelected}
                  indeterminate={someSelected}
                  onChange={(e) =>
                    onToggleSelectAll(e.target.checked, visibleIds)
                  }
                />
              </AdminTableHead>
              <AdminTableHead>Administrator</AdminTableHead>
              <AdminTableHead>Access Scope</AdminTableHead>
              <AdminTableHead>Status</AdminTableHead>
              <AdminTableHead className="text-right">Actions</AdminTableHead>
            </AdminTableRow>
          </AdminTableHeader>
          <AdminTableBody>
            {paginatedItems.map((adm) => {
              const isSuspended = adm.status === "suspended" || adm.banned;
              return (
                <AdminTableRow
                  key={adm.id}
                  isSelected={selectedIds.includes(adm.id)}
                >
                  <AdminTableCell className="w-10">
                    <AdminCheckbox
                      aria-label={`Select administrator ${adm.name}`}
                      checked={selectedIds.includes(adm.id)}
                      onChange={() => onToggleSelectOne(adm.id)}
                    />
                  </AdminTableCell>

                  <AdminTableCell className="whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onViewAdmin(adm)}
                      className="text-left group cursor-pointer focus:outline-none"
                    >
                      <span className="font-display text-xs sm:text-sm font-extrabold text-brand-950 group-hover:text-brand-600 transition-colors">
                        {adm.name}
                      </span>
                    </button>
                  </AdminTableCell>

                  <AdminTableCell className="whitespace-nowrap">
                    {renderScopeBadge(adm.adminScope)}
                  </AdminTableCell>

                  <AdminTableCell>
                    <AdminStatusPill status={adm.status} />
                  </AdminTableCell>

                  <AdminTableCell className="text-right whitespace-nowrap">
                    <AdminActionMenu
                      label={adm.name}
                      ariaLabel={`Actions for administrator ${adm.name}`}
                      items={[
                        {
                          id: "view",
                          label: "View Details & Security",
                          icon: <Eye className="h-3.5 w-3.5" />,
                          variant: "primary",
                          onClick: () => onViewAdmin(adm),
                        },
                        {
                          id: "edit",
                          label: "Edit Admin Details",
                          icon: <Pencil className="h-3.5 w-3.5" />,
                          onClick: () => onEditAdmin(adm),
                        },
                        {
                          id: "toggle-status",
                          label: isSuspended
                            ? "Reactivate Admin"
                            : "Suspend Access",
                          icon: isSuspended ? (
                            <ShieldCheck className="h-3.5 w-3.5 text-accent-success" />
                          ) : (
                            <ShieldAlert className="h-3.5 w-3.5 text-accent-warm" />
                          ),
                          onClick: () =>
                            isSuspended
                              ? onReactivateAdmin(adm)
                              : onSoftDeleteAdmin(adm),
                        },
                        {
                          id: "delete",
                          label: "Delete Permanently",
                          icon: <Trash2 className="h-3.5 w-3.5" />,
                          variant: "danger",
                          dividerBefore: true,
                          onClick: () => onHardDeleteAdmin(adm),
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
