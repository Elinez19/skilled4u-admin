import { Suspense } from "react";
import { asc, desc } from "drizzle-orm";
import type { DisputeItem, DisputeStatus } from "@/components/admin/disputes/types";
import type {
  ReviewModerationStatus,
  ReviewRecord,
} from "@/components/admin/reviews/types";
import type {
  RequesterRole,
  SupportTicket,
  TicketPriority,
  TicketStatus,
} from "@/components/admin/support/types";
import {
  SupportWorkspace,
  type SupportHubView,
} from "@/components/admin/support/support-workspace";
import { AdminLoadingState } from "@/components/admin/ui/admin-loading-state";
import { db } from "@/db";
import {
  artisans,
  bookings,
  categories,
  disputes,
  reviews,
  supportTickets,
  user,
} from "@/db/schema";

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

function formatDate(date: Date | string | null | undefined): string {
  if (!date) return "";
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "2-digit",
    year: "numeric",
  });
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
    ticketRows,
    disputeRows,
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
    db
      .select()
      .from(supportTickets)
      .orderBy(desc(supportTickets.updatedAt), desc(supportTickets.createdAt)),
    db.select().from(disputes).orderBy(desc(disputes.createdAt)),
    db.select().from(reviews).orderBy(desc(reviews.createdAt)),
  ]);

  const artisanNameById = new Map(artisanRows.map((a) => [a.id, a.name]));

  const dbTickets: SupportTicket[] = ticketRows.map((t) => {
    const requesterRole: RequesterRole =
      t.requesterRole === "Artisan Pro" ? "Artisan Pro" : "Client";
    const priority: TicketPriority = t.priority === "High" ? "High" : "Normal";
    const status: TicketStatus =
      t.status === "in_progress" || t.status === "completed"
        ? t.status
        : "pending";
    return {
      id: t.id,
      ticketCode: t.ticketCode,
      requesterName: t.requesterName,
      requesterRole,
      subject: t.subject,
      city: t.city,
      priority,
      status,
      updatedAt: formatDate(t.updatedAt),
    };
  });

  const dbDisputes: DisputeItem[] = disputeRows.map((d) => {
    const status: DisputeStatus =
      d.status === "held" || d.status === "resolved" ? d.status : "disputed";
    return {
      id: d.id,
      caseCode: d.caseCode,
      bookingCode: d.bookingCode,
      clientName: d.clientName,
      artisanName: d.artisanName,
      serviceTitle: d.serviceTitle,
      escrowAmount: d.escrowAmount,
      reason: d.reason,
      status,
      createdAt: formatDate(d.createdAt),
    };
  });

  const dbReviews: ReviewRecord[] = reviewRows.map((r) => {
    const status: ReviewModerationStatus =
      r.status === "verified" ||
      r.status === "pending" ||
      r.status === "rejected"
        ? r.status
        : r.isVerified
          ? "verified"
          : "pending";

    return {
      id: r.id,
      clientName: r.clientName,
      artisanName: artisanNameById.get(r.artisanId) || "Skilled4U Artisan",
      serviceTitle: r.serviceTitle,
      rating: r.rating,
      comment: r.comment,
      status,
      createdAt: formatDate(r.createdAt),
    };
  });

  const citySet = new Set<string>();
  for (const u of userRows) if (u.city?.trim()) citySet.add(u.city.trim());
  for (const a of artisanRows) if (a.city?.trim()) citySet.add(a.city.trim());

  return (
    <SupportWorkspace
      initialTickets={dbTickets}
      initialDisputes={dbDisputes}
      initialReviews={dbReviews}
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
