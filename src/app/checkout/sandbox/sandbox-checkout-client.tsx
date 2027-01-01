"use client";

import * as React from "react";

interface SandboxCheckoutClientProps {
  reference: string;
  amountFormatted: string;
  artisanName: string;
  clientName: string;
  currentStatus: string;
  returnTo: string | null;
}

export function SandboxCheckoutClient({
  reference,
  amountFormatted,
  artisanName,
  clientName,
  currentStatus,
  returnTo,
}: SandboxCheckoutClientProps) {
  const [submitting, setSubmitting] = React.useState<"succeed" | "cancel" | null>(
    null
  );
  const [error, setError] = React.useState<string | null>(null);

  const handleAction = async (action: "succeed" | "cancel") => {
    if (submitting) return;
    setSubmitting(action);
    setError(null);
    try {
      const res = await fetch("/api/v1/payments/sandbox-complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference, action }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || "Could not complete sandbox checkout");
      }

      const destination = returnTo
        ? new URL(returnTo, window.location.origin)
        : new URL("/api/v1/payments/callback", window.location.origin);
      destination.searchParams.set("ref", reference);
      destination.searchParams.set(
        "status",
        action === "succeed" ? "success" : "cancel"
      );
      window.location.assign(destination.toString());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unexpected error");
      setSubmitting(null);
    }
  };

  return (
    <main className="min-h-screen flex items-center justify-center bg-gradient-to-br from-blue-50 via-sky-50 to-indigo-50 p-6 text-slate-900">
      <div className="w-full max-w-md rounded-3xl border border-blue-200 bg-white/95 p-7 shadow-xl">
        <div className="mb-5 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-blue-600 text-base font-black text-white shadow-md">
              S4
            </div>
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-blue-600">
                Local Dev Sandbox
              </p>
              <h1 className="text-lg font-extrabold text-slate-900">
                Skilled4U Escrow Checkout
              </h1>
            </div>
          </div>
          <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-800">
            Mock Mode
          </span>
        </div>

        <div className="mb-6 rounded-2xl border border-blue-100 bg-blue-50/70 p-4 space-y-2 text-sm">
          <div className="flex justify-between">
            <span className="text-slate-500">Customer</span>
            <span className="font-semibold text-slate-900">{clientName}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Artisan</span>
            <span className="font-semibold text-slate-900">{artisanName}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Reference</span>
            <span className="font-mono text-xs font-semibold text-slate-700">
              {reference}
            </span>
          </div>
          <div className="flex justify-between border-t border-blue-200/70 pt-2">
            <span className="font-bold text-slate-800">Escrow Total</span>
            <span className="text-lg font-extrabold text-blue-600">
              {amountFormatted}
            </span>
          </div>
        </div>

        {error ? (
          <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">
            {error}
          </div>
        ) : null}

        {currentStatus === "escrowed" || currentStatus === "settled" ? (
          <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800">
            This payment is already funded in escrow.
          </div>
        ) : null}

        <div className="space-y-3">
          <button
            type="button"
            disabled={submitting !== null}
            onClick={() => handleAction("succeed")}
            className="w-full rounded-full bg-blue-600 px-5 py-3.5 text-sm font-bold text-white shadow-md transition hover:bg-blue-700 disabled:opacity-60"
          >
            {submitting === "succeed"
              ? "Funding Escrow..."
              : `Simulate Successful Payment (${amountFormatted})`}
          </button>

          <button
            type="button"
            disabled={submitting !== null}
            onClick={() => handleAction("cancel")}
            className="w-full rounded-full border border-slate-200 bg-white px-5 py-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
          >
            {submitting === "cancel" ? "Cancelling..." : "Cancel & Return to App"}
          </button>
        </div>

        <p className="mt-5 text-center text-[11px] leading-relaxed text-slate-500">
          This local simulator only runs in non-production when{" "}
          <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px]">
            BACHS_SECRET_KEY
          </code>{" "}
          is not set. Production always uses live Bachs.io hosted checkout.
        </p>
      </div>
    </main>
  );
}
