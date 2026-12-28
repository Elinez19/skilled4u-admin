"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  CalendarCheck,
  CheckCircle2,
  Clock,
  CreditCard,
  Play,
  Plus,
} from "lucide-react";
import { AdminDialogModal } from "@/components/admin/ui/admin-dialog-modal";
import { AdminSearchInput } from "@/components/admin/ui/admin-form-controls";
import {
  AdminHeroBanner,
  AdminWorkspaceSlab,
} from "@/components/admin/ui/admin-hero-banner";
import { AdminHubCard } from "@/components/admin/ui/admin-hub-card";
import {
  AdminSegmentedTabs,
  type AdminTabOption,
} from "@/components/admin/ui/admin-segmented-tabs";
import { useAdminToast } from "@/components/admin/ui/admin-toast";
import { CtaButton } from "@/components/landing/ui/cta-button";
import type { BookingRow } from "@/db/schema";
import { useBookingsDispatch } from "@/hooks/admin/use-bookings-dispatch";
import { motionTokens } from "@/lib/motion";
import { BookingDispatchTable } from "./booking-dispatch-table";
import { BookingDetailModal } from "./modals/booking-detail-modal";
import { BookingFormModal } from "./modals/booking-form-modal";
import type {
  BookingArtisanOption,
  BookingCategoryOption,
  BookingCustomerOption,
  BookingStatusFilter,
  ConnectedPaymentSummary,
} from "./types";

export interface BookingsDispatchWorkspaceProps {
  initialBookings: BookingRow[];
  customers?: BookingCustomerOption[];
  artisans?: BookingArtisanOption[];
  categories?: BookingCategoryOption[];
  paymentsByBooking?: Record<string, ConnectedPaymentSummary>;
  initialStatusFilter?: BookingStatusFilter | null;
  initialBookingId?: string | null;
}

export function BookingsDispatchWorkspace({
  initialBookings,
  customers = [],
  artisans = [],
  categories = [],
  paymentsByBooking = {},
  initialStatusFilter = null,
  initialBookingId = null,
}: BookingsDispatchWorkspaceProps) {
  const {
    items,
    busyId,
    saving,
    updateBookingFields,
    deleteBooking,
    saveBookingRecord,
    batchComplete,
    batchDelete,
  } = useBookingsDispatch(initialBookings);

  const toast = useAdminToast();
  const tableSectionRef = React.useRef<HTMLDivElement | null>(null);

  // Layer 2: Progressive Disclosure — Table stays hidden until a stage card is clicked
  const [tableOpen, setTableOpen] = React.useState(
    initialStatusFilter !== null || Boolean(initialBookingId)
  );
  const [statusFilter, setStatusFilter] = React.useState<BookingStatusFilter>(
    initialStatusFilter ?? "all"
  );
  const [search, setSearch] = React.useState("");
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);

  // Layer 3: Single-Action Modals & Connected Detail View
  const [formModalOpen, setFormModalOpen] = React.useState(false);
  const [editingBooking, setEditingBooking] = React.useState<BookingRow | null>(
    null
  );
  const [viewingBookingId, setViewingBookingId] = React.useState<string | null>(
    initialBookingId
  );
  const [confirmCancel, setConfirmCancel] = React.useState<BookingRow | null>(
    null
  );
  const [confirmDelete, setConfirmDelete] = React.useState<BookingRow | null>(
    null
  );

  const viewingBooking = React.useMemo(
    () => items.find((b) => b.id === viewingBookingId) ?? null,
    [items, viewingBookingId]
  );

  const openTable = React.useCallback((nextStatus: BookingStatusFilter) => {
    setTableOpen(true);
    setStatusFilter(nextStatus);
    setSearch("");
    setSelectedIds([]);
    setTimeout(() => {
      tableSectionRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }, 60);
  }, []);

  // Counts for Hub & Filter Tabs
  const pendingCount = items.filter((b) => b.status === "pending").length;
  const acceptedCount = items.filter((b) => b.status === "accepted").length;
  const inProgressCount = items.filter(
    (b) => b.status === "in_progress"
  ).length;
  const activeCount = acceptedCount + inProgressCount;
  const completedCount = items.filter((b) => b.status === "completed").length;
  const cancelledCount = items.filter((b) => b.status === "cancelled").length;

  const dbTimeOptions = React.useMemo(() => {
    const unique = new Set<string>();
    for (const bk of items) {
      if (bk.scheduledTime?.trim()) unique.add(bk.scheduledTime.trim());
    }
    return Array.from(unique).sort((a, b) => a.localeCompare(b));
  }, [items]);

  const filteredBookings = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((bk) => {
      const matchesStatus =
        statusFilter === "all" || bk.status === statusFilter;
      const matchesSearch =
        !q ||
        bk.bookingCode.toLowerCase().includes(q) ||
        bk.clientName.toLowerCase().includes(q) ||
        bk.artisanName.toLowerCase().includes(q) ||
        bk.serviceTitle.toLowerCase().includes(q);
      return matchesStatus && matchesSearch;
    });
  }, [items, statusFilter, search]);

  const filterTabOptions: ReadonlyArray<AdminTabOption<BookingStatusFilter>> =
    React.useMemo(
      () => [
        { id: "all", label: "All", count: items.length },
        { id: "pending", label: "Pending", count: pendingCount },
        { id: "accepted", label: "Accepted", count: acceptedCount },
        { id: "in_progress", label: "In Progress", count: inProgressCount },
        { id: "completed", label: "Completed", count: completedCount },
        { id: "cancelled", label: "Cancelled", count: cancelledCount },
      ],
      [
        items.length,
        pendingCount,
        acceptedCount,
        inProgressCount,
        completedCount,
        cancelledCount,
      ]
    );

  const toggleSelectAllVisible = React.useCallback(
    (checked: boolean, visibleIds: string[]) => {
      if (checked) {
        setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
      } else {
        const removeSet = new Set(visibleIds);
        setSelectedIds((prev) => prev.filter((id) => !removeSet.has(id)));
      }
    },
    []
  );

  const toggleSelectOne = React.useCallback((id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]
    );
  }, []);

  const clearSelection = React.useCallback(() => setSelectedIds([]), []);

  const handleAdvanceStatus = React.useCallback(
    async (bk: BookingRow, nextStatus: string) => {
      const result = await updateBookingFields(bk.id, { status: nextStatus });
      if (result.ok) {
        toast.success("Booking Updated", result.message);
      } else {
        toast.error("Update Failed", result.message);
      }
    },
    [updateBookingFields, toast]
  );

  return (
    <div className="space-y-3 sm:space-y-4">
      <AdminHeroBanner
        eyebrow="Customer Jobs & Live Dispatch"
        eyebrowIcon="pin"
        headline="Bookings & Dispatch."
        highlightWords={["Bookings", "Dispatch."]}
        subtitle="Pair customers with verified artisans, track jobs from request to completion, and inspect linked escrow payments."
        primaryCta={{
          label: "New Booking",
          onClick: () => {
            setEditingBooking(null);
            setFormModalOpen(true);
          },
          variant: "primary",
          icon: <Plus className="h-4 w-4" />,
        }}
        secondaryCta={{
          label: "Open Payments",
          href: "/admin/payments",
          variant: "secondary",
          icon: <CreditCard className="h-4 w-4" />,
          trailingArrow: true,
        }}
      />

      <AdminWorkspaceSlab tone="pearl" withPearlAsset>
        {/* LAYER 1: Progressive Stage Hub */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          <AdminHubCard
            title="Pending Requests"
            description="New bookings waiting for artisan confirmation."
            count={pendingCount}
            countLabel="waiting"
            icon={<Clock className="h-4 w-4 text-ink-on-blue" />}
            ringTone="blue"
            alertBadge={pendingCount > 0 ? "Needs Dispatch" : "All Clear"}
            alertTone={pendingCount > 0 ? "porcelain" : "sky"}
            isActive={tableOpen && statusFilter === "pending"}
            viewLabel="View Pending"
            onView={() => openTable("pending")}
          />

          <AdminHubCard
            title="Active Jobs"
            description="Bookings accepted or currently in progress on-site."
            count={activeCount}
            countLabel={`${inProgressCount} on-site`}
            icon={<Play className="h-4 w-4 text-accent-sky" />}
            ringTone="ink"
            isActive={
              tableOpen &&
              (statusFilter === "accepted" || statusFilter === "in_progress")
            }
            viewLabel="View In Progress"
            onView={() =>
              openTable(inProgressCount > 0 ? "in_progress" : "accepted")
            }
          />

          <AdminHubCard
            title="Completed Jobs"
            description="Finished services ready for escrow payout."
            count={completedCount}
            countLabel="completed"
            icon={<CheckCircle2 className="h-4 w-4 text-brand-600" />}
            ringTone="porcelain"
            isActive={tableOpen && statusFilter === "completed"}
            viewLabel="View Completed"
            onView={() => openTable("completed")}
          />

          <AdminHubCard
            title="All Bookings"
            description="Browse the complete booking history and dispatch queue."
            count={items.length}
            countLabel={`${cancelledCount} cancelled`}
            icon={<CalendarCheck className="h-4 w-4 text-brand-700" />}
            ringTone="porcelain"
            isActive={tableOpen && statusFilter === "all"}
            viewLabel="View All"
            onView={() => openTable("all")}
            addLabel="New"
            onAdd={() => {
              setEditingBooking(null);
              setFormModalOpen(true);
            }}
          />
        </div>

        {/* LAYER 2: On-Demand Minimal Paginated Table */}
        <div ref={tableSectionRef} className="mt-6 scroll-mt-24">
          <AnimatePresence mode="wait">
            {!tableOpen ? (
              <motion.div
                key="bookings-hub-hint"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: motionTokens.duration.fast }}
                className="surface-gloss-card flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4"
              >
                <div className="space-y-0.5">
                  <p className="font-display text-sm font-extrabold text-brand-950">
                    Choose a booking stage above to inspect jobs
                  </p>
                  <p className="text-xs font-medium text-ink-secondary">
                    The dispatch table opens only when you choose a queue to work on, or click New Booking to dispatch an artisan right away.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <CtaButton
                    variant="secondary"
                    size="xs"
                    onClick={() => openTable("all")}
                  >
                    View All Bookings
                  </CtaButton>
                </div>
              </motion.div>
            ) : (
              <motion.div
                key="bookings-table-panel"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: motionTokens.duration.base }}
                className="space-y-4"
              >
                <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <CtaButton
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="h-10"
                      onClick={() => {
                        setTableOpen(false);
                        clearSelection();
                      }}
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      <span>Hide Table</span>
                    </CtaButton>

                    <AdminSegmentedTabs
                      options={filterTabOptions}
                      value={statusFilter}
                      onChange={(next) => {
                        setStatusFilter(next);
                        clearSelection();
                      }}
                      ariaLabel="Filter bookings by status"
                      layoutId="bookings-status-filter-pill"
                    />
                  </div>

                  <AdminSearchInput
                    value={search}
                    onChange={setSearch}
                    placeholder="Search code, customer, artisan, or service..."
                  />
                </div>

                <BookingDispatchTable
                  filteredBookings={filteredBookings}
                  selectedIds={selectedIds}
                  busyId={busyId}
                  onToggleSelectAll={toggleSelectAllVisible}
                  onToggleSelectOne={toggleSelectOne}
                  onClearSelection={clearSelection}
                  onBatchComplete={async () => {
                    const ids = [...selectedIds];
                    const result = await batchComplete(ids);
                    if (result.ok) {
                      toast.success("Bookings Updated", result.message);
                    } else {
                      toast.error("Update Failed", result.message);
                    }
                    clearSelection();
                  }}
                  onBatchDelete={async () => {
                    const ids = [...selectedIds];
                    const result = await batchDelete(ids);
                    if (result.ok) {
                      toast.success("Bookings Removed", result.message);
                    } else {
                      toast.error("Delete Failed", result.message);
                    }
                    clearSelection();
                  }}
                  onAddNewBooking={() => {
                    setEditingBooking(null);
                    setFormModalOpen(true);
                  }}
                  onViewBooking={(bk) => setViewingBookingId(bk.id)}
                  onEditBooking={(bk) => {
                    setEditingBooking(bk);
                    setFormModalOpen(true);
                  }}
                  onAdvanceBookingStatus={handleAdvanceStatus}
                  onCancelBooking={(bk) => setConfirmCancel(bk)}
                  onDeleteBooking={(bk) => setConfirmDelete(bk)}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </AdminWorkspaceSlab>

      {/* LAYER 3: Single-Action Modals & Connected Detail Modal */}
      <BookingFormModal
        open={formModalOpen}
        onOpenChange={setFormModalOpen}
        editingBooking={editingBooking}
        customers={customers}
        artisans={artisans}
        categories={categories}
        timeOptions={dbTimeOptions}
        saving={saving}
        onSubmit={async (values) => {
          const result = await saveBookingRecord(values);
          if (result.ok) {
            toast.success(
              values.editingId ? "Booking Updated" : "Booking Created",
              result.message
            );
            return true;
          }
          toast.error("Action Failed", result.message);
          return false;
        }}
      />

      <BookingDetailModal
        booking={viewingBooking}
        onClose={() => setViewingBookingId(null)}
        connectedPayment={
          viewingBooking ? paymentsByBooking[viewingBooking.id] ?? null : null
        }
        busy={busyId === viewingBooking?.id}
        onEdit={(bk) => {
          setEditingBooking(bk);
          setFormModalOpen(true);
        }}
        onAdvanceStatus={handleAdvanceStatus}
      />

      <AdminDialogModal
        open={Boolean(confirmCancel)}
        onOpenChange={(open) => {
          if (!open) setConfirmCancel(null);
        }}
        eyebrow="Cancel Booking"
        title={`Cancel ${confirmCancel?.bookingCode}?`}
        description={`This marks the booking for ${confirmCancel?.clientName} with ${confirmCancel?.artisanName} as cancelled.`}
        confirmLabel="Cancel Booking"
        variant="warning"
        confirmLoading={busyId === confirmCancel?.id}
        onConfirm={async () => {
          if (!confirmCancel) return;
          const target = confirmCancel;
          const result = await updateBookingFields(target.id, {
            status: "cancelled",
          });
          if (result.ok) {
            toast.success("Booking Cancelled", result.message);
            setConfirmCancel(null);
          } else {
            toast.error("Action Failed", result.message);
          }
        }}
      />

      <AdminDialogModal
        open={Boolean(confirmDelete)}
        onOpenChange={(open) => {
          if (!open) setConfirmDelete(null);
        }}
        eyebrow="Delete Booking"
        title={`Delete ${confirmDelete?.bookingCode}?`}
        description={`This permanently removes booking ${confirmDelete?.bookingCode} from the dispatch queue.`}
        confirmLabel="Delete Booking"
        variant="danger"
        confirmLoading={busyId === confirmDelete?.id}
        onConfirm={async () => {
          if (!confirmDelete) return;
          const target = confirmDelete;
          const result = await deleteBooking(target.id);
          if (result.ok) {
            toast.success("Booking Deleted", result.message);
            setConfirmDelete(null);
          } else {
            toast.error("Delete Failed", result.message);
          }
        }}
      />
    </div>
  );
}
