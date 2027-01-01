import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { payments } from "@/db/schema";
import { getBachsRuntimeMode } from "@/lib/bachs";
import { SandboxCheckoutClient } from "./sandbox-checkout-client";

interface SandboxSearchParams {
  ref?: string | string[];
  returnTo?: string | string[];
}

async function SandboxCheckoutLoader({
  searchParams,
}: {
  searchParams: Promise<SandboxSearchParams>;
}) {
  await connection();

  if (
    process.env.NODE_ENV === "production" ||
    getBachsRuntimeMode() !== "mock_sandbox"
  ) {
    notFound();
  }

  const resolved = await searchParams;
  const rawRef = Array.isArray(resolved.ref) ? resolved.ref[0] : resolved.ref;
  const rawReturnTo = Array.isArray(resolved.returnTo)
    ? resolved.returnTo[0]
    : resolved.returnTo;

  const reference = rawRef?.trim();
  if (!reference) {
    notFound();
  }

  const [payment] = await db
    .select()
    .from(payments)
    .where(eq(payments.reference, reference))
    .limit(1);

  if (!payment) {
    notFound();
  }

  const amountFormatted =
    payment.currency === "NGN"
      ? `₦${payment.amount.toLocaleString()}`
      : `${payment.currency} ${payment.amount.toLocaleString()}`;

  return (
    <SandboxCheckoutClient
      reference={payment.reference}
      amountFormatted={amountFormatted}
      artisanName={payment.artisanName}
      clientName={payment.clientName}
      currentStatus={payment.status}
      returnTo={rawReturnTo?.trim() || null}
    />
  );
}

export default function SandboxCheckoutPage({
  searchParams,
}: {
  searchParams: Promise<SandboxSearchParams>;
}) {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen flex items-center justify-center bg-blue-50 text-sm font-semibold text-slate-600">
          Loading Skilled4U Sandbox Checkout...
        </main>
      }
    >
      <SandboxCheckoutLoader searchParams={searchParams} />
    </Suspense>
  );
}
