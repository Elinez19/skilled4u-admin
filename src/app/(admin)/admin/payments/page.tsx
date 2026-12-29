import { Suspense } from "react";
import { desc } from "drizzle-orm";
import {
  PaymentsEscrowWorkspace,
  type EscrowFilter,
  type PaymentBookingOption,
} from "@/components/admin/composites/payments-escrow-workspace";
import { AdminLoadingState } from "@/components/admin/ui/admin-loading-state";
import { db } from "@/db";
import { bookings, payments } from "@/db/schema";
import { getBachsRuntimeMode } from "@/lib/bachs";

interface SearchParamsInput {
  status?: string | string[];
}

function parseInitialStatus(raw?: string | string[]): EscrowFilter | null {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (
    val === "all" ||
    val === "held" ||
    val === "released" ||
    val === "pending"
  ) {
    return val;
  }
  return null;
}

async function PaymentsLoader({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  const [resolvedParams, paymentRows, bookingRows] = await Promise.all([
    searchParams,
    db.select().from(payments).orderBy(desc(payments.createdAt)),
    db
      .select({
        id: bookings.id,
        bookingCode: bookings.bookingCode,
        clientName: bookings.clientName,
        clientEmail: bookings.clientEmail,
        artisanId: bookings.artisanId,
        artisanName: bookings.artisanName,
        serviceTitle: bookings.serviceTitle,
        agreedAmount: bookings.agreedAmount,
        status: bookings.status,
        paymentStatus: bookings.paymentStatus,
      })
      .from(bookings)
      .orderBy(desc(bookings.createdAt)),
  ]);

  const bookingOptions: PaymentBookingOption[] = bookingRows;

  return (
    <PaymentsEscrowWorkspace
      initialPayments={paymentRows}
      bookings={bookingOptions}
      initialStatusFilter={parseInitialStatus(resolvedParams.status)}
      gatewayMode={getBachsRuntimeMode()}
    />
  );
}

export default function AdminPaymentsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  return (
    <Suspense
      fallback={
        <AdminLoadingState label="Loading escrow deposits & artisan payouts..." />
      }
    >
      <PaymentsLoader searchParams={searchParams} />
    </Suspense>
  );
}
