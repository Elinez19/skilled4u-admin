import { Suspense } from "react";
import { desc } from "drizzle-orm";
import { OverviewDashboard } from "@/components/admin/composites/overview-dashboard";
import { AdminLoadingState } from "@/components/admin/ui/admin-loading-state";
import { canAdminReviewKyc, requireAdminPage } from "@/lib/auth-guard";
import { sanitizeArtisanForAdmin } from "@/lib/kyc-crypto";
import { db } from "@/db";
import { artisans, bookings, categories, payments } from "@/db/schema";

export const instant = false;

async function OverviewLoader() {
  const adminCtx = await requireAdminPage();
  const canReviewKyc = canAdminReviewKyc(adminCtx.user);

  const [allArtisans, allBookings, allPayments, allCategories] =
    await Promise.all([
      db.select().from(artisans).orderBy(desc(artisans.createdAt)),
      db.select().from(bookings).orderBy(desc(bookings.createdAt)),
      db.select().from(payments).orderBy(desc(payments.createdAt)),
      db.select().from(categories),
    ]);

  const sanitizedArtisans = allArtisans.map((row) =>
    sanitizeArtisanForAdmin(row, canReviewKyc)
  );

  return (
    <OverviewDashboard
      artisans={sanitizedArtisans}
      bookings={allBookings}
      payments={allPayments}
      categories={allCategories}
    />
  );
}

export default function AdminOverviewPage() {
  return (
    <Suspense
      fallback={
        <AdminLoadingState label="Loading marketplace overview, bookings & user activity..." />
      }
    >
      <OverviewLoader />
    </Suspense>
  );
}

