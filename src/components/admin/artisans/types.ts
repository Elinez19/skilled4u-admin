export type UserViewFilter =
  | "artisans_all"
  | "artisans_pending"
  | "artisans_verified"
  | "customers"
  | "admins";

export type UserDirectoryView = "customers" | "artisans" | "admins" | null;
export type ArtisanKycFilter = "all" | "pending" | "verified" | "rejected";
export type CustomerStatusFilter = "all" | "active" | "pending" | "suspended";
export type AdminStatusFilter = "all" | "active" | "suspended";

export type FormUserGroup = "artisan" | "customer" | "admin";

export type ArtisanKycStatus =
  | "verified"
  | "pending_review"
  | "under_review"
  | "resubmission_required"
  | "reverification_required"
  | "permanently_rejected"
  | "not_submitted"
  | "draft"
  | "suspended"
  | "pending"
  | "rejected";
export type CustomerAccountStatus = "active" | "pending" | "suspended";
export type AdminAccountStatus = "verified" | "active" | "suspended";
export type AdminScopeOption =
  | "super_admin"
  | "kyc_moderator"
  | "dispatch_support";

export interface CategoryOption {
  id: string;
  title: string;
  basePrice: number;
  subServices: string[];
}

export interface ConnectedBookingSummary {
  id: string;
  bookingCode: string;
  serviceTitle: string;
  clientName: string;
  artisanName: string;
  scheduledDate: string;
  agreedAmount: number;
  status: string;
}

export interface CustomerRecord {
  id: string;
  name: string;
  email: string;
  phone: string;
  city: string;
  bookingsCount: number;
  status: CustomerAccountStatus;
  joinedAt: string;
  banned?: boolean;
}

export interface AdminRecord {
  id: string;
  name: string;
  email: string;
  phone?: string;
  roleTitle: string;
  permissions: string;
  adminScope: AdminScopeOption;
  status: AdminAccountStatus;
  mustChangePassword?: boolean;
  lastActive: string;
  banned?: boolean;
}

export interface CustomerFormValues {
  editingId: string | null;
  name: string;
  email: string;
  phone: string;
  city: string;
  status: CustomerAccountStatus;
}

export interface ArtisanFormValues {
  editingId: string | null;
  name: string;
  email: string;
  phone: string;
  city: string;
  categoryId: string;
  trade: string;
  hourlyRateNumeric: string;
}

export interface ArtisanKycReviewValues {
  kycStatus: ArtisanKycStatus;
  ninNumber: string;
  bankName: string;
  bankAccountNumber: string;
  kycRejectionReason: string;
  kycRejectedFields: string[];
  internalNotes?: string;
}

export interface AdminFormValues {
  editingId: string | null;
  name: string;
  email: string;
  phone: string;
  password: string;
  roleTitle: string;
  permissions: string;
  adminScope: AdminScopeOption;
  status: AdminAccountStatus;
}

export interface ArtisanUserFormData {
  formGroup: FormUserGroup;
  editingId: string | null;
  name: string;
  email: string;
  phone: string;
  password?: string;
  city: string;

  // Artisan fields
  trade: string;
  hourlyRateNumeric: string;
  ninNumber: string;
  bankName: string;
  bankAccountNumber: string;
  kycStatus: ArtisanKycStatus;

  // Customer fields
  customerStatus: CustomerAccountStatus;

  // Admin fields
  roleTitle: string;
  permissions: string;
  adminScope: AdminScopeOption;
  adminStatus: AdminAccountStatus;
}
