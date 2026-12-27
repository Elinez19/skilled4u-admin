"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  CalendarCheck,
  Headset,
  Plus,
  Scale,
  Star,
} from "lucide-react";
import { INITIAL_DISPUTES } from "@/components/admin/disputes/constants";
import { DisputesTable } from "@/components/admin/disputes/disputes-table";
import type {
  DisputeFilter,
  DisputeItem,
  DisputeStatus,
} from "@/components/admin/disputes/types";
import { INITIAL_REVIEWS } from "@/components/admin/reviews/constants";
import { ReviewsTable } from "@/components/admin/reviews/reviews-table";
import type {
  ReviewFilter,
  ReviewModerationStatus,
  ReviewRecord,
} from "@/components/admin/reviews/types";
import {
  AdminDetailGrid,
  AdminDetailModal,
} from "@/components/admin/ui/admin-detail-modal";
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
import { motionTokens } from "@/lib/motion";
import { formatCurrency } from "@/lib/utils";
import { INITIAL_TICKETS } from "./constants";
import {
  DisputeFormModal,
  ReviewFormModal,
  type SupportBookingRef,
  TicketFormModal,
} from "./support-modals";
import { SupportTicketsTable } from "./support-tickets-table";
import type { SupportTicket, TicketFilter, TicketStatus } from "./types";

export type SupportHubView = "tickets" | "disputes" | "reviews" | null;

export interface SupportWorkspaceProps {
  initialTickets?: SupportTicket[];
  initialDisputes?: DisputeItem[];
  initialReviews?: ReviewRecord[];
  bookings?: SupportBookingRef[];
  cityOptions?: string[];
  artisanNames?: string[];
  serviceTitles?: string[];
  initialView?: SupportHubView;
}

type SupportDetailTarget =
  | { kind: "ticket"; record: SupportTicket }
  | { kind: "dispute"; record: DisputeItem }
  | { kind: "review"; record: ReviewRecord }
  | null;

type SupportDeleteTarget =
  | { kind: "ticket"; id: string; label: string }
  | { kind: "dispute"; id: string; label: string }
  | { kind: "review"; id: string; label: string }
  | null;

/**
 * Unified Support Hub: Helpdesk Tickets, Job Disputes & Customer Reviews
 * Follows the 3-layer progressive disclosure pattern across all 3 support queues.
 */
export function SupportWorkspace({
  initialTickets = INITIAL_TICKETS,
  initialDisputes = INITIAL_DISPUTES,
  initialReviews,
  bookings = [],
  cityOptions = [],
  artisanNames = [],
  serviceTitles = [],
  initialView = null,
}: SupportWorkspaceProps) {
  const toast = useAdminToast();
  const tableSectionRef = React.useRef<HTMLDivElement | null>(null);

  const [tickets, setTickets] = React.useState<SupportTicket[]>(initialTickets);
  const [disputes, setDisputes] =
    React.useState<DisputeItem[]>(initialDisputes);
  const [reviews, setReviews] = React.useState<ReviewRecord[]>(
    initialReviews && initialReviews.length > 0
      ? initialReviews
      : INITIAL_REVIEWS
  );

  // Layer 2: Progressive Disclosure
  const [activeView, setActiveView] =
    React.useState<SupportHubView>(initialView);
  const [search, setSearch] = React.useState("");
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);

  const [ticketFilter, setTicketFilter] = React.useState<TicketFilter>("all");
  const [disputeFilter, setDisputeFilter] =
    React.useState<DisputeFilter>("all");
  const [reviewFilter, setReviewFilter] = React.useState<ReviewFilter>("all");

  // Layer 3: Single-Action Modals & Detail View
  const [ticketModalOpen, setTicketModalOpen] = React.useState(false);
  const [editingTicket, setEditingTicket] =
    React.useState<SupportTicket | null>(null);

  const [disputeModalOpen, setDisputeModalOpen] = React.useState(false);
  const [editingDispute, setEditingDispute] =
    React.useState<DisputeItem | null>(null);

  const [reviewModalOpen, setReviewModalOpen] = React.useState(false);
  const [editingReview, setEditingReview] =
    React.useState<ReviewRecord | null>(null);

  const [detailTarget, setDetailTarget] =
    React.useState<SupportDetailTarget>(null);
  const [confirmDelete, setConfirmDelete] =
    React.useState<SupportDeleteTarget>(null);

  const openQueue = React.useCallback((view: Exclude<SupportHubView, null>) => {
    setActiveView(view);
    setSearch("");
    setSelectedIds([]);
    setTicketFilter("all");
    setDisputeFilter("all");
    setReviewFilter("all");
    setTimeout(() => {
      tableSectionRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }, 60);
  }, []);

  // Hub summary metrics
  const openTicketsCount = tickets.filter(
    (t) => t.status !== "completed"
  ).length;
  const openDisputesCount = disputes.filter(
    (d) => d.status !== "resolved"
  ).length;
  const frozenEscrow = disputes
    .filter((d) => d.status !== "resolved")
    .reduce((sum, d) => sum + d.escrowAmount, 0);
  const avgRating =
    reviews.length > 0
      ? (
          reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length
        ).toFixed(1)
      : "5.0";

  // Filtered lists
  const q = search.trim().toLowerCase();

  const filteredTickets = React.useMemo(
    () =>
      tickets.filter((t) => {
        const matchesStatus =
          ticketFilter === "all" || t.status === ticketFilter;
        const matchesSearch =
          !q ||
          t.ticketCode.toLowerCase().includes(q) ||
          t.requesterName.toLowerCase().includes(q) ||
          t.subject.toLowerCase().includes(q);
        return matchesStatus && matchesSearch;
      }),
    [tickets, ticketFilter, q]
  );

  const filteredDisputes = React.useMemo(
    () =>
      disputes.filter((d) => {
        const matchesStatus =
          disputeFilter === "all" || d.status === disputeFilter;
        const matchesSearch =
          !q ||
          d.caseCode.toLowerCase().includes(q) ||
          d.bookingCode.toLowerCase().includes(q) ||
          d.clientName.toLowerCase().includes(q) ||
          d.artisanName.toLowerCase().includes(q);
        return matchesStatus && matchesSearch;
      }),
    [disputes, disputeFilter, q]
  );

  const filteredReviews = React.useMemo(
    () =>
      reviews.filter((r) => {
        const matchesStatus =
          reviewFilter === "all" || r.status === reviewFilter;
        const matchesSearch =
          !q ||
          r.clientName.toLowerCase().includes(q) ||
          r.artisanName.toLowerCase().includes(q) ||
          r.comment.toLowerCase().includes(q);
        return matchesStatus && matchesSearch;
      }),
    [reviews, reviewFilter, q]
  );

  // Filter tab options
  const ticketTabs: ReadonlyArray<AdminTabOption<TicketFilter>> =
    React.useMemo(
      () => [
        { id: "all", label: "All", count: tickets.length },
        {
          id: "pending",
          label: "Open",
          count: tickets.filter((t) => t.status === "pending").length,
        },
        {
          id: "in_progress",
          label: "In Progress",
          count: tickets.filter((t) => t.status === "in_progress").length,
        },
        {
          id: "completed",
          label: "Resolved",
          count: tickets.filter((t) => t.status === "completed").length,
        },
      ],
      [tickets]
    );

  const disputeTabs: ReadonlyArray<AdminTabOption<DisputeFilter>> =
    React.useMemo(
      () => [
        { id: "all", label: "All", count: disputes.length },
        {
          id: "disputed",
          label: "Disputed",
          count: disputes.filter((d) => d.status === "disputed").length,
        },
        {
          id: "held",
          label: "Escrow Frozen",
          count: disputes.filter((d) => d.status === "held").length,
        },
        {
          id: "resolved",
          label: "Resolved",
          count: disputes.filter((d) => d.status === "resolved").length,
        },
      ],
      [disputes]
    );

  const reviewTabs: ReadonlyArray<AdminTabOption<ReviewFilter>> =
    React.useMemo(
      () => [
        { id: "all", label: "All", count: reviews.length },
        {
          id: "verified",
          label: "Verified",
          count: reviews.filter((r) => r.status === "verified").length,
        },
        {
          id: "pending",
          label: "Pending",
          count: reviews.filter((r) => r.status === "pending").length,
        },
      ],
      [reviews]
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

  return (
    <div className="space-y-3 sm:space-y-4">
      <AdminHeroBanner
        eyebrow="Helpdesk · Disputes · Reviews"
        eyebrowIcon="shield"
        headline="Support & Trust Hub."
        highlightWords={["Support", "Trust", "Hub."]}
        subtitle="Manage customer and artisan helpdesk tickets, resolve job disputes, and moderate service ratings from one clear workspace."
        primaryCta={{
          label: "Log Support Ticket",
          onClick: () => {
            setEditingTicket(null);
            setTicketModalOpen(true);
          },
          variant: "primary",
          icon: <Plus className="h-4 w-4" />,
        }}
        secondaryCta={{
          label: "Go to Bookings",
          href: "/admin/bookings",
          variant: "secondary",
          icon: <CalendarCheck className="h-4 w-4" />,
          trailingArrow: true,
        }}
      />

      <AdminWorkspaceSlab tone="pearl" withPearlAsset>
        {/* LAYER 1: Progressive 3-Card Hub */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <AdminHubCard
            title="Helpdesk Tickets"
            description="Questions and assistance requests from customers and artisans."
            count={tickets.length}
            countLabel={`${openTicketsCount} open`}
            icon={<Headset className="h-4 w-4 text-ink-on-blue" />}
            ringTone="blue"
            alertBadge={openTicketsCount > 0 ? `${openTicketsCount} Open` : "All Clear"}
            alertTone={openTicketsCount > 0 ? "porcelain" : "sky"}
            isActive={activeView === "tickets"}
            viewLabel="View Tickets"
            onView={() => openQueue("tickets")}
            addLabel="Log"
            onAdd={() => {
              setEditingTicket(null);
              setTicketModalOpen(true);
            }}
          />

          <AdminHubCard
            title="Job Disputes"
            description="Escrow claims and arbitration between customers and artisans."
            count={disputes.length}
            countLabel={
              frozenEscrow > 0
                ? `${formatCurrency(frozenEscrow)} frozen`
                : "No frozen funds"
            }
            icon={<Scale className="h-4 w-4 text-accent-sky" />}
            ringTone="ink"
            alertBadge={
              openDisputesCount > 0 ? `${openDisputesCount} Open` : "Resolved"
            }
            alertTone={openDisputesCount > 0 ? "porcelain" : "sky"}
            isActive={activeView === "disputes"}
            viewLabel="View Disputes"
            onView={() => openQueue("disputes")}
            addLabel="Open"
            onAdd={() => {
              setEditingDispute(null);
              setDisputeModalOpen(true);
            }}
          />

          <AdminHubCard
            title="Customer Reviews"
            description="Star ratings and service feedback for completed jobs."
            count={reviews.length}
            countLabel={`Avg ${avgRating} ★`}
            icon={<Star className="h-4 w-4 text-accent-gold" />}
            ringTone="porcelain"
            isActive={activeView === "reviews"}
            viewLabel="View Reviews"
            onView={() => openQueue("reviews")}
            addLabel="Add"
            onAdd={() => {
              setEditingReview(null);
              setReviewModalOpen(true);
            }}
          />
        </div>

        {/* LAYER 2: On-Demand Minimal Paginated Table */}
        <div ref={tableSectionRef} className="mt-6 scroll-mt-24">
          <AnimatePresence mode="wait">
            {activeView === null ? (
              <motion.div
                key="support-hub-hint"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: motionTokens.duration.fast }}
                className="surface-gloss-card flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4"
              >
                <div className="space-y-0.5">
                  <p className="font-display text-sm font-extrabold text-brand-950">
                    Select a queue above to inspect or resolve items
                  </p>
                  <p className="text-xs font-medium text-ink-secondary">
                    Tickets, Disputes, and Reviews stay neatly tucked away until you open the queue you want to work on.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <CtaButton
                    variant="secondary"
                    size="xs"
                    onClick={() => openQueue("tickets")}
                  >
                    Tickets
                  </CtaButton>
                  <CtaButton
                    variant="secondary"
                    size="xs"
                    onClick={() => openQueue("disputes")}
                  >
                    Disputes
                  </CtaButton>
                  <CtaButton
                    variant="secondary"
                    size="xs"
                    onClick={() => openQueue("reviews")}
                  >
                    Reviews
                  </CtaButton>
                </div>
              </motion.div>
            ) : (
              <motion.div
                key={`support-${activeView}`}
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
                      size="xs"
                      onClick={() => {
                        setActiveView(null);
                        clearSelection();
                      }}
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      <span>Hide Table</span>
                    </CtaButton>

                    {activeView === "tickets" && (
                      <AdminSegmentedTabs
                        options={ticketTabs}
                        value={ticketFilter}
                        onChange={(next) => {
                          setTicketFilter(next);
                          clearSelection();
                        }}
                        ariaLabel="Filter support tickets"
                        layoutId="support-tickets-pill"
                      />
                    )}

                    {activeView === "disputes" && (
                      <AdminSegmentedTabs
                        options={disputeTabs}
                        value={disputeFilter}
                        onChange={(next) => {
                          setDisputeFilter(next);
                          clearSelection();
                        }}
                        ariaLabel="Filter disputes"
                        layoutId="support-disputes-pill"
                      />
                    )}

                    {activeView === "reviews" && (
                      <AdminSegmentedTabs
                        options={reviewTabs}
                        value={reviewFilter}
                        onChange={(next) => {
                          setReviewFilter(next);
                          clearSelection();
                        }}
                        ariaLabel="Filter reviews"
                        layoutId="support-reviews-pill"
                      />
                    )}
                  </div>

                  <AdminSearchInput
                    value={search}
                    onChange={setSearch}
                    placeholder={
                      activeView === "tickets"
                        ? "Search ticket code, requester, or subject..."
                        : activeView === "disputes"
                          ? "Search case code, booking, or parties..."
                          : "Search customer, artisan, or comment..."
                    }
                  />
                </div>

                {activeView === "tickets" && (
                  <SupportTicketsTable
                    items={filteredTickets}
                    selectedIds={selectedIds}
                    onToggleSelectAll={toggleSelectAllVisible}
                    onToggleSelectOne={toggleSelectOne}
                    onClearSelection={clearSelection}
                    onResolveSelected={() => {
                      const count = selectedIds.length;
                      setTickets((prev) =>
                        prev.map((t) =>
                          selectedIds.includes(t.id)
                            ? { ...t, status: "completed", updatedAt: "Just now" }
                            : t
                        )
                      );
                      toast.success("Tickets Resolved", `Resolved ${count} ticket(s).`);
                      clearSelection();
                    }}
                    onDeleteSelected={() => {
                      const count = selectedIds.length;
                      setTickets((prev) =>
                        prev.filter((t) => !selectedIds.includes(t.id))
                      );
                      toast.info("Tickets Removed", `Removed ${count} ticket(s).`);
                      clearSelection();
                    }}
                    onOpenCreate={() => {
                      setEditingTicket(null);
                      setTicketModalOpen(true);
                    }}
                    onView={(tk) =>
                      setDetailTarget({ kind: "ticket", record: tk })
                    }
                    onEdit={(tk) => {
                      setEditingTicket(tk);
                      setTicketModalOpen(true);
                    }}
                    onUpdateStatus={(id, nextStatus: TicketStatus) => {
                      setTickets((prev) =>
                        prev.map((t) =>
                          t.id === id
                            ? { ...t, status: nextStatus, updatedAt: "Just now" }
                            : t
                        )
                      );
                      toast.success("Ticket Updated", `Status set to ${nextStatus.replace("_", " ")}.`);
                    }}
                    onDelete={(tk) =>
                      setConfirmDelete({
                        kind: "ticket",
                        id: tk.id,
                        label: tk.ticketCode,
                      })
                    }
                  />
                )}

                {activeView === "disputes" && (
                  <DisputesTable
                    items={filteredDisputes}
                    selectedIds={selectedIds}
                    onToggleSelectAll={toggleSelectAllVisible}
                    onToggleSelectOne={toggleSelectOne}
                    onClearSelection={clearSelection}
                    onResolveSelected={() => {
                      const count = selectedIds.length;
                      setDisputes((prev) =>
                        prev.map((d) =>
                          selectedIds.includes(d.id)
                            ? { ...d, status: "resolved" }
                            : d
                        )
                      );
                      toast.success("Disputes Resolved", `Resolved ${count} case(s).`);
                      clearSelection();
                    }}
                    onDeleteSelected={() => {
                      const count = selectedIds.length;
                      setDisputes((prev) =>
                        prev.filter((d) => !selectedIds.includes(d.id))
                      );
                      toast.info("Cases Removed", `Removed ${count} dispute(s).`);
                      clearSelection();
                    }}
                    onOpenCreate={() => {
                      setEditingDispute(null);
                      setDisputeModalOpen(true);
                    }}
                    onView={(item) =>
                      setDetailTarget({ kind: "dispute", record: item })
                    }
                    onEdit={(item) => {
                      setEditingDispute(item);
                      setDisputeModalOpen(true);
                    }}
                    onUpdateStatus={(id, nextStatus: DisputeStatus) => {
                      setDisputes((prev) =>
                        prev.map((d) =>
                          d.id === id ? { ...d, status: nextStatus } : d
                        )
                      );
                      toast.success("Case Updated", `Case status set to ${nextStatus}.`);
                    }}
                    onDelete={(item) =>
                      setConfirmDelete({
                        kind: "dispute",
                        id: item.id,
                        label: item.caseCode,
                      })
                    }
                  />
                )}

                {activeView === "reviews" && (
                  <ReviewsTable
                    items={filteredReviews}
                    selectedIds={selectedIds}
                    onToggleSelectAll={toggleSelectAllVisible}
                    onToggleSelectOne={toggleSelectOne}
                    onClearSelection={clearSelection}
                    onVerifySelected={() => {
                      const count = selectedIds.length;
                      setReviews((prev) =>
                        prev.map((r) =>
                          selectedIds.includes(r.id)
                            ? { ...r, status: "verified" }
                            : r
                        )
                      );
                      toast.success("Reviews Verified", `Verified ${count} review(s).`);
                      clearSelection();
                    }}
                    onDeleteSelected={() => {
                      const count = selectedIds.length;
                      setReviews((prev) =>
                        prev.filter((r) => !selectedIds.includes(r.id))
                      );
                      toast.info("Reviews Removed", `Removed ${count} review(s).`);
                      clearSelection();
                    }}
                    onOpenCreate={() => {
                      setEditingReview(null);
                      setReviewModalOpen(true);
                    }}
                    onView={(rev) =>
                      setDetailTarget({ kind: "review", record: rev })
                    }
                    onEdit={(rev) => {
                      setEditingReview(rev);
                      setReviewModalOpen(true);
                    }}
                    onUpdateStatus={(id, nextStatus: ReviewModerationStatus) => {
                      setReviews((prev) =>
                        prev.map((r) =>
                          r.id === id ? { ...r, status: nextStatus } : r
                        )
                      );
                      toast.success("Review Updated", `Review marked ${nextStatus}.`);
                    }}
                    onDelete={(rev) =>
                      setConfirmDelete({
                        kind: "review",
                        id: rev.id,
                        label: `${rev.clientName}'s review`,
                      })
                    }
                  />
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </AdminWorkspaceSlab>

      {/* LAYER 3: Single-Action Modals */}
      <TicketFormModal
        open={ticketModalOpen}
        onOpenChange={setTicketModalOpen}
        editing={editingTicket}
        cityOptions={cityOptions}
        onSave={(data, editingId) => {
          if (editingId) {
            setTickets((prev) =>
              prev.map((t) =>
                t.id === editingId
                  ? { ...t, ...data, updatedAt: "Just now" }
                  : t
              )
            );
            toast.success("Ticket Updated", "Support ticket saved.");
          } else {
            const num = 510 + tickets.length;
            const created: SupportTicket = {
              id: `tk_${num}_${Date.now()}`,
              ticketCode: `SUP-${num}`,
              ...data,
              updatedAt: "Just now",
            };
            setTickets((prev) => [created, ...prev]);
            toast.success("Ticket Logged", `Created ${created.ticketCode}.`);
          }
        }}
      />

      <DisputeFormModal
        open={disputeModalOpen}
        onOpenChange={setDisputeModalOpen}
        editing={editingDispute}
        bookings={bookings}
        onSave={(data, editingId) => {
          if (editingId) {
            setDisputes((prev) =>
              prev.map((d) => (d.id === editingId ? { ...d, ...data } : d))
            );
            toast.success("Case Updated", "Dispute case saved.");
          } else {
            const num = 9042 + disputes.length;
            const created: DisputeItem = {
              id: `dsp_${num}_${Date.now()}`,
              caseCode: `DSP-${num}`,
              ...data,
              createdAt: "Just now",
            };
            setDisputes((prev) => [created, ...prev]);
            toast.success("Dispute Opened", `Opened case ${created.caseCode}.`);
          }
        }}
      />

      <ReviewFormModal
        open={reviewModalOpen}
        onOpenChange={setReviewModalOpen}
        editing={editingReview}
        artisanNames={artisanNames}
        serviceTitles={serviceTitles}
        onSave={(data, editingId) => {
          if (editingId) {
            setReviews((prev) =>
              prev.map((r) => (r.id === editingId ? { ...r, ...data } : r))
            );
            toast.success("Review Updated", "Customer review saved.");
          } else {
            const created: ReviewRecord = {
              id: `rev_${Date.now()}`,
              ...data,
              createdAt: "Just now",
            };
            setReviews((prev) => [created, ...prev]);
            toast.success("Review Added", `Added review by ${data.clientName}.`);
          }
        }}
      />

      {/* Detail Inspection Modal */}
      {detailTarget && (
        <AdminDetailModal
          open
          onOpenChange={(open) => {
            if (!open) setDetailTarget(null);
          }}
          eyebrow={
            detailTarget.kind === "ticket"
              ? "Support Ticket"
              : detailTarget.kind === "dispute"
                ? "Dispute Case"
                : "Customer Review"
          }
          title={
            detailTarget.kind === "ticket"
              ? detailTarget.record.ticketCode
              : detailTarget.kind === "dispute"
                ? detailTarget.record.caseCode
                : `${detailTarget.record.clientName} (${detailTarget.record.rating} ★)`
          }
          subtitle={
            detailTarget.kind === "ticket"
              ? `${detailTarget.record.requesterName} · ${detailTarget.record.city}`
              : detailTarget.kind === "dispute"
                ? `${detailTarget.record.clientName} vs ${detailTarget.record.artisanName}`
                : `Artisan: ${detailTarget.record.artisanName} · ${detailTarget.record.serviceTitle}`
          }
          status={detailTarget.record.status}
          footer={
            <CtaButton
              variant="secondary"
              size="xs"
              onClick={() => setDetailTarget(null)}
            >
              Close
            </CtaButton>
          }
        >
          {detailTarget.kind === "ticket" && (
            <>
              <AdminDetailGrid
                items={[
                  { label: "Requester", value: detailTarget.record.requesterName },
                  { label: "Role", value: detailTarget.record.requesterRole },
                  { label: "City", value: detailTarget.record.city },
                  { label: "Priority", value: detailTarget.record.priority },
                ]}
              />
              <div className="rounded-2xl border border-brand-100 bg-white/90 p-3.5">
                <span className="block font-display text-[10px] font-extrabold uppercase tracking-wider text-ink-muted">
                  Subject
                </span>
                <p className="mt-1 text-xs font-medium text-ink-primary leading-relaxed">
                  {detailTarget.record.subject}
                </p>
              </div>
            </>
          )}

          {detailTarget.kind === "dispute" && (
            <>
              <AdminDetailGrid
                items={[
                  { label: "Booking Code", value: detailTarget.record.bookingCode },
                  {
                    label: "Escrow Held",
                    value: formatCurrency(detailTarget.record.escrowAmount),
                  },
                  { label: "Customer", value: detailTarget.record.clientName },
                  { label: "Artisan", value: detailTarget.record.artisanName },
                ]}
              />
              <div className="rounded-2xl border border-brand-100 bg-white/90 p-3.5">
                <span className="block font-display text-[10px] font-extrabold uppercase tracking-wider text-ink-muted">
                  Claim Summary
                </span>
                <p className="mt-1 text-xs font-medium text-ink-primary leading-relaxed">
                  {detailTarget.record.reason}
                </p>
              </div>
            </>
          )}

          {detailTarget.kind === "review" && (
            <>
              <AdminDetailGrid
                items={[
                  { label: "Customer", value: detailTarget.record.clientName },
                  { label: "Artisan", value: detailTarget.record.artisanName },
                  { label: "Service", value: detailTarget.record.serviceTitle },
                  { label: "Rating", value: `${detailTarget.record.rating}.0 / 5.0` },
                ]}
              />
              <div className="rounded-2xl border border-brand-100 bg-white/90 p-3.5">
                <span className="block font-display text-[10px] font-extrabold uppercase tracking-wider text-ink-muted">
                  Comment
                </span>
                <p className="mt-1 text-xs font-medium text-ink-primary leading-relaxed">
                  &ldquo;{detailTarget.record.comment}&rdquo;
                </p>
              </div>
            </>
          )}
        </AdminDetailModal>
      )}

      {/* Focused Delete Confirmation Dialog */}
      <AdminDialogModal
        open={Boolean(confirmDelete)}
        onOpenChange={(open) => {
          if (!open) setConfirmDelete(null);
        }}
        eyebrow="Remove Record"
        title={`Delete ${confirmDelete?.label}?`}
        description="This removes the record from the active queue."
        confirmLabel="Delete"
        variant="danger"
        onConfirm={() => {
          if (!confirmDelete) return;
          if (confirmDelete.kind === "ticket") {
            setTickets((prev) => prev.filter((t) => t.id !== confirmDelete.id));
          } else if (confirmDelete.kind === "dispute") {
            setDisputes((prev) => prev.filter((d) => d.id !== confirmDelete.id));
          } else {
            setReviews((prev) => prev.filter((r) => r.id !== confirmDelete.id));
          }
          toast.info("Removed", `${confirmDelete.label} deleted.`);
          setConfirmDelete(null);
        }}
      />
    </div>
  );
}
