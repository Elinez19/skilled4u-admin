"use client";

import * as React from "react";
import {
  Eye,
  Pencil,
  Plus,
  Power,
  ShieldCheck,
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
import type { ArtisanRow } from "@/db/schema";

export interface ArtisansTableProps {
  filteredArtisans: ArtisanRow[];
  selectedIds: string[];
  busyId: string | null;
  onToggleSelectAll: (checked: boolean, visibleIds: string[]) => void;
  onToggleSelectOne: (id: string) => void;
  onClearSelection: () => void;
  onBatchVerify: () => void;
  onBatchDelete: () => void;
  onResetFilters: () => void;
  onAddNewArtisan: () => void;
  onViewArtisan: (artisan: ArtisanRow) => void;
  onEditArtisan: (artisan: ArtisanRow) => void;
  onReviewKyc: (artisan: ArtisanRow) => void;
  onToggleOnline: (artisan: ArtisanRow) => void;
  onDeleteArtisan: (artisan: ArtisanRow) => void;
}

export function ArtisansTable({
  filteredArtisans,
  selectedIds,
  busyId,
  onToggleSelectAll,
  onToggleSelectOne,
  onClearSelection,
  onBatchVerify,
  onBatchDelete,
  onResetFilters,
  onAddNewArtisan,
  onViewArtisan,
  onEditArtisan,
  onReviewKyc,
  onToggleOnline,
  onDeleteArtisan,
}: ArtisansTableProps) {
  const {
    page,
    totalPages,
    totalItems,
    startIndex,
    endIndex,
    paginatedItems,
    setPage,
  } = useTablePagination(filteredArtisans, { pageSize: 8 });

  const visibleIds = paginatedItems.map((a) => a.id);
  const allSelected =
    paginatedItems.length > 0 &&
    paginatedItems.every((a) => selectedIds.includes(a.id));
  const someSelected =
    paginatedItems.some((a) => selectedIds.includes(a.id)) && !allSelected;

  return (
    <AdminDataTable
      title="Artisans"
      subtitle="Skilled tradespeople registered on the platform. Click an artisan or open the menu to inspect KYC, rate, and bookings."
      badge={`${filteredArtisans.length} Total`}
      selectedCount={selectedIds.length}
      bulkActions={
        <>
          <CtaButton variant="secondary" size="xs" onClick={onBatchVerify}>
            <ShieldCheck className="h-3.5 w-3.5 text-accent-success" />
            <span>Approve KYC Selected</span>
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
        <CtaButton variant="primary" size="xs" onClick={onAddNewArtisan}>
          <Plus className="h-3.5 w-3.5" />
          <span>Add Artisan</span>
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
          itemLabel="artisans"
        />
      }
    >
      {filteredArtisans.length === 0 ? (
        <AdminEmptyState
          title="No Matching Artisans"
          description="Try clearing your search or switching the KYC filter."
          icon={<Users className="h-5 w-5 text-accent-sky" />}
          action={
            <CtaButton variant="secondary" size="xs" onClick={onResetFilters}>
              Reset Filters
            </CtaButton>
          }
        />
      ) : (
        <AdminTable>
          <AdminTableHeader>
            <AdminTableRow>
              <AdminTableHead className="w-10">
                <AdminCheckbox
                  aria-label="Select visible artisans"
                  checked={allSelected}
                  indeterminate={someSelected}
                  onChange={(e) =>
                    onToggleSelectAll(e.target.checked, visibleIds)
                  }
                />
              </AdminTableHead>
              <AdminTableHead>Artisan</AdminTableHead>
              <AdminTableHead>Trade</AdminTableHead>
              <AdminTableHead>KYC Status</AdminTableHead>
              <AdminTableHead className="text-right">Actions</AdminTableHead>
            </AdminTableRow>
          </AdminTableHeader>
          <AdminTableBody>
            {paginatedItems.map((art) => (
              <AdminTableRow
                key={art.id}
                isSelected={selectedIds.includes(art.id)}
              >
                <AdminTableCell className="w-10">
                  <AdminCheckbox
                    aria-label={`Select artisan ${art.name}`}
                    checked={selectedIds.includes(art.id)}
                    onChange={() => onToggleSelectOne(art.id)}
                  />
                </AdminTableCell>

                <AdminTableCell>
                  <button
                    type="button"
                    onClick={() => onViewArtisan(art)}
                    className="flex items-center gap-2.5 text-left group cursor-pointer focus:outline-none"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={art.profileImage}
                      alt={art.name}
                      className="h-8 w-8 shrink-0 rounded-xl object-cover border-2 border-brand-200 shadow-gloss-card"
                    />
                    <span className="flex items-center gap-1.5 font-display text-xs sm:text-sm font-extrabold text-brand-950 group-hover:text-brand-600 transition-colors whitespace-nowrap">
                      <span>{art.name}</span>
                      {art.kycStatus === "verified" && (
                        <ShieldCheck
                          className="h-3.5 w-3.5 text-accent-success shrink-0"
                          aria-label="Verified Artisan"
                        />
                      )}
                    </span>
                  </button>
                </AdminTableCell>

                <AdminTableCell className="font-display text-xs font-bold text-ink-secondary whitespace-nowrap">
                  {art.trade}
                </AdminTableCell>

                <AdminTableCell>
                  <AdminStatusPill status={art.kycStatus} />
                </AdminTableCell>

                <AdminTableCell className="text-right whitespace-nowrap">
                  <AdminActionMenu
                    label={art.name}
                    ariaLabel={`Actions for artisan ${art.name}`}
                    items={[
                      {
                        id: "view",
                        label: "View Details & Bookings",
                        icon: <Eye className="h-3.5 w-3.5" />,
                        variant: "primary",
                        onClick: () => onViewArtisan(art),
                      },
                      {
                        id: "review-kyc",
                        label:
                          art.kycStatus === "verified"
                            ? "Manage KYC & Bank"
                            : "Review & Verify KYC",
                        icon: <ShieldCheck className="h-3.5 w-3.5" />,
                        disabled: busyId === art.id,
                        onClick: () => onReviewKyc(art),
                      },
                      {
                        id: "edit",
                        label: "Edit Artisan Profile",
                        icon: <Pencil className="h-3.5 w-3.5" />,
                        onClick: () => onEditArtisan(art),
                      },
                      {
                        id: "toggle-online",
                        label: art.isOnline
                          ? "Set Offline"
                          : "Set Available Online",
                        icon: <Power className="h-3.5 w-3.5" />,
                        disabled: busyId === art.id,
                        onClick: () => onToggleOnline(art),
                      },
                      {
                        id: "delete",
                        label: "Delete Artisan",
                        icon: <Trash2 className="h-3.5 w-3.5" />,
                        variant: "danger",
                        dividerBefore: true,
                        onClick: () => onDeleteArtisan(art),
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
