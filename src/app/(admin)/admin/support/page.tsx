import { Suspense } from "react";
import { asc, desc } from "drizzle-orm";
import type { ReviewRecord } from "@/components/admin/reviews/types";
import {
  SupportWorkspace,
  type SupportHubView,
} from "@/components/admin/support/support-workspace";
import { AdminLoadingState } from "@/components/admin/ui/admin-loading-state";
import { db } from "@/db";
import { artisans, bookings, categories, reviews, user } from "@/db/schema";

interface SearchParamsInput {
  view?: string | string[];
}

function parseInitialView(raw?: string | string[]): SupportHubView {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (val === "tickets" || val === "disputes" || val === "reviews") {
    return val;
  }
  return null;
}

async function SupportLoader({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  const [
    resolvedParams,
    bookingRows,
    artisanRows,
    categoryRows,
    userRows,
    reviewRows,
  ] = await Promise.all([
    searchParams,
    db
      .select({
        id: bookings.id,
        bookingCode: bookings.bookingCode,
        clientName: bookings.clientName,
        artisanName: bookings.artisanName,
        serviceTitle: bookings.serviceTitle,
        agreedAmount: bookings.agreedAmount,
      })
      .from(bookings)
      .orderBy(desc(bookings.createdAt)),
    db
      .select({
        id: artisans.id,
        name: artisans.name,
        city: artisans.city,
      })
      .from(artisans)
      .orderBy(asc(artisans.name)),
    db
      .select({ title: categories.title })
      .from(categories)
      .orderBy(asc(categories.title)),
    db.select({ city: user.city }).from(user),
    db.select().from(reviews).orderBy(desc(reviews.createdAt)),
  ]);

  const artisanNameById = new Map(artisanRows.map((a) => [a.id, a.name]));

  const dbReviews: ReviewRecord[] = reviewRows.map((r) => ({
    id: r.id,
    clientName: r.clientName,
    artisanName: artisanNameById.get(r.artisanId) || "Skilled4U Artisan",
    serviceTitle: r.serviceTitle,
    rating: r.rating,
    comment: r.comment,
    status: r.isVerified ? "verified" : "pending",
    createdAt: r.createdAt
      ? new Date(r.createdAt).toLocaleDateString("en-US", {
          month: "short",
          day: "2-digit",
          year: "numeric",
        })
      : "",
  }));

  const citySet = new Set<string>();
  for (const u of userRows) if (u.city?.trim()) citySet.add(u.city.trim());
  for (const a of artisanRows) if (a.city?.trim()) citySet.add(a.city.trim());

  return (
    <SupportWorkspace
      initialReviews={dbReviews.length > 0 ? dbReviews : undefined}
      bookings={bookingRows}
      cityOptions={Array.from(citySet).sort((a, b) => a.localeCompare(b))}
      artisanNames={artisanRows.map((a) => a.name)}
      serviceTitles={categoryRows.map((c) => c.title)}
      initialView={parseInitialView(resolvedParams.view)}
    />
  );
}

export default function AdminSupportPage({
  searchParams,
}: {
  searchParams: Promise<SearchParamsInput>;
}) {
  return (
    <Suspense
      fallback={
        <AdminLoadingState label="Loading support tickets, disputes & reviews..." />
      }
    >
      <SupportLoader searchParams={searchParams} />
    </Suspense>
  );
}
