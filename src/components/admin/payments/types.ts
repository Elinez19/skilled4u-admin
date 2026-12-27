export type EscrowFilter = "all" | "held" | "released" | "pending";
export type PaymentChannel = "card" | "bank_transfer" | "mobile_money" | "usdt";
export type EscrowStateOption = "held" | "released" | "pending" | "refunded";

export interface PaymentBookingOption {
  id: string;
  bookingCode: string;
  clientName: string;
  clientEmail: string;
  artisanId: string;
  artisanName: string;
  serviceTitle: string;
  agreedAmount: number;
  status: string;
  paymentStatus: string;
}

export interface RecordDepositValues {
  bookingId: string;
  paymentMethod: PaymentChannel;
  simulateEscrowed: boolean;
}

export interface PaymentFormData {
  editingId: string | null;
  editingRef: string | null;
  clientName: string;
  clientEmail: string;
  artisanName: string;
  amount: string;
  paymentMethod: PaymentChannel;
  escrowStatus: EscrowStateOption;
}
