import { NextRequest, NextResponse, connection } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { requireAdmin } from "@/lib/auth-guard";
import { getBachsConfigStatus } from "@/lib/bachs";
import { isLiveResendConfigured } from "@/lib/resend";

function isPlaceholderOrUnset(val: string | undefined): boolean {
  const trimmed = (val || "").trim();
  if (!trimmed) return true;
  return (
    trimmed.includes("placeholder") ||
    trimmed.includes("example") ||
    trimmed.includes("replace-with") ||
    trimmed.startsWith("your-") ||
    trimmed.startsWith("sk_test_bachs_skilled4u") ||
    trimmed.endsWith("...")
  );
}

export async function GET(req: NextRequest) {
  try {
    await connection();
  } catch {
    // Direct invocation outside Next.js request store
  }

  const adminGuard = await requireAdmin(req);
  if (!adminGuard.ok) return adminGuard.response;

  let databaseStatus: "live" | "error" = "live";
  try {
    await db.execute(sql`SELECT 1`);
  } catch {
    databaseStatus = "error";
  }

  const bachsStatus = getBachsConfigStatus();
  const arcjetRaw = (process.env.ARCJET_KEY || "").trim();
  const arcjetLive =
    arcjetRaw.startsWith("ajkey_") &&
    !arcjetRaw.includes("placeholder") &&
    arcjetRaw.length > 16;
  const dedicatedKycKey = !isPlaceholderOrUnset(process.env.KYC_ENCRYPTION_KEY);
  const googleOAuthLive =
    !isPlaceholderOrUnset(process.env.GOOGLE_CLIENT_ID) &&
    !isPlaceholderOrUnset(process.env.GOOGLE_CLIENT_SECRET);
  const resendLive = isLiveResendConfigured();
  const resendWebhookLive = !isPlaceholderOrUnset(
    process.env.RESEND_WEBHOOK_SECRET
  );

  return NextResponse.json({
    data: {
      database: {
        status: databaseStatus,
        provider: "Neon PostgreSQL",
      },
      payments: {
        provider: "Bachs.io",
        status: bachsStatus.mode,
        environment: bachsStatus.environment,
        baseUrl: bachsStatus.baseUrl,
        secretKeyConfigured: bachsStatus.secretKeyConfigured,
        webhookSecretConfigured: bachsStatus.webhookSecretConfigured,
        ready: bachsStatus.ready,
      },
      email: {
        status: resendLive ? "live" : "dev_log_only",
        provider: "Resend",
        webhookConfigured: resendWebhookLive,
      },
      security: {
        arcjet: arcjetLive ? "live" : "local_fallback",
        kycEncryptionKey: dedicatedKycKey
          ? "dedicated"
          : "fallback_to_better_auth_secret",
      },
      oauth: {
        google: googleOAuthLive ? "live" : "unset",
      },
      mobileStoreLinks: {
        iosConfigured: Boolean(process.env.NEXT_PUBLIC_IOS_APP_URL?.trim()),
        androidConfigured: Boolean(
          process.env.NEXT_PUBLIC_ANDROID_APP_URL?.trim()
        ),
      },
    },
  });
}
