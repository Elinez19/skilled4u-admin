"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  CalendarCheck,
  CheckCircle2,
  EyeOff,
  Layers,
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
import type { CategoryRow } from "@/db/schema";
import { useCategoriesTaxonomy } from "@/hooks/admin/use-categories-taxonomy";
import { motionTokens } from "@/lib/motion";
import { formatCurrency } from "@/lib/utils";
import { CategoriesTable } from "./categories-table";
import { ServiceDetailModal } from "./modals/service-detail-modal";
import { ServiceFormModal } from "./modals/service-form-modal";
import type {
  ConnectedArtisanSummary,
  ConnectedServiceBookingSummary,
  ServiceDirectoryView,
  ServiceStatusFilter,
} from "./types";

export interface CategoriesTaxonomyWorkspaceProps {
  initialCategories: CategoryRow[];
  artisansByCategory?: Record<string, ConnectedArtisanSummary[]>;
  bookingsByCategory?: Record<string, ConnectedServiceBookingSummary[]>;
  initialView?: ServiceDirectoryView;
}

export function CategoriesTaxonomyWorkspace({
  initialCategories,
  artisansByCategory = {},
  bookingsByCategory = {},
  initialView = null,
}: CategoriesTaxonomyWorkspaceProps) {
  const {
    items,
    saving,
    saveCategory,
    toggleCategoryActive,
    deleteCategory,
    batchToggleCategoryActive,
    batchDeleteCategories,
  } = useCategoriesTaxonomy(initialCategories);

  const toast = useAdminToast();
  const tableSectionRef = React.useRef<HTMLDivElement | null>(null);

  // Layer 2: Progressive Disclosure — Table stays hidden until a hub card is clicked
  const [tableOpen, setTableOpen] = React.useState(initialView !== null);
  const [statusFilter, setStatusFilter] = React.useState<ServiceStatusFilter>(
    initialView ?? "all"
  );
  const [search, setSearch] = React.useState("");
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);

  // Layer 3: Single-Action Modals & Connected Detail View
  const [formModalOpen, setFormModalOpen] = React.useState(false);
  const [editingCategory, setEditingCategory] =
    React.useState<CategoryRow | null>(null);
  const [viewingCategory, setViewingCategory] =
    React.useState<CategoryRow | null>(null);
  const [confirmDelete, setConfirmDelete] = React.useState<CategoryRow | null>(
    null
  );

  const openTable = React.useCallback((filter: ServiceStatusFilter) => {
    setTableOpen(true);
    setStatusFilter(filter);
    setSearch("");
    setSelectedIds([]);
    setTimeout(() => {
      tableSectionRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }, 60);
  }, []);

  const activeCount = items.filter((c) => c.isActive).length;
  const hiddenCount = items.filter((c) => !c.isActive).length;
  const avgPrice =
    items.length > 0
      ? Math.round(
          items.reduce((sum, c) => sum + c.basePrice, 0) / items.length
        )
      : 0;
  const totalSubServices = items.reduce(
    (sum, c) => sum + (c.subServices?.length || 0),
    0
  );

  const filteredCategories = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((cat) => {
      const matchesStatus =
        statusFilter === "all" ||
        (statusFilter === "active" && cat.isActive) ||
        (statusFilter === "hidden" && !cat.isActive);
      const matchesSearch =
        !q ||
        cat.title.toLowerCase().includes(q) ||
        cat.slug.toLowerCase().includes(q) ||
        (cat.subServices || []).some((s) => s.toLowerCase().includes(q));
      return matchesStatus && matchesSearch;
    });
  }, [items, statusFilter, search]);

  const filterOptions: ReadonlyArray<AdminTabOption<ServiceStatusFilter>> =
    React.useMemo(
      () => [
        { id: "all", label: "All Services", count: items.length },
        { id: "active", label: "Active", count: activeCount },
        { id: "hidden", label: "Hidden", count: hiddenCount },
      ],
      [items.length, activeCount, hiddenCount]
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
        eyebrow="Services & Starting Prices"
        eyebrowIcon="pin"
        headline="Services Customers Can Book."
        highlightWords={["Services", "Book."]}
        subtitle="Manage trade categories, bookable sub-services, and baseline pricing. Every service connects directly to artisans and bookings."
        primaryCta={{
          label: "Add Service Category",
          onClick: () => {
            setEditingCategory(null);
            setFormModalOpen(true);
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
        {/* LAYER 1: Progressive Action Hub */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <AdminHubCard
            title="Active Services"
            description="Published trade categories live for customer bookings."
            count={activeCount}
            countLabel={avgPrice > 0 ? `Avg ${formatCurrency(avgPrice)}` : "Live"}
            icon={<CheckCircle2 className="h-4 w-4 text-ink-on-blue" />}
            ringTone="blue"
            isActive={tableOpen && statusFilter === "active"}
            viewLabel="View Active"
            onView={() => openTable("active")}
            addLabel="Add"
            onAdd={() => {
              setEditingCategory(null);
              setFormModalOpen(true);
            }}
          />

          <AdminHubCard
            title="Hidden Services"
            description="Paused or draft categories not shown to customers."
            count={hiddenCount}
            countLabel="hidden"
            icon={<EyeOff className="h-4 w-4 text-accent-sky" />}
            ringTone="ink"
            isActive={tableOpen && statusFilter === "hidden"}
            viewLabel="View Hidden"
            onView={() => openTable("hidden")}
          />

          <AdminHubCard
            title="Full Service Catalog"
            description="Browse every trade category and its sub-services."
            count={items.length}
            countLabel={`${totalSubServices} sub-services`}
            icon={<Layers className="h-4 w-4 text-brand-700" />}
            ringTone="porcelain"
            isActive={tableOpen && statusFilter === "all"}
            viewLabel="View All Services"
            onView={() => openTable("all")}
          />
        </div>

        {/* LAYER 2: On-Demand Minimal Paginated Table */}
        <div ref={tableSectionRef} className="mt-6 scroll-mt-24">
          <AnimatePresence mode="wait">
            {!tableOpen ? (
              <motion.div
                key="services-hub-hint"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: motionTokens.duration.fast }}
                className="surface-gloss-card flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4"
              >
                <div className="space-y-0.5">
                  <p className="font-display text-sm font-extrabold text-brand-950">
                    Select a catalog view above to manage services
                  </p>
                  <p className="text-xs font-medium text-ink-secondary">
                    Open the table when you want to edit starting prices, sub-services, or see which artisans belong to a trade.
                  </p>
                </div>
                <CtaButton
                  variant="secondary"
                  size="xs"
                  onClick={() => openTable("all")}
                  className="shrink-0"
                >
                  View All Services
                </CtaButton>
              </motion.div>
            ) : (
              <motion.div
                key="services-table-panel"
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
                      options={filterOptions}
                      value={statusFilter}
                      onChange={(next) => {
                        setStatusFilter(next);
                        clearSelection();
                      }}
                      ariaLabel="Filter services by visibility"
                      layoutId="services-status-filter-pill"
                    />
                  </div>

                  <AdminSearchInput
                    value={search}
                    onChange={setSearch}
                    placeholder="Search service title or sub-service..."
                  />
                </div>

                <CategoriesTable
                  filteredCategories={filteredCategories}
                  selectedIds={selectedIds}
                  onToggleSelectAll={toggleSelectAllVisible}
                  onToggleSelectOne={toggleSelectOne}
                  onClearSelection={clearSelection}
                  onBatchSetActive={async (nextActive) => {
                    const ids = [...selectedIds];
                    const result = await batchToggleCategoryActive(
                      ids,
                      nextActive
                    );
                    if (result.ok) {
                      toast.success("Services Updated", result.message);
                    } else {
                      toast.error("Update Failed", result.message);
                    }
                    clearSelection();
                  }}
                  onBatchDelete={async () => {
                    const ids = [...selectedIds];
                    const result = await batchDeleteCategories(ids);
                    if (result.ok) {
                      toast.success("Services Removed", result.message);
                    } else {
                      toast.error("Delete Failed", result.message);
                    }
                    clearSelection();
                  }}
                  onAddNewCategory={() => {
                    setEditingCategory(null);
                    setFormModalOpen(true);
                  }}
                  onViewCategory={(cat) => setViewingCategory(cat)}
                  onEditCategory={(cat) => {
                    setEditingCategory(cat);
                    setFormModalOpen(true);
                  }}
                  onToggleCategoryActive={async (cat) => {
                    const result = await toggleCategoryActive(cat);
                    if (result.ok) {
                      toast.success("Visibility Updated", result.message);
                    } else {
                      toast.error("Action Failed", result.message);
                    }
                  }}
                  onDeleteCategory={(cat) => setConfirmDelete(cat)}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </AdminWorkspaceSlab>

      {/* LAYER 3: Single-Action Form Modal & Connected Detail Modal */}
      <ServiceFormModal
        open={formModalOpen}
        onOpenChange={setFormModalOpen}
        editingCategory={editingCategory}
        saving={saving}
        onSubmit={async (values) => {
          const result = await saveCategory(values);
          if (result.ok) {
            toast.success(
              values.editingId ? "Service Updated" : "Service Created",
              result.message
            );
            return true;
          }
          toast.error("Save Failed", result.message);
          return false;
        }}
      />

      <ServiceDetailModal
        category={viewingCategory}
        onClose={() => setViewingCategory(null)}
        connectedArtisans={
          viewingCategory ? artisansByCategory[viewingCategory.id] || [] : []
        }
        connectedBookings={
          viewingCategory ? bookingsByCategory[viewingCategory.id] || [] : []
        }
        onEdit={(cat) => {
          setEditingCategory(cat);
          setFormModalOpen(true);
        }}
      />

      <AdminDialogModal
        open={Boolean(confirmDelete)}
        onOpenChange={(open) => {
          if (!open) setConfirmDelete(null);
        }}
        eyebrow="Delete Service Category"
        title={`Delete "${confirmDelete?.title}"?`}
        description="This removes the service category from your marketplace catalog. Existing bookings remain preserved."
        confirmLabel="Delete Service"
        variant="danger"
        onConfirm={async () => {
          if (!confirmDelete) return;
          const target = confirmDelete;
          const result = await deleteCategory(target.id);
          if (result.ok) {
            toast.success("Service Deleted", result.message);
            setConfirmDelete(null);
          } else {
            toast.error("Delete Failed", result.message);
          }
        }}
      />
    </div>
  );
}
