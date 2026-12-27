export type CatalogTab = "all" | "categories" | "services";
export type FormEntityMode = "category" | "service";
export type DispatchSla = "Express 30m" | "Same-Day" | "Scheduled";
export type VisibilityStatus = "active" | "hidden";

export type ServiceStatusFilter = "all" | "active" | "hidden";
export type ServiceDirectoryView = "all" | "active" | "hidden" | null;

export interface ServiceFormValues {
  editingId: string | null;
  title: string;
  description: string;
  basePrice: string;
  subServices: string;
  visibility: VisibilityStatus;
}

export interface ConnectedArtisanSummary {
  id: string;
  name: string;
  trade: string;
  city: string;
  kycStatus: string;
  hourlyRate: string;
}

export interface ConnectedServiceBookingSummary {
  id: string;
  bookingCode: string;
  clientName: string;
  artisanName: string;
  serviceTitle: string;
  agreedAmount: number;
  status: string;
  scheduledDate: string;
}

export interface BookableServiceRecord {
  id: string;
  title: string;
  categoryId: string;
  categoryTitle: string;
  price: number;
  duration: string;
  dispatchSla: DispatchSla;
  status: VisibilityStatus;
}

export interface CategoryFormData {
  formMode: FormEntityMode;
  editingId: string | null;

  // Category fields
  title: string;
  description: string;
  basePrice: string;
  subServices: string;
  categoryVisibility: VisibilityStatus;

  // Bookable Service fields
  serviceTitle: string;
  serviceCategoryId: string;
  servicePrice: string;
  serviceDuration: string;
  serviceSla: DispatchSla;
  serviceStatus: VisibilityStatus;
}
