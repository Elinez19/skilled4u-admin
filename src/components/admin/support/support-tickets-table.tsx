"use client";

import * as React from "react";
import {
  CheckCircle2,
  Eye,
  Headset,
  Pencil,
  Play,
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
import { PillBadge } from "@/components/landing/ui/pill-badge";
import { useTablePagination } from "@/hooks/admin/use-table-pagination";
import type { SupportTicket, TicketStatus } from "./types";

export interface SupportTicketsTableProps {
  items: SupportTicket[];
  selectedIds: string[];
  onToggleSelectAll: (checked: boolean, visibleIds: string[]) => void;
  onToggleSelectOne: (id: string) => void;
  onClearSelection: () => void;
  onResolveSelected: () => void;
  onDeleteSelected: () => void;
  onOpenCreate: () => void;
  onView: (ticket: SupportTicket) => void;
  onEdit: (ticket: SupportTicket) => void;
  onUpdateStatus: (id: string, nextStatus: TicketStatus) => void;
  onDelete: (ticket: SupportTicket) => void;
}

export function SupportTicketsTable({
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
}: SupportTicketsTableProps) {
  const {
    page,
    totalPages,
    totalItems,
    startIndex,
    endIndex,
    paginatedItems,
    setPage,
  } = useTablePagination(items, { pageSize: 8 });

  const visibleIds = paginatedItems.map((t) => t.id);
  const allSelected =
    paginatedItems.length > 0 &&
    paginatedItems.every((t) => selectedIds.includes(t.id));
  const someSelected =
    paginatedItems.some((t) => selectedIds.includes(t.id)) && !allSelected;

  return (
    <AdminDataTable
      title="Helpdesk Tickets"
      subtitle="Customer and artisan inquiries. Click a ticket code to inspect full details."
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
          <span>Log Ticket</span>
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
          itemLabel="tickets"
        />
      }
    >
      {items.length === 0 ? (
        <AdminEmptyState
          title="No Matching Tickets"
          description="Try clearing your filter or log a new support ticket."
          icon={<Headset className="h-5 w-5 text-accent-sky" />}
          action={
            <CtaButton variant="primary" size="xs" onClick={onOpenCreate}>
              <Plus className="h-3.5 w-3.5" />
              <span>Log Ticket</span>
            </CtaButton>
          }
        />
      ) : (
        <AdminTable>
          <AdminTableHeader>
            <AdminTableRow>
              <AdminTableHead className="w-10">
                <AdminCheckbox
                  aria-label="Select visible tickets"
                  checked={allSelected}
                  indeterminate={someSelected}
                  onChange={(e) =>
                    onToggleSelectAll(e.target.checked, visibleIds)
                  }
                />
              </AdminTableHead>
              <AdminTableHead>Ticket</AdminTableHead>
              <AdminTableHead>Requester</AdminTableHead>
              <AdminTableHead>Priority</AdminTableHead>
              <AdminTableHead>Status</AdminTableHead>
              <AdminTableHead className="text-right">Actions</AdminTableHead>
            </AdminTableRow>
          </AdminTableHeader>
          <AdminTableBody>
            {paginatedItems.map((tk) => (
              <AdminTableRow
                key={tk.id}
                isSelected={selectedIds.includes(tk.id)}
              >
                <AdminTableCell className="w-10">
                  <AdminCheckbox
                    aria-label={`Select ticket ${tk.ticketCode}`}
                    checked={selectedIds.includes(tk.id)}
                    onChange={() => onToggleSelectOne(tk.id)}
                  />
                </AdminTableCell>

                <AdminTableCell className="whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => onView(tk)}
                    className="text-left group cursor-pointer focus:outline-none"
                  >
                    <span className="font-mono text-xs font-extrabold text-brand-700 group-hover:text-brand-500 transition-colors">
                      {tk.ticketCode}
                    </span>
                  </button>
                </AdminTableCell>

                <AdminTableCell className="whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => onView(tk)}
                    className="text-left group cursor-pointer focus:outline-none"
                  >
                    <div className="font-display text-xs sm:text-sm font-extrabold text-brand-950 group-hover:text-brand-600 transition-colors">
                      {tk.requesterName}
                    </div>
                    <div className="text-[11px] font-semibold text-ink-secondary">
                      {tk.requesterRole}
                    </div>
                  </button>
                </AdminTableCell>

                <AdminTableCell>
                  <PillBadge
                    tone={tk.priority === "High" ? "porcelain" : "sky"}
                    icon={tk.priority === "High" ? "dot" : "none"}
                    className="px-2.5 py-0.5 text-[10px]"
                  >
                    {tk.priority}
                  </PillBadge>
                </AdminTableCell>

                <AdminTableCell>
                  <AdminStatusPill status={tk.status} />
                </AdminTableCell>

                <AdminTableCell className="text-right whitespace-nowrap">
                  <AdminActionMenu
                    label={tk.ticketCode}
                    ariaLabel={`Actions for ticket ${tk.ticketCode}`}
                    items={[
                      {
                        id: "view",
                        label: "View Details",
                        icon: <Eye className="h-3.5 w-3.5" />,
                        variant: "primary",
                        onClick: () => onView(tk),
                      },
                      ...(tk.status === "pending"
                        ? [
                            {
                              id: "start",
                              label: "Mark In Progress",
                              icon: <Play className="h-3.5 w-3.5" />,
                              onClick: () =>
                                onUpdateStatus(tk.id, "in_progress"),
                            },
                          ]
                        : []),
                      ...(tk.status !== "completed"
                        ? [
                            {
                              id: "resolve",
                              label: "Mark Resolved",
                              icon: <CheckCircle2 className="h-3.5 w-3.5" />,
                              onClick: () => onUpdateStatus(tk.id, "completed"),
                            },
                          ]
                        : []),
                      {
                        id: "edit",
                        label: "Edit Ticket",
                        icon: <Pencil className="h-3.5 w-3.5" />,
                        onClick: () => onEdit(tk),
                      },
                      {
                        id: "delete",
                        label: "Delete Ticket",
                        icon: <Trash2 className="h-3.5 w-3.5" />,
                        variant: "danger",
                        dividerBefore: true,
                        onClick: () => onDelete(tk),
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
