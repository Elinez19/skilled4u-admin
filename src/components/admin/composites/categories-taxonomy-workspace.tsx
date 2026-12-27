/**
 * Categories & Taxonomy Composite Workspace
 * Separates concerns across:
 * - Domain Types: "@/components/admin/categories/types"
 * - Constants: "@/components/admin/categories/constants"
 * - Custom Hooks: "@/hooks/admin"
 * - Modular UI: "@/components/admin/categories/*"
 */

export * from "@/components/admin/categories/types";
export * from "@/components/admin/categories/constants";
export * from "@/components/admin/categories/category-cards-grid";
export * from "@/components/admin/categories/category-taxonomy-form";
export * from "@/components/admin/categories/categories-table";
export * from "@/components/admin/categories/modals/service-form-modal";
export * from "@/components/admin/categories/modals/service-detail-modal";
export * from "@/components/admin/categories/categories-taxonomy-workspace";
