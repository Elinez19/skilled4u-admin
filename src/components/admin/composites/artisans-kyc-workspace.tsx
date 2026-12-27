/**
 * Artisans & User Management Composite Workspace
 * Separates concerns across:
 * - Domain Types: "@/components/admin/artisans/types"
 * - Constants: "@/components/admin/artisans/constants"
 * - Custom Hooks: "@/hooks/admin"
 * - Modular UI: "@/components/admin/artisans/*"
 */

export * from "@/components/admin/artisans/types";
export * from "@/components/admin/artisans/constants";
export * from "@/components/admin/artisans/artisans-kpi-summary";
export * from "@/components/admin/artisans/artisan-user-form";
export * from "@/components/admin/artisans/artisans-table";
export * from "@/components/admin/artisans/customers-table";
export * from "@/components/admin/artisans/admins-table";
export * from "@/components/admin/artisans/modals/customer-form-modal";
export * from "@/components/admin/artisans/modals/artisan-form-modal";
export * from "@/components/admin/artisans/modals/artisan-kyc-modal";
export * from "@/components/admin/artisans/modals/admin-form-modal";
export * from "@/components/admin/artisans/modals/user-detail-modal";
export * from "@/components/admin/artisans/artisans-kyc-workspace";
