"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  Pencil,
  Plus,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Users,
} from "lucide-react";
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
import { INITIAL_POLICIES } from "./constants";
import { PlatformPoliciesTable } from "./platform-policies-table";
import { CoreRulesModal, PolicyFormModal } from "./settings-modals";
import type {
  GlobalMarketplaceParameters,
  PolicyCategory,
  PolicySettingItem,
} from "./types";

const DEFAULT_CORE_RULES: GlobalMarketplaceParameters = {
  artisanSharePercent: "90",
  platformFeePercent: "10",
  dispatchRadiusKm: "15",
  disputeWindowHours: "48",
  supportEmail: "support@skilled4u.ng",
  supportPhone: "+234 800 754 5533",
};

export interface SettingsWorkspaceProps {
  initialPolicies?: PolicySettingItem[];
  initialCoreRules?: GlobalMarketplaceParameters;
}

export function SettingsWorkspace({
  initialPolicies = INITIAL_POLICIES,
  initialCoreRules = DEFAULT_CORE_RULES,
}: SettingsWorkspaceProps) {
  const router = useRouter();
  const toast = useAdminToast();
  const tableSectionRef = React.useRef<HTMLDivElement | null>(null);

  const [policies, setPolicies] =
    React.useState<PolicySettingItem[]>(initialPolicies);
  const [coreRules, setCoreRules] =
    React.useState<GlobalMarketplaceParameters>(initialCoreRules);
  const [saving, setSaving] = React.useState(false);

  // Layer 2: Progressive Disclosure
  const [tableOpen, setTableOpen] = React.useState(false);
  const [filter, setFilter] = React.useState<PolicyCategory>("all");
  const [search, setSearch] = React.useState("");
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);

  // Layer 3: Single-Action Modals & Detail View
  const [coreModalOpen, setCoreModalOpen] = React.useState(false);
  const [policyModalOpen, setPolicyModalOpen] = React.useState(false);
  const [editingPolicy, setEditingPolicy] =
    React.useState<PolicySettingItem | null>(null);
  const [viewingPolicy, setViewingPolicy] =
    React.useState<PolicySettingItem | null>(null);
  const [confirmDelete, setConfirmDelete] =
    React.useState<PolicySettingItem | null>(null);

  const openPoliciesTable = React.useCallback((category: PolicyCategory) => {
    setTableOpen(true);
    setFilter(category);
    setSearch("");
    setSelectedIds([]);
    setTimeout(() => {
      tableSectionRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }, 60);
  }, []);

  const activePoliciesCount = policies.filter(
    (p) => p.status === "active"
  ).length;

  const filteredPolicies = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return policies.filter((p) => {
      const matchesCat = filter === "all" || p.category === filter;
      const matchesSearch =
        !q ||
        p.title.toLowerCase().includes(q) ||
        p.keyCode.toLowerCase().includes(q) ||
        p.value.toLowerCase().includes(q);
      return matchesCat && matchesSearch;
    });
  }, [policies, filter, search]);

  const tabOptions: ReadonlyArray<AdminTabOption<PolicyCategory>> =
    React.useMemo(
      () => [
        { id: "all", label: "All Rules", count: policies.length },
        {
          id: "financials",
          label: "Fees",
          count: policies.filter((p) => p.category === "financials").length,
        },
        {
          id: "dispatch",
          label: "Dispatch",
          count: policies.filter((p) => p.category === "dispatch").length,
        },
        {
          id: "governance",
          label: "KYC & Safety",
          count: policies.filter((p) => p.category === "governance").length,
        },
      ],
      [policies]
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

  const handleSaveCoreRules = async (
    next: GlobalMarketplaceParameters
  ): Promise<boolean> => {
    setSaving(true);
    try {
      const res = await fetch("/api/v1/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "core_rules",
          ...next,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Save Failed", json?.error || "Could not update core rules.");
        return false;
      }
      if (Array.isArray(json.data)) setPolicies(json.data);
      if (json.coreRules) setCoreRules(json.coreRules);
      router.refresh();
      toast.success("Core Rules Saved", "Marketplace defaults persisted to database.");
      return true;
    } catch {
      toast.error("Network Error", "Could not reach /api/v1/settings.");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleSavePolicy = async (
    data: {
      title: string;
      keyCode: string;
      value: string;
      description: string;
      category: PolicySettingItem["category"];
      status: PolicySettingItem["status"];
    },
    editingId: string | null
  ): Promise<boolean> => {
    setSaving(true);
    try {
      const res = await fetch("/api/v1/settings", {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          editingId ? { mode: "policy", id: editingId, ...data } : data
        ),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Save Failed", json?.error || "Could not save policy rule.");
        return false;
      }
      if (editingId) {
        setPolicies((prev) =>
          prev.map((p) => (p.id === editingId ? json.data : p))
        );
        if (json.coreRules) setCoreRules(json.coreRules);
        toast.success("Policy Updated", `Saved "${json.data.title}".`);
      } else {
        setPolicies((prev) => [json.data, ...prev]);
        toast.success("Policy Added", `Created "${json.data.title}".`);
      }
      router.refresh();
      return true;
    } catch {
      toast.error("Network Error", "Could not save policy rule.");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePolicyStatus = async (id: string) => {
    const target = policies.find((p) => p.id === id);
    if (!target) return;
    const nextStatus = target.status === "active" ? "pending" : "active";
    try {
      const res = await fetch("/api/v1/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "policy", id, status: nextStatus }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Update Failed", json?.error || "Could not update policy status.");
        return;
      }
      setPolicies((prev) => prev.map((p) => (p.id === id ? json.data : p)));
      router.refresh();
      toast.success("Status Updated", "Policy enforcement status persisted.");
    } catch {
      toast.error("Network Error", "Could not update policy status.");
    }
  };

  const handleResetPolicy = async (id: string) => {
    try {
      const res = await fetch("/api/v1/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "policy", id, resetToDefault: true }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Reset Failed", json?.error || "Could not reset policy.");
        return;
      }
      setPolicies((prev) => prev.map((p) => (p.id === id ? json.data : p)));
      if (json.coreRules) setCoreRules(json.coreRules);
      router.refresh();
      toast.info("Policy Reset", "Restored default policy value.");
    } catch {
      toast.error("Network Error", "Could not reset policy.");
    }
  };

  const handleDeletePolicies = async (ids: string[]): Promise<boolean> => {
    if (ids.length === 0) return false;
    try {
      const query =
        ids.length === 1
          ? `id=${encodeURIComponent(ids[0])}`
          : `ids=${encodeURIComponent(ids.join(","))}`;
      const res = await fetch(`/api/v1/settings?${query}`, {
        method: "DELETE",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("Delete Blocked", json?.error || "Could not delete policy.");
        return false;
      }
      const deletedSet = new Set<string>(json.deletedIds || ids);
      setPolicies((prev) => prev.filter((p) => !deletedSet.has(p.id)));
      router.refresh();
      toast.info("Policies Removed", `Removed ${deletedSet.size} rule(s).`);
      return true;
    } catch {
      toast.error("Network Error", "Could not delete policy.");
      return false;
    }
  };

  return (
    <div className="space-y-3 sm:space-y-4">
      <AdminHeroBanner
        eyebrow="Platform Rules & Configuration"
        eyebrowIcon="shield"
        headline="Settings & Policies."
        highlightWords={["Settings", "Policies."]}
        subtitle="Configure core marketplace commission splits and dispatch limits separately from individual governance policy rules."
        primaryCta={{
          label: "Edit Core Rules",
          onClick: () => setCoreModalOpen(true),
          variant: "primary",
          icon: <SlidersHorizontal className="h-4 w-4" />,
        }}
        secondaryCta={{
          label: "Manage Users",
          href: "/admin/user-management",
          variant: "secondary",
          icon: <Users className="h-4 w-4" />,
          trailingArrow: true,
        }}
      />

      <AdminWorkspaceSlab tone="pearl" withPearlAsset>
        {/* LAYER 1: Two Clear Single-Purpose Hub Cards */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <AdminHubCard
            title="Core Marketplace Rules"
            description={`Split: ${coreRules.artisanSharePercent}/${coreRules.platformFeePercent}% · Radius: ${coreRules.dispatchRadiusKm} km · Dispute Window: ${coreRules.disputeWindowHours}h`}
            count={Number(coreRules.artisanSharePercent) || 90}
            countLabel={`% Artisan / ${coreRules.platformFeePercent}% Fee`}
            icon={<SlidersHorizontal className="h-4 w-4 text-ink-on-blue" />}
            ringTone="blue"
            alertBadge={coreRules.supportEmail}
            alertTone="sky"
            viewLabel="Edit Core Rules"
            onView={() => setCoreModalOpen(true)}
          />

          <AdminHubCard
            title="Governance Policies"
            description="Individual platform rules across fees, dispatch SLAs, and KYC verification."
            count={policies.length}
            countLabel={`${activePoliciesCount} active`}
            icon={<ShieldCheck className="h-4 w-4 text-accent-sky" />}
            ringTone="ink"
            isActive={tableOpen}
            viewLabel="View Policy Rules"
            onView={() => openPoliciesTable("all")}
            addLabel="Add"
            onAdd={() => {
              setEditingPolicy(null);
              setPolicyModalOpen(true);
            }}
          />
        </div>

        {/* LAYER 2: On-Demand Minimal Paginated Policy Table */}
        <div ref={tableSectionRef} className="mt-6 scroll-mt-24">
          <AnimatePresence mode="wait">
            {!tableOpen ? (
              <motion.div
                key="settings-hub-hint"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: motionTokens.duration.fast }}
                className="surface-gloss-card flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4"
              >
                <div className="space-y-0.5">
                  <p className="font-display text-sm font-extrabold text-brand-950">
                    Edit core defaults or open the policy rules table above
                  </p>
                  <p className="text-xs font-medium text-ink-secondary">
                    Core Marketplace Rules and individual Policy Rules are persisted directly to NeonDB.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <CtaButton
                    variant="secondary"
                    size="xs"
                    onClick={() => openPoliciesTable("all")}
                  >
                    View Policy Rules
                  </CtaButton>
                  <CtaButton
                    variant="primary"
                    size="xs"
                    onClick={() => {
                      setEditingPolicy(null);
                      setPolicyModalOpen(true);
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Policy</span>
                  </CtaButton>
                </div>
              </motion.div>
            ) : (
              <motion.div
                key="settings-table-panel"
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
                      options={tabOptions}
                      value={filter}
                      onChange={(next) => {
                        setFilter(next);
                        clearSelection();
                      }}
                      ariaLabel="Filter policies by category"
                      layoutId="settings-policy-filter-pill"
                    />
                  </div>

                  <AdminSearchInput
                    value={search}
                    onChange={setSearch}
                    placeholder="Search policy title, key, or value..."
                  />
                </div>

                <PlatformPoliciesTable
                  policies={filteredPolicies}
                  selectedIds={selectedIds}
                  onToggleSelectAll={toggleSelectAllVisible}
                  onToggleSelectOne={toggleSelectOne}
                  onClearSelection={clearSelection}
                  onDeleteSelected={async () => {
                    const ok = await handleDeletePolicies([...selectedIds]);
                    if (ok) clearSelection();
                  }}
                  onOpenCreate={() => {
                    setEditingPolicy(null);
                    setPolicyModalOpen(true);
                  }}
                  onView={(pol) => setViewingPolicy(pol)}
                  onEdit={(pol) => {
                    setEditingPolicy(pol);
                    setPolicyModalOpen(true);
                  }}
                  onToggleStatus={handleTogglePolicyStatus}
                  onResetToDefault={handleResetPolicy}
                  onDelete={(pol) => setConfirmDelete(pol)}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </AdminWorkspaceSlab>

      {/* LAYER 3: Single-Action Modals */}
      <CoreRulesModal
        open={coreModalOpen}
        onOpenChange={setCoreModalOpen}
        values={coreRules}
        saving={saving}
        onSave={handleSaveCoreRules}
      />

      <PolicyFormModal
        open={policyModalOpen}
        onOpenChange={setPolicyModalOpen}
        editing={editingPolicy}
        saving={saving}
        onSave={handleSavePolicy}
      />

      {viewingPolicy && (
        <AdminDetailModal
          open
          onOpenChange={(open) => {
            if (!open) setViewingPolicy(null);
          }}
          eyebrow={viewingPolicy.category}
          title={viewingPolicy.title}
          subtitle={viewingPolicy.keyCode}
          status={viewingPolicy.status}
          footer={
            <>
              <CtaButton
                variant="secondary"
                size="xs"
                onClick={async () => {
                  const target = viewingPolicy;
                  await handleResetPolicy(target.id);
                  setViewingPolicy(null);
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset Default</span>
              </CtaButton>
              <CtaButton
                variant="primary"
                size="xs"
                onClick={() => {
                  const target = viewingPolicy;
                  setViewingPolicy(null);
                  setEditingPolicy(target);
                  setPolicyModalOpen(true);
                }}
              >
                <Pencil className="h-3.5 w-3.5" />
                <span>Edit Policy</span>
              </CtaButton>
            </>
          }
        >
          <AdminDetailGrid
            items={[
              { label: "Config Key", value: viewingPolicy.keyCode },
              { label: "Current Value", value: viewingPolicy.value },
              { label: "Default Value", value: viewingPolicy.defaultValue },
              { label: "Last Updated", value: viewingPolicy.updatedAt },
            ]}
          />
          {viewingPolicy.description && (
            <div className="rounded-2xl border border-brand-100 bg-white/90 p-3.5">
              <span className="block font-display text-[10px] font-extrabold uppercase tracking-wider text-ink-muted">
                Description
              </span>
              <p className="mt-1 text-xs font-medium text-ink-primary leading-relaxed">
                {viewingPolicy.description}
              </p>
            </div>
          )}
        </AdminDetailModal>
      )}

      <AdminDialogModal
        open={Boolean(confirmDelete)}
        onOpenChange={(open) => {
          if (!open) setConfirmDelete(null);
        }}
        eyebrow="Delete Policy"
        title={`Delete "${confirmDelete?.title}"?`}
        description="This permanently removes the custom policy rule from NeonDB."
        confirmLabel="Delete Policy"
        variant="danger"
        onConfirm={async () => {
          if (!confirmDelete) return;
          const ok = await handleDeletePolicies([confirmDelete.id]);
          if (ok) setConfirmDelete(null);
        }}
      />
    </div>
  );
}
