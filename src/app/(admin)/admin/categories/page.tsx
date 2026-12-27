import { Suspense } from "react";
import { asc, desc } from "drizzle-orm";
import {
  CategoriesTaxonomyWorkspace,
  type ConnectedArtisanSummary,
  type ConnectedServiceBookingSummary,
  type ServiceDirectoryView,
} from "@/components/admin/composites/categories-taxonomy-workspace";
import { AdminLoadingState } from "@/components/admin/ui/admin-loading-state";
import { db } from "@/db";
import { artisans, bookings, categories } from "@/db/schema";

interface SearchParamsInput {
  view?: string | string[];
}

function parseInitialView(raw?: string | string[]): ServiceDirectoryView {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (val === "all" || val === "active" || val === "hidden") {
    return val;
  }
  return null;
}

async function CategoriesLoader({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  const [resolvedParams, categoryRows, artisanRows, bookingRows] =
    await Promise.all([
      searchParams,
      db.select().from(categories).orderBy(asc(categories.title)),
      db.select().from(artisans).orderBy(desc(artisans.rating)),
      db.select().from(bookings).orderBy(desc(bookings.createdAt)),
    ]);

  const artisansByCategory: Record<string, ConnectedArtisanSummary[]> = {};
  for (const art of artisanRows) {
    const matchedCat =
      categoryRows.find((c) => c.id === art.categoryId) ||
      categoryRows.find(
        (c) =>
          c.title.toLowerCase() === art.trade.toLowerCase() ||
          (c.subServices || []).some(
            (s) => s.toLowerCase() === art.trade.toLowerCase()
          )
      );
    if (matchedCat) {
      (artisansByCategory[matchedCat.id] ??= []).push({
        id: art.id,
        name: art.name,
        trade: art.trade,
        city: art.city,
        kycStatus: art.kycStatus,
        hourlyRate: art.hourlyRate,
      });
    }
  }

  const bookingsByCategory: Record<string, ConnectedServiceBookingSummary[]> =
    {};
  for (const bk of bookingRows) {
    const matchedCat =
      categoryRows.find((c) => c.id === bk.categoryId) ||
      categoryRows.find(
        (c) =>
          c.title.toLowerCase() === bk.serviceTitle.toLowerCase() ||
          (c.subServices || []).some(
            (s) => s.toLowerCase() === bk.serviceTitle.toLowerCase()
          )
      );
    if (matchedCat) {
      (bookingsByCategory[matchedCat.id] ??= []).push({
        id: bk.id,
        bookingCode: bk.bookingCode,
        clientName: bk.clientName,
        artisanName: bk.artisanName,
        serviceTitle: bk.serviceTitle,
        agreedAmount: bk.agreedAmount,
        status: bk.status,
        scheduledDate: bk.scheduledDate,
      });
    }
  }

  return (
    <CategoriesTaxonomyWorkspace
      initialCategories={categoryRows}
      artisansByCategory={artisansByCategory}
      bookingsByCategory={bookingsByCategory}
      initialView={parseInitialView(resolvedParams.view)}
    />
  );
}

export default function AdminCategoriesPage({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  return (
    <Suspense
      fallback={
        <AdminLoadingState label="Loading marketplace services & pricing..." />
      }
    >
      <CategoriesLoader searchParams={searchParams} />
    </Suspense>
  );
}
