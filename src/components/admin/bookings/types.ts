export type BookingStatus =
  | "pending"
  | "accepted"
  | "in_progress"
  | "completed"
  | "cancelled";

export type PaymentStatus =
  | "unpaid"
  | "escrowed"
  | "released"
  | "refunded";

export type BookingStatusFilter =
  | "all"
  | "pending"
  | "accepted"
  | "in_progress"
  | "completed"
  | "cancelled";

export type BookingHubView =
  | "pending"
  | "active"
  | "completed"
  | "all"
  | null;

export interface BookingCustomerOption {
  id: string;
  name: string;
  email: string;
  phone: string;
  city: string;
  address: string;
}

export interface BookingArtisanOption {
  id: string;
  name: string;
  trade: string;
  categoryId: string | null;
  city: string;
  kycStatus: string;
  hourlyRateNumeric: number;
}

export interface BookingCategoryOption {
  id: string;
  title: string;
  basePrice: number;
  subServices: string[];
}

export interface ConnectedPaymentSummary {
  id: string;
  reference: string;
  amount: number;
  artisanPayout: number;
  platformFee: number;
  currency: string;
  paymentMethod: string;
  escrowStatus: string;
}

export interface BookingModalValues {
  editingId: string | null;
  clientId: string;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  categoryId: string;
  serviceTitle: string;
  artisanId: string;
  artisanName: string;
  address: string;
  scheduledDate: string;
  scheduledTime: string;
  agreedAmount: string;
  status: BookingStatus;
}

export interface BookingFormData {
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  address: string;
  serviceTitle: string;
  artisanName: string;
  scheduledDate: string;
  scheduledTime: string;
  agreedAmount: string;
  bookingStatus: BookingStatus;
  paymentStatus: PaymentStatus;
}
