import { NextRequest, NextResponse, connection } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { payments } from "@/db/schema";
import {
  isMobileDeepLinkUrl,
  isSafePaymentReturnUrl,
  resolvePublicAppUrl,
} from "@/lib/app-url";
import { syncPaymentWithBachs } from "@/lib/payment-settlement";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function shouldUseHtmlDeepLinkHandoff(req: NextRequest): boolean {
  const ua = req.headers.get("user-agent") || "";
  return /android/i.test(ua);
}

function isExpoGoDeepLink(url: string): boolean {
  return url.startsWith("exp://") || url.startsWith("exps://");
}

function buildPaymentHandoffHtml(params: {
  deepLinkUrl: string | null;
  paymentStatus: "escrowed" | "pending" | "cancelled" | "failed";
  reference: string | null;
  amountText: string | null;
}): NextResponse {
  const isPaid = params.paymentStatus === "escrowed";
  const isCancelled = params.paymentStatus === "cancelled";
  const isFailed = params.paymentStatus === "failed";

  const badgeText = isPaid
    ? "Escrow Protected"
    : isCancelled
      ? "Checkout Cancelled"
      : isFailed
        ? "Payment Failed"
        : "Verifying Payment";

  const badgeBg = isPaid
    ? "#ECFDF5"
    : isCancelled || isFailed
      ? "#FEF2F2"
      : "#EFF6FF";
  const badgeColor = isPaid
    ? "#059669"
    : isCancelled || isFailed
      ? "#DC2626"
      : "#1664F6";

  const title = isPaid
    ? "Payment Received!"
    : isCancelled
      ? "Payment Not Completed"
      : isFailed
        ? "Payment Could Not Be Verified"
        : "Payment Processing...";

  const subtitle = isPaid
    ? `${params.amountText ? `${params.amountText} is ` : "Your funds are "}now held safely in Skilled4U Escrow until your job is completed.`
    : isCancelled
      ? "No charge was made. Return to the Skilled4U app to complete payment before your booking hold expires."
      : isFailed
        ? "Your payment did not go through. Return to Skilled4U to try another payment method."
        : "We're finalizing confirmation with Bachs.io. Return to the Skilled4U app to view live status.";

  const calloutText = isPaid
    ? "Tap the button below or close this window (✕) to return straight to your booking."
    : "Tap below or close this window (✕) to return to the Skilled4U app.";

  const safeHref = params.deepLinkUrl ? escapeHtml(params.deepLinkUrl) : null;
  const jsTarget = params.deepLinkUrl
    ? JSON.stringify(params.deepLinkUrl).replace(/</g, "\\u003c")
    : null;
  const autoRedirect =
    Boolean(params.deepLinkUrl) && !isExpoGoDeepLink(params.deepLinkUrl!);

  const html = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="referrer" content="no-referrer" />
    <title>${escapeHtml(title)} — Skilled4U</title>
    <style>
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-height: 100vh;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 24px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
        background: linear-gradient(160deg, #eff6ff 0%, #dbeafe 50%, #e0f2fe 100%);
        color: #071a38;
      }
      .card {
        width: 100%;
        max-width: 390px;
        background: rgba(255, 255, 255, 0.96);
        border: 1.5px solid #bfdbfe;
        border-radius: 28px;
        padding: 32px 24px 28px;
        text-align: center;
        box-shadow: 0 20px 50px rgba(15, 50, 120, 0.12);
      }
      .logo {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 56px;
        height: 56px;
        border-radius: 18px;
        background: linear-gradient(180deg, #478bff 0%, #1664f6 60%, #0a35c7 100%);
        color: #ffffff;
        font-size: 22px;
        font-weight: 900;
        margin-bottom: 16px;
        box-shadow: 0 10px 24px rgba(22, 100, 246, 0.28);
      }
      .badge {
        display: inline-block;
        padding: 5px 12px;
        border-radius: 999px;
        background: ${badgeBg};
        color: ${badgeColor};
        font-size: 12px;
        font-weight: 700;
        margin-bottom: 12px;
      }
      h1 {
        margin: 0 0 8px;
        font-size: 21px;
        line-height: 1.3;
        font-weight: 800;
        color: #071a38;
      }
      p {
        margin: 0 0 18px;
        font-size: 14px;
        line-height: 1.55;
        color: #4b6587;
      }
      .ref {
        margin: 0 0 16px;
        font-size: 12px;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        color: #64748b;
      }
      .callout {
        margin: 0 0 18px;
        padding: 12px 14px;
        border-radius: 16px;
        background: ${isPaid ? "#ECFDF5" : "#EFF6FF"};
        border: 1px solid ${isPaid ? "#A7F3D0" : "#BFDBFE"};
        color: ${isPaid ? "#065F46" : "#1E40AF"};
        font-size: 13px;
        font-weight: 600;
        line-height: 1.45;
      }
      .btn {
        display: block;
        width: 100%;
        padding: 15px 20px;
        border-radius: 999px;
        background: linear-gradient(180deg, #478bff 0%, #1664f6 55%, #0a35c7 100%);
        color: #ffffff;
        font-size: 15px;
        font-weight: 700;
        text-decoration: none;
        box-shadow: 0 10px 24px rgba(22, 100, 246, 0.28);
      }
    </style>
  </head>
  <body>
    <main class="card">
      <div class="logo">S4</div>
      <div><span class="badge">${escapeHtml(badgeText)}</span></div>
      <h1>${escapeHtml(title)}</h1>
      <p>${escapeHtml(subtitle)}</p>
      ${params.reference ? `<div class="ref">Ref: ${escapeHtml(params.reference)}</div>` : ""}
      <div class="callout">${escapeHtml(calloutText)}</div>
      ${safeHref ? `<a class="btn" href="${safeHref}">Return to Skilled4U</a>` : ""}
    </main>
    ${
      autoRedirect && jsTarget
        ? `<script>
      (function () {
        var target = ${jsTarget};
        setTimeout(function () {
          try {
            window.location.href = target;
          } catch (e) {}
        }, 120);
      })();
    </script>`
        : ""
    }
  </body>
</html>`;

  return new NextResponse(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate, private",
      Pragma: "no-cache",
      "Referrer-Policy": "no-referrer",
    },
  });
}

/**
 * GET /api/v1/payments/callback
 * Public HTTPS return endpoint for Bachs.io hosted checkout (and dev sandbox checkout).
 * 1. Actively verifies the payment against Bachs.io so escrow status updates immediately.
 * 2. Hands the customer cleanly back to the Skilled4U mobile app (iOS 302 / Android HTML handoff)
 *    or web destination without ever sending customers to `/admin/payments`.
 */
export async function GET(req: NextRequest) {
  try {
    await connection();
  } catch {
    // Direct invocation outside Next.js request store
  }

  const publicOrigin = resolvePublicAppUrl(req);
  const { searchParams } = req.nextUrl;
  const reference =
    searchParams.get("ref")?.trim() ||
    searchParams.get("reference")?.trim() ||
    null;
  const queryStatus = (searchParams.get("status") || "").trim().toLowerCase();
  const requestedReturnTo = searchParams.get("returnTo")?.trim() || null;

  let resolvedStatus: "escrowed" | "pending" | "cancelled" | "failed" =
    queryStatus === "cancel" || queryStatus === "cancelled"
      ? "cancelled"
      : "pending";
  let amountText: string | null = null;

  if (reference) {
    try {
      const [payment] = await db
        .select()
        .from(payments)
        .where(eq(payments.reference, reference))
        .limit(1);

      if (payment) {
        amountText =
          payment.currency === "NGN"
            ? `₦${payment.amount.toLocaleString()}`
            : `${payment.currency} ${payment.amount.toLocaleString()}`;

        let latest = payment;
        if (latest.status === "initialized" && queryStatus !== "cancel") {
          const synced = await syncPaymentWithBachs(latest).catch(() => null);
          if (synced?.payment) {
            latest = synced.payment;
          }
        }

        if (
          latest.status === "escrowed" ||
          latest.status === "settling" ||
          latest.status === "settled" ||
          latest.escrowStatus === "held" ||
          latest.escrowStatus === "released"
        ) {
          resolvedStatus = "escrowed";
        } else if (latest.status === "failed") {
          resolvedStatus = queryStatus === "cancel" ? "cancelled" : "failed";
        }
      }
    } catch (err) {
      console.error("GET /api/v1/payments/callback verify error:", err);
    }
  }

  const safeReturnTo = isSafePaymentReturnUrl(requestedReturnTo, publicOrigin)
    ? requestedReturnTo
    : null;

  if (safeReturnTo && isMobileDeepLinkUrl(safeReturnTo)) {
    const deepLink = new URL(safeReturnTo);
    if (reference) deepLink.searchParams.set("paymentRef", reference);
    deepLink.searchParams.set("paymentStatus", resolvedStatus);

    if (shouldUseHtmlDeepLinkHandoff(req)) {
      return buildPaymentHandoffHtml({
        deepLinkUrl: deepLink.toString(),
        paymentStatus: resolvedStatus,
        reference,
        amountText,
      });
    }

    return NextResponse.redirect(deepLink.toString(), { status: 302 });
  }

  if (safeReturnTo) {
    const webTarget = new URL(safeReturnTo);
    if (reference) webTarget.searchParams.set("paymentRef", reference);
    webTarget.searchParams.set("paymentStatus", resolvedStatus);
    return NextResponse.redirect(webTarget.toString(), { status: 302 });
  }

  return buildPaymentHandoffHtml({
    deepLinkUrl: null,
    paymentStatus: resolvedStatus,
    reference,
    amountText,
  });
}
