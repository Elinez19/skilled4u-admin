"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  CalendarCheck,
  ShieldCheck,
  Users,
  Wrench,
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
import type { ArtisanRow, UserRow } from "@/db/schema";
import { useArtisansKyc } from "@/hooks/admin/use-artisans-kyc";
import {
  isArtisanInReviewQueue,
  resolveCanonicalKycStatus,
} from "@/lib/kyc-lifecycle";
import { motionTokens } from "@/lib/motion";
import { AdminsTable } from "./admins-table";
import { ArtisansTable } from "./artisans-table";
import { CustomersTable } from "./customers-table";
import { AdminTeamFormModal } from "./modals/admin-form-modal";
import { ArtisanFormModal } from "./modals/artisan-form-modal";
import { ArtisanKycModal } from "./modals/artisan-kyc-modal";
import { CustomerFormModal } from "./modals/customer-form-modal";
import { type DetailTarget, UserDetailModal } from "./modals/user-detail-modal";
import type {
  AdminRecord,
  AdminStatusFilter,
  ArtisanKycFilter,
  CategoryOption,
  ConnectedBookingSummary,
  CustomerRecord,
  CustomerStatusFilter,
  UserDirectoryView,
} from "./types";

export interface ArtisansKycWorkspaceProps {
  initialArtisans: ArtisanRow[];
  initialUsers?: UserRow[];
  initialCategories?: CategoryOption[];
  initialBookingCounts?: Record<string, number>;
  bookingsByCustomer?: Record<string, ConnectedBookingSummary[]>;
  bookingsByArtisan?: Record<string, ConnectedBookingSummary[]>;
  initialView?: UserDirectoryView;
  initialKycFilter?: ArtisanKycFilter;
}

export function ArtisansKycWorkspace({
  initialArtisans,
  initialUsers = [],
  initialCategories = [],
  initialBookingCounts = {},
  bookingsByCustomer = {},
  bookingsByArtisan = {},
  initialView = null,
  initialKycFilter = "all",
}: ArtisansKycWorkspaceProps) {
  const {
    artisans,
    customers,
    admins,
    busyId,
    saving,
    reviewArtisanKyc,
    toggleArtisanOnline,
    deleteArtisan,
    toggleCustomerStatus,
    deleteCustomer,
    toggleAdminStatus,
    softDeleteAdmin,
    deleteAdmin,
    revokeUserSessions,
    resetUserPassword,
    resendAdminInvite,
    saveCustomer,
    saveArtisan,
    saveAdmin,
    batchVerifyArtisans,
    batchDeleteArtisans,
    batchDeleteCustomers,
    batchDeleteAdmins,
    counts,
  } = useArtisansKyc(initialArtisans, initialUsers, initialBookingCounts);

  const toast = useAdminToast();
  const tableSectionRef = React.useRef<HTMLDivElement | null>(null);

  // Layer 2: Progressive Disclosure — Table stays hidden until a group is selected
  const [activeView, setActiveView] =
    React.useState<UserDirectoryView>(initialView);
  const [search, setSearch] = React.useState("");
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);

  // Per-directory status filters
  const [kycFilter, setKycFilter] =
    React.useState<ArtisanKycFilter>(initialKycFilter);
  const [customerFilter, setCustomerFilter] =
    React.useState<CustomerStatusFilter>("all");
  const [adminFilter, setAdminFilter] =
    React.useState<AdminStatusFilter>("all");

  // Layer 3: Single-Action Modals & Connected Detail View
  const [detailTarget, setDetailTarget] = React.useState<DetailTarget>(null);
  const [customerModalOpen, setCustomerModalOpen] = React.useState(false);
  const [editingCustomer, setEditingCustomer] =
    React.useState<CustomerRecord | null>(null);

  const [artisanModalOpen, setArtisanModalOpen] = React.useState(false);
  const [editingArtisan, setEditingArtisan] = React.useState<ArtisanRow | null>(
    null
  );
  const [kycReviewArtisan, setKycReviewArtisan] =
    React.useState<ArtisanRow | null>(null);

  // Auto-open KYC review modal when navigating from Admin notification/email deep link (?review=<artisanId>)
  const deepLinkHandledRef = React.useRef(false);
  React.useEffect(() => {
    if (deepLinkHandledRef.current || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const reviewId = params.get("review");
    if (!reviewId) return;
    const target = artisans.find((a) => a.id === reviewId);
    if (!target) return;
    deepLinkHandledRef.current = true;
    const timer = window.setTimeout(() => {
      setActiveView("artisans");
      setKycReviewArtisan(target);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [artisans]);

  const [adminModalOpen, setAdminModalOpen] = React.useState(false);
  const [editingAdmin, setEditingAdmin] = React.useState<AdminRecord | null>(
    null
  );

  // Destructive / High-Impact Confirmation Dialogs
  const [confirmDeleteCustomer, setConfirmDeleteCustomer] =
    React.useState<CustomerRecord | null>(null);
  const [confirmDeleteArtisan, setConfirmDeleteArtisan] =
    React.useState<ArtisanRow | null>(null);
  const [confirmSuspendAdmin, setConfirmSuspendAdmin] =
    React.useState<AdminRecord | null>(null);
  const [confirmReactivateAdmin, setConfirmReactivateAdmin] =
    React.useState<AdminRecord | null>(null);
  const [confirmDeleteAdmin, setConfirmDeleteAdmin] =
    React.useState<AdminRecord | null>(null);

  const openDirectory = React.useCallback(
    (view: Exclude<UserDirectoryView, null>, nextKyc?: ArtisanKycFilter) => {
      setActiveView(view);
      setSearch("");
      setSelectedIds([]);
      if (view === "artisans") {
        setKycFilter(nextKyc ?? "all");
      } else if (view === "customers") {
        setCustomerFilter("all");
      } else if (view === "admins") {
        setAdminFilter("all");
      }
      setTimeout(() => {
        tableSectionRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      }, 60);
    },
    []
  );

  // Filtered lists
  const q = search.trim().toLowerCase();

  const filteredCustomers = React.useMemo(() => {
    return customers.filter((c) => {
      const matchesStatus =
        customerFilter === "all" || c.status === customerFilter;
      const matchesSearch =
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.city.toLowerCase().includes(q);
      return matchesStatus && matchesSearch;
    });
  }, [customers, customerFilter, q]);

  const filteredArtisans = React.useMemo(() => {
    return artisans.filter((a) => {
      const canonical = resolveCanonicalKycStatus(a);
      const matchesKyc =
        kycFilter === "all" ||
        (kycFilter === "pending" && isArtisanInReviewQueue(a)) ||
        (kycFilter === "verified" && canonical === "verified") ||
        (kycFilter === "rejected" &&
          (canonical === "resubmission_required" ||
            canonical === "permanently_rejected"));
      const matchesSearch =
        !q ||
        a.name.toLowerCase().includes(q) ||
        a.trade.toLowerCase().includes(q) ||
        a.city.toLowerCase().includes(q);
      return matchesKyc && matchesSearch;
    });
  }, [artisans, kycFilter, q]);

  const filteredAdmins = React.useMemo(() => {
    return admins.filter((adm) => {
      const isSuspended = adm.status === "suspended" || adm.banned;
      const matchesStatus =
        adminFilter === "all" ||
        (adminFilter === "suspended" ? isSuspended : !isSuspended);
      const matchesSearch =
        !q ||
        adm.name.toLowerCase().includes(q) ||
        adm.email.toLowerCase().includes(q) ||
        adm.roleTitle.toLowerCase().includes(q);
      return matchesStatus && matchesSearch;
    });
  }, [admins, adminFilter, q]);

  // Filter tab options per directory
  const artisanFilterOptions: ReadonlyArray<AdminTabOption<ArtisanKycFilter>> =
    React.useMemo(
      () => [
        { id: "all", label: "All Artisans", count: counts.all },
        { id: "pending", label: "Pending KYC", count: counts.pending },
        { id: "verified", label: "Verified", count: counts.verified },
        { id: "rejected", label: "Rejected", count: counts.rejected },
      ],
      [counts]
    );

  const customerFilterOptions: ReadonlyArray<
    AdminTabOption<CustomerStatusFilter>
  > = React.useMemo(
    () => [
      { id: "all", label: "All Customers", count: customers.length },
      {
        id: "active",
        label: "Active",
        count: customers.filter((c) => c.status === "active").length,
      },
      {
        id: "suspended",
        label: "Suspended",
        count: customers.filter((c) => c.status === "suspended").length,
      },
    ],
    [customers]
  );

  const adminFilterOptions: ReadonlyArray<AdminTabOption<AdminStatusFilter>> =
    React.useMemo(
      () => [
        { id: "all", label: "All Team", count: admins.length },
        {
          id: "active",
          label: "Active",
          count: admins.filter((a) => a.status !== "suspended" && !a.banned)
            .length,
        },
        {
          id: "suspended",
          label: "Suspended",
          count: admins.filter((a) => a.status === "suspended" || a.banned)
            .length,
        },
      ],
      [admins]
    );

  // Selection helpers (scoped to visible paginated rows)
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

  // Connected bookings for currently inspected record
  const detailBookings = React.useMemo<ConnectedBookingSummary[]>(() => {
    if (!detailTarget) return [];
    if (detailTarget.kind === "customer") {
      const byId = bookingsByCustomer[detailTarget.record.id] || [];
      const byEmail =
        bookingsByCustomer[detailTarget.record.email.toLowerCase().trim()] || [];
      const merged = new Map<string, ConnectedBookingSummary>();
      for (const b of [...byId, ...byEmail]) {
        merged.set(b.id, b);
      }
      return Array.from(merged.values());
    }
    if (detailTarget.kind === "artisan") {
      return bookingsByArtisan[detailTarget.record.id] || [];
    }
    return [];
  }, [detailTarget, bookingsByCustomer, bookingsByArtisan]);

  // Live database-derived dropdown options (zero hardcoded lists)
  const dbCityOptions = React.useMemo(() => {
    const unique = new Set<string>();
    for (const u of initialUsers) {
      if (u.city?.trim()) unique.add(u.city.trim());
    }
    for (const c of customers) {
      if (c.city?.trim()) unique.add(c.city.trim());
    }
    for (const a of artisans) {
      if (a.city?.trim()) unique.add(a.city.trim());
    }
    return Array.from(unique).sort((a, b) => a.localeCompare(b));
  }, [initialUsers, customers, artisans]);

  const dbBankOptions = React.useMemo(() => {
    const unique = new Set<string>();
    for (const a of artisans) {
      if (a.bankName?.trim()) unique.add(a.bankName.trim());
    }
    return Array.from(unique).sort((a, b) => a.localeCompare(b));
  }, [artisans]);

  const dbTradeOptions = React.useMemo(() => {
    const unique = new Set<string>();
    for (const a of artisans) {
      if (a.trade?.trim()) unique.add(a.trade.trim());
    }
    return Array.from(unique).sort((a, b) => a.localeCompare(b));
  }, [artisans]);

  const dbRoleTitleOptions = React.useMemo(() => {
    const unique = new Set<string>();
    for (const adm of admins) {
      if (adm.roleTitle?.trim()) unique.add(adm.roleTitle.trim());
    }
    return Array.from(unique).sort((a, b) => a.localeCompare(b));
  }, [admins]);

  const activeCustomersCount = customers.filter(
    (c) => c.status === "active"
  ).length;
  const activeAdminsCount = admins.filter(
    (a) => a.status !== "suspended" && !a.banned
  ).length;

  return (
    <div className="space-y-3 sm:space-y-4">
      <AdminHeroBanner
        eyebrow="Users · Customers · Artisans · Admin Team"
        eyebrowIcon="shield"
        headline="People on Skilled4U."
        highlightWords={["People", "Skilled4U."]}
        subtitle="Select a user group below to inspect records, verify artisan KYC, or add a new account. Tables and forms only open when you choose an action."
        primaryCta={
          counts.pending > 0
            ? {
                label: `Review Pending KYC (${counts.pending})`,
                onClick: () => openDirectory("artisans", "pending"),
                variant: "primary",
                icon: <ShieldCheck className="h-4 w-4" />,
              }
            : {
                label: "View All Artisans",
                onClick: () => openDirectory("artisans", "all"),
                variant: "primary",
                icon: <Wrench className="h-4 w-4" />,
              }
        }
        secondaryCta={{
          label: "Go to Bookings",
          href: "/admin/bookings",
          variant: "secondary",
          icon: <CalendarCheck className="h-4 w-4" />,
          trailingArrow: true,
        }}
      />

      <AdminWorkspaceSlab tone="pearl" withPearlAsset>
        {/* LAYER 1: Progressive Action Hub (Always clear, plain-English entry points) */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <AdminHubCard
            title="Customers"
            description="People who request and book skilled artisans."
            count={customers.length}
            countLabel={`${activeCustomersCount} active`}
            icon={<Users className="h-4 w-4 text-ink-on-blue" />}
            ringTone="blue"
            isActive={activeView === "customers"}
            viewLabel="View Customers"
            onView={() => openDirectory("customers")}
            addLabel="Add"
            onAdd={() => {
              setEditingCustomer(null);
              setCustomerModalOpen(true);
            }}
          />

          <AdminHubCard
            title="Artisans"
            description="Verified tradespeople who accept and complete jobs."
            count={counts.all}
            countLabel={`${counts.verified} verified`}
            icon={<Wrench className="h-4 w-4 text-accent-sky" />}
            ringTone="ink"
            alertBadge={
              counts.pending > 0 ? `${counts.pending} Pending KYC` : "All KYC Verified"
            }
            alertTone={counts.pending > 0 ? "porcelain" : "sky"}
            isActive={activeView === "artisans"}
            viewLabel="View Artisans"
            onView={() => openDirectory("artisans", "all")}
            addLabel="Add"
            onAdd={() => {
              setEditingArtisan(null);
              setArtisanModalOpen(true);
            }}
            quickAlertAction={
              counts.pending > 0
                ? {
                    label: `Review ${counts.pending} Pending Artisan KYC`,
                    onClick: () => openDirectory("artisans", "pending"),
                  }
                : undefined
            }
          />

          <AdminHubCard
            title="Admin Team"
            description="Internal staff handling approvals, bookings, and support."
            count={admins.length}
            countLabel={`${activeAdminsCount} active`}
            icon={<ShieldCheck className="h-4 w-4 text-brand-700" />}
            ringTone="porcelain"
            isActive={activeView === "admins"}
            viewLabel="View Team"
            onView={() => openDirectory("admins")}
            addLabel="Add"
            onAdd={() => {
              setEditingAdmin(null);
              setAdminModalOpen(true);
            }}
          />
        </div>

        {/* LAYER 2: On-Demand Minimal Table (Revealed only when a group is selected) */}
        <div ref={tableSectionRef} className="mt-6 scroll-mt-24">
          <AnimatePresence mode="wait">
            {activeView === null ? (
              <motion.div
                key="hub-idle-hint"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: motionTokens.duration.fast }}
                className="surface-gloss-card flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4"
              >
                <div className="space-y-0.5">
                  <p className="font-display text-sm font-extrabold text-brand-950">
                    Choose a user group above to inspect records
                  </p>
                  <p className="text-xs font-medium text-ink-secondary">
                    Tables stay out of your way until you need to browse, filter, or manage Customers, Artisans, or your Admin Team.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <CtaButton
                    variant="secondary"
                    size="xs"
                    onClick={() => openDirectory("customers")}
                  >
                    Customers
                  </CtaButton>
                  <CtaButton
                    variant="secondary"
                    size="xs"
                    onClick={() => openDirectory("artisans", "all")}
                  >
                    Artisans
                  </CtaButton>
                  <CtaButton
                    variant="secondary"
                    size="xs"
                    onClick={() => openDirectory("admins")}
                  >
                    Admin Team
                  </CtaButton>
                </div>
              </motion.div>
            ) : (
              <motion.div
                key={`directory-${activeView}`}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: motionTokens.duration.base }}
                className="space-y-4"
              >
                {/* Directory Context Bar: Back to Hub + Status Filter + Search */}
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

                    {activeView === "artisans" && (
                      <AdminSegmentedTabs
                        options={artisanFilterOptions}
                        value={kycFilter}
                        onChange={(val) => {
                          setKycFilter(val);
                          clearSelection();
                        }}
                        ariaLabel="Filter artisans by KYC status"
                        layoutId="artisans-kyc-filter-pill"
                      />
                    )}

                    {activeView === "customers" && (
                      <AdminSegmentedTabs
                        options={customerFilterOptions}
                        value={customerFilter}
                        onChange={(val) => {
                          setCustomerFilter(val);
                          clearSelection();
                        }}
                        ariaLabel="Filter customers by status"
                        layoutId="customers-status-filter-pill"
                      />
                    )}

                    {activeView === "admins" && (
                      <AdminSegmentedTabs
                        options={adminFilterOptions}
                        value={adminFilter}
                        onChange={(val) => {
                          setAdminFilter(val);
                          clearSelection();
                        }}
                        ariaLabel="Filter administrators by status"
                        layoutId="admins-status-filter-pill"
                      />
                    )}
                  </div>

                  <AdminSearchInput
                    value={search}
                    onChange={setSearch}
                    placeholder={
                      activeView === "customers"
                        ? "Search customer name, email, or city..."
                        : activeView === "artisans"
                          ? "Search artisan name, trade, or city..."
                          : "Search admin name, email, or role..."
                    }
                  />
                </div>

                {activeView === "customers" && (
                  <CustomersTable
                    filteredCustomers={filteredCustomers}
                    selectedIds={selectedIds}
                    onToggleSelectAll={toggleSelectAllVisible}
                    onToggleSelectOne={toggleSelectOne}
                    onClearSelection={clearSelection}
                    onBatchDelete={async () => {
                      const ids = [...selectedIds];
                      await batchDeleteCustomers(ids);
                      toast.success(
                        "Customers Removed",
                        `Removed ${ids.length} customer record(s).`
                      );
                      clearSelection();
                    }}
                    onAddNewCustomer={() => {
                      setEditingCustomer(null);
                      setCustomerModalOpen(true);
                    }}
                    onViewCustomer={(cust) =>
                      setDetailTarget({ kind: "customer", record: cust })
                    }
                    onEditCustomer={(cust) => {
                      setEditingCustomer(cust);
                      setCustomerModalOpen(true);
                    }}
                    onToggleStatus={async (id) => {
                      await toggleCustomerStatus(id);
                      toast.success("Status Updated", "Customer account status updated.");
                    }}
                    onDeleteCustomer={(cust) => setConfirmDeleteCustomer(cust)}
                  />
                )}

                {activeView === "artisans" && (
                  <ArtisansTable
                    filteredArtisans={filteredArtisans}
                    selectedIds={selectedIds}
                    busyId={busyId}
                    onToggleSelectAll={toggleSelectAllVisible}
                    onToggleSelectOne={toggleSelectOne}
                    onClearSelection={clearSelection}
                    onBatchVerify={() => {
                      const ids = [...selectedIds];
                      batchVerifyArtisans(ids);
                      fetch("/api/v1/artisans", {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          ids,
                          kycStatus: "verified",
                        }),
                      })
                        .then(() =>
                          toast.success(
                            "Artisans Verified",
                            `Approved KYC for ${ids.length} artisan(s).`
                          )
                        )
                        .catch(() => null);
                      clearSelection();
                    }}
                    onBatchDelete={() => {
                      const ids = [...selectedIds];
                      batchDeleteArtisans(ids);
                      fetch(
                        `/api/v1/artisans?ids=${encodeURIComponent(ids.join(","))}`,
                        { method: "DELETE" }
                      )
                        .then(() =>
                          toast.success(
                            "Artisans Removed",
                            `Removed ${ids.length} artisan record(s).`
                          )
                        )
                        .catch(() => null);
                      clearSelection();
                    }}
                    onResetFilters={() => {
                      setKycFilter("all");
                      setSearch("");
                    }}
                    onAddNewArtisan={() => {
                      setEditingArtisan(null);
                      setArtisanModalOpen(true);
                    }}
                    onViewArtisan={(art) =>
                      setDetailTarget({ kind: "artisan", record: art })
                    }
                    onEditArtisan={(art) => {
                      setEditingArtisan(art);
                      setArtisanModalOpen(true);
                    }}
                    onReviewKyc={(art) => setKycReviewArtisan(art)}
                    onToggleOnline={async (art) => {
                      await toggleArtisanOnline(art);
                      toast.info(
                        "Availability Updated",
                        `${art.name} is now ${art.isOnline ? "Offline" : "Online"}.`
                      );
                    }}
                    onDeleteArtisan={(art) => setConfirmDeleteArtisan(art)}
                  />
                )}

                {activeView === "admins" && (
                  <AdminsTable
                    filteredAdmins={filteredAdmins}
                    selectedIds={selectedIds}
                    onToggleSelectAll={toggleSelectAllVisible}
                    onToggleSelectOne={toggleSelectOne}
                    onClearSelection={clearSelection}
                    onBatchDelete={async () => {
                      const ids = [...selectedIds];
                      await batchDeleteAdmins(ids);
                      toast.success(
                        "Administrators Removed",
                        `Removed ${ids.length} administrator account(s).`
                      );
                      clearSelection();
                    }}
                    onAddNewAdmin={() => {
                      setEditingAdmin(null);
                      setAdminModalOpen(true);
                    }}
                    onViewAdmin={(adm) =>
                      setDetailTarget({ kind: "admin", record: adm })
                    }
                    onEditAdmin={(adm) => {
                      setEditingAdmin(adm);
                      setAdminModalOpen(true);
                    }}
                    onSoftDeleteAdmin={(adm) => setConfirmSuspendAdmin(adm)}
                    onReactivateAdmin={(adm) => setConfirmReactivateAdmin(adm)}
                    onHardDeleteAdmin={(adm) => setConfirmDeleteAdmin(adm)}
                  />
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </AdminWorkspaceSlab>

      {/* LAYER 3: Single-Action Modals & Connected Detail Modal */}
      <CustomerFormModal
        open={customerModalOpen}
        onOpenChange={setCustomerModalOpen}
        editingCustomer={editingCustomer}
        cityOptions={dbCityOptions}
        saving={saving}
        onSubmit={async (values) => {
          const result = await saveCustomer(values);
          if (result.ok) {
            toast.success(
              values.editingId ? "Customer Updated" : "Customer Added",
              result.message
            );
            return true;
          }
          toast.error("Action Failed", result.message);
          return false;
        }}
      />

      <ArtisanFormModal
        open={artisanModalOpen}
        onOpenChange={setArtisanModalOpen}
        editingArtisan={editingArtisan}
        categories={initialCategories}
        cityOptions={dbCityOptions}
        tradeOptions={dbTradeOptions}
        saving={saving}
        onSubmit={async (values) => {
          const result = await saveArtisan(values);
          if (result.ok) {
            toast.success(
              values.editingId ? "Artisan Updated" : "Artisan Added",
              result.message
            );
            return true;
          }
          toast.error("Action Failed", result.message);
          return false;
        }}
      />

      <ArtisanKycModal
        open={Boolean(kycReviewArtisan)}
        onOpenChange={(open) => {
          if (!open) setKycReviewArtisan(null);
        }}
        artisan={kycReviewArtisan}
        bankOptions={dbBankOptions}
        saving={saving}
        onSubmit={async (artisanId, values) => {
          const result = await reviewArtisanKyc(artisanId, values);
          if (result.ok) {
            toast.success("KYC Updated", result.message);
            return true;
          }
          toast.error("KYC Update Failed", result.message);
          return false;
        }}
      />

      <AdminTeamFormModal
        open={adminModalOpen}
        onOpenChange={setAdminModalOpen}
        editingAdmin={editingAdmin}
        roleTitleOptions={dbRoleTitleOptions}
        saving={saving}
        onSubmit={async (values) => {
          const result = await saveAdmin(values);
          if (result.ok) {
            toast.success(
              values.editingId ? "Administrator Updated" : "Administrator Added",
              result.message
            );
            return true;
          }
          toast.error("Action Failed", result.message);
          return false;
        }}
      />

      <UserDetailModal
        target={detailTarget}
        onClose={() => setDetailTarget(null)}
        connectedBookings={detailBookings}
        busyId={busyId}
        onEditCustomer={(cust) => {
          setEditingCustomer(cust);
          setCustomerModalOpen(true);
        }}
        onEditArtisan={(art) => {
          setEditingArtisan(art);
          setArtisanModalOpen(true);
        }}
        onReviewKyc={(art) => setKycReviewArtisan(art)}
        onEditAdmin={(adm) => {
          setEditingAdmin(adm);
          setAdminModalOpen(true);
        }}
        onRevokeSessions={async (id) => {
          const ok = await revokeUserSessions(id);
          if (ok) {
            toast.success("Sessions Revoked", "Administrator signed out everywhere.");
          } else {
            toast.error("Failed", "Could not revoke active sessions.");
          }
        }}
        onResetPassword={async (id) => {
          const ok = await resetUserPassword(id);
          if (ok) {
            toast.success("Reset Link Sent", "Password reset email delivered.");
          } else {
            toast.error("Failed", "Could not send password reset email.");
          }
        }}
        onResendInvite={async (id) => {
          const ok = await resendAdminInvite(id);
          if (ok) {
            toast.success("Credentials Sent", "New temporary password emailed.");
          } else {
            toast.error("Failed", "Could not resend temporary credentials.");
          }
        }}
      />

      {/* Focused Destructive Confirmation Dialogs */}
      <AdminDialogModal
        open={Boolean(confirmDeleteCustomer)}
        onOpenChange={(open) => {
          if (!open) setConfirmDeleteCustomer(null);
        }}
        eyebrow="Delete Customer"
        title={`Delete ${confirmDeleteCustomer?.name}?`}
        description={`This will remove ${confirmDeleteCustomer?.email} from the platform.`}
        confirmLabel="Delete Customer"
        variant="danger"
        confirmLoading={busyId === confirmDeleteCustomer?.id}
        onConfirm={async () => {
          if (!confirmDeleteCustomer) return;
          const target = confirmDeleteCustomer;
          await deleteCustomer(target.id);
          toast.success("Customer Deleted", `${target.name} has been removed.`);
          setConfirmDeleteCustomer(null);
        }}
      />

      <AdminDialogModal
        open={Boolean(confirmDeleteArtisan)}
        onOpenChange={(open) => {
          if (!open) setConfirmDeleteArtisan(null);
        }}
        eyebrow="Delete Artisan"
        title={`Delete ${confirmDeleteArtisan?.name}?`}
        description={`This will permanently remove ${confirmDeleteArtisan?.name} (${confirmDeleteArtisan?.trade}) from the artisan directory.`}
        confirmLabel="Delete Artisan"
        variant="danger"
        confirmLoading={busyId === confirmDeleteArtisan?.id}
        onConfirm={async () => {
          if (!confirmDeleteArtisan) return;
          const target = confirmDeleteArtisan;
          await deleteArtisan(target.id);
          toast.success("Artisan Deleted", `${target.name} has been removed.`);
          setConfirmDeleteArtisan(null);
        }}
      />

      <AdminDialogModal
        open={Boolean(confirmSuspendAdmin)}
        onOpenChange={(open) => {
          if (!open) setConfirmSuspendAdmin(null);
        }}
        eyebrow="Suspend Administrator"
        title={`Suspend ${confirmSuspendAdmin?.name}?`}
        description="Active sessions will be revoked immediately and login will be blocked. You can reactivate this account anytime."
        confirmLabel="Suspend Access"
        variant="warning"
        confirmLoading={busyId === confirmSuspendAdmin?.id}
        onConfirm={async () => {
          if (!confirmSuspendAdmin) return;
          const target = confirmSuspendAdmin;
          const ok = await softDeleteAdmin(target.id);
          if (ok) {
            toast.success("Access Suspended", `${target.name} has been suspended.`);
            setConfirmSuspendAdmin(null);
          } else {
            toast.error("Action Failed", "Could not suspend administrator.");
          }
        }}
      />

      <AdminDialogModal
        open={Boolean(confirmReactivateAdmin)}
        onOpenChange={(open) => {
          if (!open) setConfirmReactivateAdmin(null);
        }}
        eyebrow="Restore Access"
        title={`Reactivate ${confirmReactivateAdmin?.name}?`}
        description={`Restore portal login access for ${confirmReactivateAdmin?.email}.`}
        confirmLabel="Reactivate Admin"
        variant="success"
        confirmLoading={busyId === confirmReactivateAdmin?.id}
        onConfirm={async () => {
          if (!confirmReactivateAdmin) return;
          const target = confirmReactivateAdmin;
          await toggleAdminStatus(target.id);
          toast.success("Admin Reactivated", `${target.name} can sign in again.`);
          setConfirmReactivateAdmin(null);
        }}
      />

      <AdminDialogModal
        open={Boolean(confirmDeleteAdmin)}
        onOpenChange={(open) => {
          if (!open) setConfirmDeleteAdmin(null);
        }}
        eyebrow="Permanent Deletion"
        title={`Permanently delete ${confirmDeleteAdmin?.name}?`}
        description="This permanently erases the administrator profile and credentials and cannot be undone."
        confirmLabel="Delete Permanently"
        variant="danger"
        confirmLoading={busyId === confirmDeleteAdmin?.id}
        onConfirm={async () => {
          if (!confirmDeleteAdmin) return;
          const target = confirmDeleteAdmin;
          await deleteAdmin(target.id);
          toast.success("Administrator Deleted", `${target.name} was permanently removed.`);
          setConfirmDeleteAdmin(null);
        }}
      />
    </div>
  );
}
