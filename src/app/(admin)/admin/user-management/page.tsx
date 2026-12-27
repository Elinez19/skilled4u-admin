import { Suspense } from "react";
import { asc, desc } from "drizzle-orm";
import {
  ArtisansKycWorkspace,
  type ArtisanKycFilter,
  type CategoryOption,
  type ConnectedBookingSummary,
  type UserDirectoryView,
} from "@/components/admin/composites/artisans-kyc-workspace";
import { AdminLoadingState } from "@/components/admin/ui/admin-loading-state";
import { canAdminReviewKyc, requireAdminPage } from "@/lib/auth-guard";
import { sanitizeArtisanForAdmin } from "@/lib/kyc-crypto";
import { db } from "@/db";
import { artisans, bookings, categories, user } from "@/db/schema";

interface SearchParamsInput {
  view?: string | string[];
  kyc?: string | string[];
}

function parseInitialView(raw?: string | string[]): UserDirectoryView {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (val === "customers" || val === "artisans" || val === "admins") {
    return val;
  }
  return null;
}

function parseInitialKyc(raw?: string | string[]): ArtisanKycFilter {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (val === "pending" || val === "verified" || val === "rejected") {
    return val;
  }
  return "all";
}

async function UserManagementLoader({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  const [adminCtx, resolvedParams, artisanRows, userRows, bookingRows, categoryRows] =
    await Promise.all([
      requireAdminPage(),
      searchParams,
      db.select().from(artisans).orderBy(desc(artisans.rating)),
      db.select().from(user).orderBy(desc(user.createdAt)),
      db.select().from(bookings).orderBy(desc(bookings.createdAt)),
      db
        .select({
          id: categories.id,
          title: categories.title,
          basePrice: categories.basePrice,
          subServices: categories.subServices,
        })
        .from(categories)
        .orderBy(asc(categories.title)),
    ]);

  const canReviewKyc = canAdminReviewKyc(adminCtx.user);
  const sanitizedArtisans = artisanRows.map((row) =>
    sanitizeArtisanForAdmin(row, canReviewKyc)
  );

  const normalizedCategories: CategoryOption[] = categoryRows.map((c) => ({
    id: c.id,
    title: c.title,
    basePrice: c.basePrice,
    subServices: Array.isArray(c.subServices) ? c.subServices : [],
  }));

  const bookingCountsMap: Record<string, number> = {};
  const bookingsByCustomer: Record<string, ConnectedBookingSummary[]> = {};
  const bookingsByArtisan: Record<string, ConnectedBookingSummary[]> = {};

  for (const b of bookingRows) {
    const summary: ConnectedBookingSummary = {
      id: b.id,
      bookingCode: b.bookingCode,
      serviceTitle: b.serviceTitle,
      clientName: b.clientName,
      artisanName: b.artisanName,
      scheduledDate: b.scheduledDate,
      agreedAmount: b.agreedAmount,
      status: b.status,
    };

    if (b.clientId) {
      bookingCountsMap[b.clientId] = (bookingCountsMap[b.clientId] || 0) + 1;
      (bookingsByCustomer[b.clientId] ??= []).push(summary);
    }
    if (b.clientEmail) {
      const em = b.clientEmail.toLowerCase().trim();
      bookingCountsMap[em] = (bookingCountsMap[em] || 0) + 1;
      (bookingsByCustomer[em] ??= []).push(summary);
    }
    if (b.artisanId) {
      (bookingsByArtisan[b.artisanId] ??= []).push(summary);
    }
  }

  return (
    <ArtisansKycWorkspace
      initialArtisans={sanitizedArtisans}
      initialUsers={userRows}
      initialCategories={normalizedCategories}
      initialBookingCounts={bookingCountsMap}
      bookingsByCustomer={bookingsByCustomer}
      bookingsByArtisan={bookingsByArtisan}
      initialView={parseInitialView(resolvedParams.view)}
      initialKycFilter={parseInitialKyc(resolvedParams.kyc)}
    />
  );
}

export default function AdminUserManagementPage({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  return (
    <Suspense
      fallback={
        <AdminLoadingState label="Loading customers, artisans & admin team..." />
      }
    >
      <UserManagementLoader searchParams={searchParams} />
    </Suspense>
  );
}
