"use client";

import * as React from "react";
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

export interface SettingsWorkspaceProps {
  initialPolicies?: PolicySettingItem[];
}

export function SettingsWorkspace({
  initialPolicies = INITIAL_POLICIES,
}: SettingsWorkspaceProps) {
  const toast = useAdminToast();
  const tableSectionRef = React.useRef<HTMLDivElement | null>(null);

  const [policies, setPolicies] =
    React.useState<PolicySettingItem[]>(initialPolicies);
  const [coreRules, setCoreRules] =
    React.useState<GlobalMarketplaceParameters>({
      artisanSharePercent: "90",
      platformFeePercent: "10",
      dispatchRadiusKm: "15",
      disputeWindowHours: "48",
      supportEmail: "support@skilled4u.ng",
      supportPhone: "+234 800 754 5533",
    });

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
                    Core Marketplace Rules and individual Policy Rules are cleanly separated so every action does one clear thing.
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
                      size="xs"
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
                  onDeleteSelected={() => {
                    const count = selectedIds.length;
                    setPolicies((prev) =>
                      prev.filter((p) => !selectedIds.includes(p.id))
                    );
                    toast.info("Policies Removed", `Removed ${count} rule(s).`);
                    clearSelection();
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
                  onToggleStatus={(id) => {
                    setPolicies((prev) =>
                      prev.map((p) =>
                        p.id === id
                          ? {
                              ...p,
                              status: p.status === "active" ? "pending" : "active",
                              updatedAt: "Updated just now",
                            }
                          : p
                      )
                    );
                    toast.success("Status Updated", "Policy enforcement toggled.");
                  }}
                  onResetToDefault={(id) => {
                    setPolicies((prev) =>
                      prev.map((p) =>
                        p.id === id
                          ? {
                              ...p,
                              value: p.defaultValue,
                              updatedAt: "Reset to default",
                            }
                          : p
                      )
                    );
                    toast.info("Policy Reset", "Restored default policy value.");
                  }}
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
        onSave={(next) => {
          setCoreRules(next);
          setPolicies((prev) =>
            prev.map((p) => {
              if (p.keyCode === "ESCROW_COMMISSION_SPLIT") {
                return {
                  ...p,
                  value: `${next.artisanSharePercent}% / ${next.platformFeePercent}%`,
                  updatedAt: "Updated just now",
                };
              }
              if (p.keyCode === "MAX_DISPATCH_RADIUS_KM") {
                return {
                  ...p,
                  value: `${next.dispatchRadiusKm} km`,
                  updatedAt: "Updated just now",
                };
              }
              if (p.keyCode === "DISPUTE_HOLD_WINDOW") {
                return {
                  ...p,
                  value: `${next.disputeWindowHours} Hours`,
                  updatedAt: "Updated just now",
                };
              }
              return p;
            })
          );
          toast.success("Core Rules Saved", "Marketplace defaults updated.");
        }}
      />

      <PolicyFormModal
        open={policyModalOpen}
        onOpenChange={setPolicyModalOpen}
        editing={editingPolicy}
        onSave={(data, editingId) => {
          if (editingId) {
            setPolicies((prev) =>
              prev.map((p) =>
                p.id === editingId
                  ? { ...p, ...data, updatedAt: "Updated just now" }
                  : p
              )
            );
            toast.success("Policy Updated", `Saved "${data.title}".`);
          } else {
            const created: PolicySettingItem = {
              id: `pol_${Date.now()}`,
              ...data,
              defaultValue: data.value,
              updatedAt: "Created just now",
            };
            setPolicies((prev) => [created, ...prev]);
            toast.success("Policy Added", `Created "${data.title}".`);
          }
        }}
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
                onClick={() => {
                  const target = viewingPolicy;
                  setPolicies((prev) =>
                    prev.map((p) =>
                      p.id === target.id
                        ? {
                            ...p,
                            value: p.defaultValue,
                            updatedAt: "Reset to default",
                          }
                        : p
                    )
                  );
                  toast.info("Policy Reset", "Restored default value.");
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
        description="This removes the policy rule from your settings list."
        confirmLabel="Delete Policy"
        variant="danger"
        onConfirm={() => {
          if (!confirmDelete) return;
          setPolicies((prev) =>
            prev.filter((p) => p.id !== confirmDelete.id)
          );
          toast.info("Policy Removed", `"${confirmDelete.title}" deleted.`);
          setConfirmDelete(null);
        }}
      />
    </div>
  );
}
