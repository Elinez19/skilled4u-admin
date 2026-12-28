"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  Headset,
  MessageSquare,
  Plus,
  Scale,
  Star,
} from "lucide-react";
import { DisputesTable } from "@/components/admin/disputes/disputes-table";
import type {
  DisputeFilter,
  DisputeItem,
  DisputeStatus,
} from "@/components/admin/disputes/types";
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
 * All mutations persist directly to NeonDB via /api/v1/support/tickets, /api/v1/disputes, and /api/v1/reviews.
 */
export function SupportWorkspace({
  initialTickets = [],
  initialDisputes = [],
  initialReviews = [],
  bookings = [],
  cityOptions = [],
  artisanNames = [],
  serviceTitles = [],
  initialView = null,
}: SupportWorkspaceProps) {
  const router = useRouter();
  const toast = useAdminToast();
  const tableSectionRef = React.useRef<HTMLDivElement | null>(null);

  const [tickets, setTickets] = React.useState<SupportTicket[]>(initialTickets);
  const [disputes, setDisputes] =
    React.useState<DisputeItem[]>(initialDisputes);
  const [reviews, setReviews] = React.useState<ReviewRecord[]>(initialReviews);
  const [saving, setSaving] = React.useState(false);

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

  // -------------------- Persisted Ticket Handlers --------------------
  const handleSaveTicket = async (
    data: Omit<SupportTicket, "id" | "ticketCode" | "updatedAt">,
    editingId: string | null
  ): Promise<boolean> => {
    setSaving(true);
    try {
      const res = await fetch("/api/v1/support/tickets", {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editingId ? { id: editingId, ...data } : data),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Ticket Save Failed", json?.error || "Could not save ticket.");
        return false;
      }
      if (editingId) {
        setTickets((prev) =>
          prev.map((t) => (t.id === editingId ? json.data : t))
        );
        toast.success("Ticket Updated", "Support ticket saved to NeonDB.");
      } else {
        setTickets((prev) => [json.data, ...prev]);
        toast.success("Ticket Logged", `Created ${json.data.ticketCode}.`);
      }
      router.refresh();
      return true;
    } catch {
      toast.error("Network Error", "Could not save support ticket.");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateTicketStatus = async (
    id: string,
    nextStatus: TicketStatus
  ) => {
    try {
      const res = await fetch("/api/v1/support/tickets", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, status: nextStatus }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Update Failed", json?.error || "Could not update ticket.");
        return;
      }
      setTickets((prev) => prev.map((t) => (t.id === id ? json.data : t)));
      router.refresh();
      toast.success(
        "Ticket Updated",
        `Status set to ${nextStatus.replace("_", " ")}.`
      );
    } catch {
      toast.error("Network Error", "Could not update ticket status.");
    }
  };

  const handleBatchResolveTickets = async () => {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    try {
      const res = await fetch("/api/v1/support/tickets", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids, status: "completed" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Batch Resolve Failed", json?.error || "Could not resolve tickets.");
        return;
      }
      const updatedMap = new Map<string, SupportTicket>(
        (json.data || []).map((t: SupportTicket) => [t.id, t])
      );
      setTickets((prev) => prev.map((t) => updatedMap.get(t.id) ?? t));
      router.refresh();
      toast.success("Tickets Resolved", `Resolved ${ids.length} ticket(s).`);
      clearSelection();
    } catch {
      toast.error("Network Error", "Could not resolve selected tickets.");
    }
  };

  const handleDeleteTickets = async (ids: string[]): Promise<boolean> => {
    if (ids.length === 0) return false;
    try {
      const query =
        ids.length === 1
          ? `id=${encodeURIComponent(ids[0])}`
          : `ids=${encodeURIComponent(ids.join(","))}`;
      const res = await fetch(`/api/v1/support/tickets?${query}`, {
        method: "DELETE",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Delete Failed", json?.error || "Could not delete ticket(s).");
        return false;
      }
      const removeSet = new Set<string>(json.deletedIds || ids);
      setTickets((prev) => prev.filter((t) => !removeSet.has(t.id)));
      router.refresh();
      toast.info("Tickets Removed", `Removed ${removeSet.size} ticket(s).`);
      return true;
    } catch {
      toast.error("Network Error", "Could not delete ticket(s).");
      return false;
    }
  };

  // -------------------- Persisted Dispute Handlers --------------------
  const handleSaveDispute = async (
    data: Omit<DisputeItem, "id" | "caseCode" | "createdAt">,
    editingId: string | null
  ): Promise<boolean> => {
    setSaving(true);
    try {
      const res = await fetch("/api/v1/disputes", {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editingId ? { id: editingId, ...data } : data),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Dispute Save Failed", json?.error || "Could not save dispute.");
        return false;
      }
      if (editingId) {
        setDisputes((prev) =>
          prev.map((d) => (d.id === editingId ? json.data : d))
        );
        toast.success("Case Updated", "Dispute case saved to NeonDB.");
      } else {
        setDisputes((prev) => [json.data, ...prev]);
        toast.success("Dispute Opened", `Opened case ${json.data.caseCode}.`);
      }
      router.refresh();
      return true;
    } catch {
      toast.error("Network Error", "Could not save dispute case.");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateDisputeStatus = async (
    id: string,
    nextStatus: DisputeStatus
  ) => {
    try {
      const res = await fetch("/api/v1/disputes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, status: nextStatus }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Update Failed", json?.error || "Could not update dispute.");
        return;
      }
      setDisputes((prev) => prev.map((d) => (d.id === id ? json.data : d)));
      router.refresh();
      toast.success("Case Updated", `Case status set to ${nextStatus}.`);
    } catch {
      toast.error("Network Error", "Could not update dispute status.");
    }
  };

  const handleBatchResolveDisputes = async () => {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    try {
      const res = await fetch("/api/v1/disputes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids, status: "resolved" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Batch Resolve Failed", json?.error || "Could not resolve cases.");
        return;
      }
      const updatedMap = new Map<string, DisputeItem>(
        (json.data || []).map((d: DisputeItem) => [d.id, d])
      );
      setDisputes((prev) => prev.map((d) => updatedMap.get(d.id) ?? d));
      router.refresh();
      toast.success("Disputes Resolved", `Resolved ${ids.length} case(s).`);
      clearSelection();
    } catch {
      toast.error("Network Error", "Could not resolve selected disputes.");
    }
  };

  const handleDeleteDisputes = async (ids: string[]): Promise<boolean> => {
    if (ids.length === 0) return false;
    try {
      const query =
        ids.length === 1
          ? `id=${encodeURIComponent(ids[0])}`
          : `ids=${encodeURIComponent(ids.join(","))}`;
      const res = await fetch(`/api/v1/disputes?${query}`, {
        method: "DELETE",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Delete Failed", json?.error || "Could not delete case(s).");
        return false;
      }
      const removeSet = new Set<string>(json.deletedIds || ids);
      setDisputes((prev) => prev.filter((d) => !removeSet.has(d.id)));
      router.refresh();
      toast.info("Cases Removed", `Removed ${removeSet.size} dispute(s).`);
      return true;
    } catch {
      toast.error("Network Error", "Could not delete dispute(s).");
      return false;
    }
  };

  // -------------------- Persisted Review Handlers --------------------
  const handleSaveReview = async (
    data: Omit<ReviewRecord, "id" | "createdAt">,
    editingId: string | null
  ): Promise<boolean> => {
    setSaving(true);
    try {
      const res = await fetch("/api/v1/reviews", {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editingId ? { id: editingId, ...data } : data),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Review Save Failed", json?.error || "Could not save review.");
        return false;
      }
      if (editingId) {
        setReviews((prev) =>
          prev.map((r) => (r.id === editingId ? json.data : r))
        );
        toast.success("Review Updated", "Customer review saved to NeonDB.");
      } else {
        setReviews((prev) => [json.data, ...prev]);
        toast.success("Review Added", `Added review by ${json.data.clientName}.`);
      }
      router.refresh();
      return true;
    } catch {
      toast.error("Network Error", "Could not save customer review.");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateReviewStatus = async (
    id: string,
    nextStatus: ReviewModerationStatus
  ) => {
    try {
      const res = await fetch("/api/v1/reviews", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, status: nextStatus }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Update Failed", json?.error || "Could not update review.");
        return;
      }
      setReviews((prev) => prev.map((r) => (r.id === id ? json.data : r)));
      router.refresh();
      toast.success("Review Updated", `Review marked ${nextStatus}.`);
    } catch {
      toast.error("Network Error", "Could not update review status.");
    }
  };

  const handleBatchVerifyReviews = async () => {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    try {
      const res = await fetch("/api/v1/reviews", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids, status: "verified" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Batch Verify Failed", json?.error || "Could not verify reviews.");
        return;
      }
      const updatedMap = new Map<string, ReviewRecord>(
        (json.data || []).map((r: ReviewRecord) => [r.id, r])
      );
      setReviews((prev) => prev.map((r) => updatedMap.get(r.id) ?? r));
      router.refresh();
      toast.success("Reviews Verified", `Verified ${ids.length} review(s).`);
      clearSelection();
    } catch {
      toast.error("Network Error", "Could not verify selected reviews.");
    }
  };

  const handleDeleteReviews = async (ids: string[]): Promise<boolean> => {
    if (ids.length === 0) return false;
    try {
      const query =
        ids.length === 1
          ? `id=${encodeURIComponent(ids[0])}`
          : `ids=${encodeURIComponent(ids.join(","))}`;
      const res = await fetch(`/api/v1/reviews?${query}`, {
        method: "DELETE",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Delete Failed", json?.error || "Could not delete review(s).");
        return false;
      }
      const removeSet = new Set<string>(json.deletedIds || ids);
      setReviews((prev) => prev.filter((r) => !removeSet.has(r.id)));
      router.refresh();
      toast.info("Reviews Removed", `Removed ${removeSet.size} review(s).`);
      return true;
    } catch {
      toast.error("Network Error", "Could not delete review(s).");
      return false;
    }
  };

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
          variant: "secondary",
          icon: <Plus className="h-4 w-4" />,
        }}
        secondaryCta={{
          label: "Open Live Chat",
          href: "/admin/chat",
          variant: "secondary",
          icon: <MessageSquare className="h-4 w-4" />,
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
                    Tickets, Disputes, and Reviews are synced directly with NeonDB.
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
                      size="sm"
                      className="h-10"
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
                    onResolveSelected={handleBatchResolveTickets}
                    onDeleteSelected={async () => {
                      const ok = await handleDeleteTickets([...selectedIds]);
                      if (ok) clearSelection();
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
                    onUpdateStatus={handleUpdateTicketStatus}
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
                    onResolveSelected={handleBatchResolveDisputes}
                    onDeleteSelected={async () => {
                      const ok = await handleDeleteDisputes([...selectedIds]);
                      if (ok) clearSelection();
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
                    onUpdateStatus={handleUpdateDisputeStatus}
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
                    onVerifySelected={handleBatchVerifyReviews}
                    onDeleteSelected={async () => {
                      const ok = await handleDeleteReviews([...selectedIds]);
                      if (ok) clearSelection();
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
                    onUpdateStatus={handleUpdateReviewStatus}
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
        saving={saving}
        onSave={handleSaveTicket}
      />

      <DisputeFormModal
        open={disputeModalOpen}
        onOpenChange={setDisputeModalOpen}
        editing={editingDispute}
        bookings={bookings}
        saving={saving}
        onSave={handleSaveDispute}
      />

      <ReviewFormModal
        open={reviewModalOpen}
        onOpenChange={setReviewModalOpen}
        editing={editingReview}
        artisanNames={artisanNames}
        serviceTitles={serviceTitles}
        saving={saving}
        onSave={handleSaveReview}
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
            <div className="flex flex-wrap items-center gap-2">
              {detailTarget.kind === "ticket" ? (
                <CtaButton
                  variant="primary"
                  size="xs"
                  onClick={async () => {
                    try {
                      const res = await fetch("/api/v1/chat/conversations", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          type: "support",
                          supportTicketId: detailTarget.record.id,
                        }),
                      });
                      const json = (await res.json()) as {
                        data?: { id?: string };
                      };
                      setDetailTarget(null);
                      if (json.data?.id) {
                        router.push(
                          `/admin/chat?conversationId=${encodeURIComponent(json.data.id)}`
                        );
                      } else {
                        router.push("/admin/chat");
                      }
                    } catch {
                      router.push("/admin/chat");
                    }
                  }}
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  <span>Open Live Chat</span>
                </CtaButton>
              ) : null}
              <CtaButton
                variant="secondary"
                size="xs"
                onClick={() => setDetailTarget(null)}
              >
                Close
              </CtaButton>
            </div>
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
                  ...(detailTarget.record.wouldHireAgain
                    ? [
                        {
                          label: "Would Hire Again",
                          value: detailTarget.record.wouldHireAgain,
                        },
                      ]
                    : []),
                  ...(detailTarget.record.tipAmount &&
                  detailTarget.record.tipAmount > 0
                    ? [
                        {
                          label: "Tip Included",
                          value: formatCurrency(detailTarget.record.tipAmount),
                        },
                      ]
                    : []),
                ]}
              />

              {detailTarget.record.tags && detailTarget.record.tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {detailTarget.record.tags.map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center rounded-full border border-brand-100 bg-surface-porcelain px-2.5 py-0.5 text-[11px] font-semibold text-brand-700"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}

              <div className="rounded-2xl border border-brand-100 bg-white/90 p-3.5">
                <span className="block font-display text-[10px] font-extrabold uppercase tracking-wider text-ink-muted">
                  Comment
                </span>
                <p className="mt-1 text-xs font-medium text-ink-primary leading-relaxed">
                  {detailTarget.record.comment
                    ? `“${detailTarget.record.comment}”`
                    : "No written comment provided."}
                </p>
              </div>

              {detailTarget.record.images &&
                detailTarget.record.images.length > 0 && (
                  <div className="rounded-2xl border border-brand-100 bg-white/90 p-3.5">
                    <span className="block font-display text-[10px] font-extrabold uppercase tracking-wider text-ink-muted mb-2">
                      Customer Photos ({detailTarget.record.images.length})
                    </span>
                    <div className="grid grid-cols-4 gap-2">
                      {detailTarget.record.images.map((imgUrl, idx) => (
                        <a
                          key={`${imgUrl}-${idx}`}
                          href={imgUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="block aspect-square overflow-hidden rounded-xl border border-brand-100 bg-surface-porcelain"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={imgUrl}
                            alt={`Review photo ${idx + 1}`}
                            className="h-full w-full object-cover"
                          />
                        </a>
                      ))}
                    </div>
                  </div>
                )}

              {detailTarget.record.artisanReply && (
                <div className="rounded-2xl border border-brand-200/70 bg-brand-50/50 p-3.5">
                  <span className="block font-display text-[10px] font-extrabold uppercase tracking-wider text-brand-700">
                    Artisan Reply
                    {detailTarget.record.artisanRepliedAt
                      ? ` · ${detailTarget.record.artisanRepliedAt}`
                      : ""}
                  </span>
                  <p className="mt-1 text-xs font-medium text-ink-primary leading-relaxed">
                    {detailTarget.record.artisanReply}
                  </p>
                </div>
              )}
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
        description="This permanently removes the record from NeonDB."
        confirmLabel="Delete"
        variant="danger"
        onConfirm={async () => {
          if (!confirmDelete) return;
          let ok = false;
          if (confirmDelete.kind === "ticket") {
            ok = await handleDeleteTickets([confirmDelete.id]);
          } else if (confirmDelete.kind === "dispute") {
            ok = await handleDeleteDisputes([confirmDelete.id]);
          } else {
            ok = await handleDeleteReviews([confirmDelete.id]);
          }
          if (ok) setConfirmDelete(null);
        }}
      />
    </div>
  );
}
