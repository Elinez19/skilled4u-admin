import { Suspense } from "react";
import { asc, desc, eq } from "drizzle-orm";
import {
  BookingsDispatchWorkspace,
  type BookingArtisanOption,
  type BookingCategoryOption,
  type BookingCustomerOption,
  type BookingStatusFilter,
  type ConnectedPaymentSummary,
} from "@/components/admin/composites/bookings-dispatch-workspace";
import { AdminLoadingState } from "@/components/admin/ui/admin-loading-state";
import { db } from "@/db";
import { artisans, bookings, categories, payments, user } from "@/db/schema";

interface SearchParamsInput {
  status?: string | string[];
  booking?: string | string[];
}

function parseInitialStatus(
  raw?: string | string[]
): BookingStatusFilter | null {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (
    val === "all" ||
    val === "pending" ||
    val === "accepted" ||
    val === "in_progress" ||
    val === "completed" ||
    val === "cancelled"
  ) {
    return val;
  }
  return null;
}

function parseSingle(raw?: string | string[]): string | null {
  const val = Array.isArray(raw) ? raw[0] : raw;
  return val && val.trim() ? val.trim() : null;
}

async function BookingsLoader({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  const [
    resolvedParams,
    bookingRows,
    clientRows,
    artisanRows,
    categoryRows,
    paymentRows,
  ] = await Promise.all([
    searchParams,
    db.select().from(bookings).orderBy(desc(bookings.createdAt)),
    db
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        city: user.city,
        address: user.address,
      })
      .from(user)
      .where(eq(user.role, "client"))
      .orderBy(asc(user.name)),
    db
      .select({
        id: artisans.id,
        name: artisans.name,
        trade: artisans.trade,
        categoryId: artisans.categoryId,
        city: artisans.city,
        kycStatus: artisans.kycStatus,
        hourlyRateNumeric: artisans.hourlyRateNumeric,
      })
      .from(artisans)
      .orderBy(asc(artisans.name)),
    db
      .select({
        id: categories.id,
        title: categories.title,
        basePrice: categories.basePrice,
        subServices: categories.subServices,
      })
      .from(categories)
      .orderBy(asc(categories.title)),
    db
      .select({
        id: payments.id,
        bookingId: payments.bookingId,
        reference: payments.reference,
        amount: payments.amount,
        artisanPayout: payments.artisanPayout,
        platformFee: payments.platformFee,
        currency: payments.currency,
        paymentMethod: payments.paymentMethod,
        escrowStatus: payments.escrowStatus,
      })
      .from(payments)
      .orderBy(desc(payments.createdAt)),
  ]);

  const customers: BookingCustomerOption[] = clientRows.map((c) => ({
    id: c.id,
    name: c.name,
    email: c.email,
    phone: c.phone || "",
    city: c.city || "",
    address: c.address || c.city || "",
  }));

  const normalizedCategories: BookingCategoryOption[] = categoryRows.map((c) => ({
    id: c.id,
    title: c.title,
    basePrice: c.basePrice,
    subServices: Array.isArray(c.subServices) ? c.subServices : [],
  }));

  const normalizedArtisans: BookingArtisanOption[] = artisanRows.map((a) => ({
    id: a.id,
    name: a.name,
    trade: a.trade,
    categoryId: a.categoryId,
    city: a.city,
    kycStatus: a.kycStatus,
    hourlyRateNumeric: a.hourlyRateNumeric,
  }));

  const paymentsByBooking: Record<string, ConnectedPaymentSummary> = {};
  for (const p of paymentRows) {
    if (p.bookingId && !paymentsByBooking[p.bookingId]) {
      paymentsByBooking[p.bookingId] = {
        id: p.id,
        reference: p.reference,
        amount: p.amount,
        artisanPayout: p.artisanPayout,
        platformFee: p.platformFee,
        currency: p.currency,
        paymentMethod: p.paymentMethod,
        escrowStatus: p.escrowStatus,
      };
    }
  }

  return (
    <BookingsDispatchWorkspace
      initialBookings={bookingRows}
      customers={customers}
      artisans={normalizedArtisans}
      categories={normalizedCategories}
      paymentsByBooking={paymentsByBooking}
      initialStatusFilter={parseInitialStatus(resolvedParams.status)}
      initialBookingId={parseSingle(resolvedParams.booking)}
    />
  );
}

export default function AdminBookingsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  return (
    <Suspense
      fallback={
        <AdminLoadingState label="Loading bookings & dispatch queue..." />
      }
    >
      <BookingsLoader searchParams={searchParams} />
    </Suspense>
  );
}
