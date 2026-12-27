import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();

import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

async function main() {
  const { db } = await import("./index");
  const {
    artisans,
    payments,
    session: sessionTable,
    user: userTable,
  } = await import("./schema");
  const settingsRoute = await import("../app/api/v1/settings/route");
  const ticketsRoute = await import("../app/api/v1/support/tickets/route");
  const disputesRoute = await import("../app/api/v1/disputes/route");
  const reviewsRoute = await import("../app/api/v1/reviews/route");
  const paymentsRoute = await import("../app/api/v1/payments/route");
  const healthRoute = await import("../app/api/v1/health/integrations/route");

  console.log("=== VERIFYING PERSISTENCE & SECURITY FIXES ===\n");

  const [adminUser] = await db
    .select()
    .from(userTable)
    .where(eq(userTable.role, "admin"))
    .limit(1);
  assert(adminUser, "At least one admin user must exist in NeonDB");

  const [sampleArtisan] = await db.select().from(artisans).limit(1);
  assert(sampleArtisan, "At least one artisan must exist in NeonDB");

  // Create a short-lived admin bearer session for verification
  const testToken = `verify_tok_${crypto.randomBytes(16).toString("hex")}`;
  const testSessionId = `verify_ses_${Date.now()}`;
  const now = new Date();
  await db.insert(sessionTable).values({
    id: testSessionId,
    token: testToken,
    userId: adminUser.id,
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    createdAt: now,
    updatedAt: now,
    ipAddress: "127.0.0.1",
    userAgent: "verify-fixes-script",
  });

  const authHeaders = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${testToken}`,
  };

  try {
    // 1. Auth guard checks (unauthenticated must be rejected)
    console.log("1. Checking unauthenticated request guards...");
    const unauthSettings = await settingsRoute.GET(
      new NextRequest("http://localhost:3000/api/v1/settings")
    );
    assert(unauthSettings.status === 401, "GET /api/v1/settings must reject unauth");
    const unauthDisputes = await disputesRoute.GET(
      new NextRequest("http://localhost:3000/api/v1/disputes")
    );
    assert(unauthDisputes.status === 401, "GET /api/v1/disputes must reject unauth");
    const unauthHealth = await healthRoute.GET(
      new NextRequest("http://localhost:3000/api/v1/health/integrations")
    );
    assert(unauthHealth.status === 401, "GET /api/v1/health/integrations must reject unauth");
    console.log("   [PASS] Unauthenticated requests rejected with 401.\n");

    // 2. Settings CRUD + Core Rule protection & validation
    console.log("2. Testing /api/v1/settings CRUD & validation...");
    const getSettingsRes = await settingsRoute.GET(
      new NextRequest("http://localhost:3000/api/v1/settings", {
        headers: authHeaders,
      })
    );
    assert(getSettingsRes.status === 200, "GET /api/v1/settings failed");
    const getSettingsJson = await getSettingsRes.json();
    assert(
      Array.isArray(getSettingsJson.data) && getSettingsJson.data.length >= 4,
      "Default settings should be loaded"
    );

    const badSplitRes = await settingsRoute.PATCH(
      new NextRequest("http://localhost:3000/api/v1/settings", {
        method: "PATCH",
        headers: authHeaders,
        body: JSON.stringify({
          mode: "core_rules",
          artisanSharePercent: 80,
          platformFeePercent: 10,
          dispatchRadiusKm: 15,
          disputeWindowHours: 48,
          supportEmail: "support@skilled4u.ng",
          supportPhone: "+234 800 754 5533",
        }),
      })
    );
    assert(badSplitRes.status === 400, "Invalid commission split should return 400");

    const customKey = `VERIFY_POLICY_${Date.now()}`;
    const createSettingRes = await settingsRoute.POST(
      new NextRequest("http://localhost:3000/api/v1/settings", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          title: "Verification Test Rule",
          keyCode: customKey,
          value: "Enabled",
          category: "governance",
          status: "active",
        }),
      })
    );
    assert(createSettingRes.status === 201, "POST /api/v1/settings failed");
    const createdSetting = (await createSettingRes.json()).data;

    const patchSettingRes = await settingsRoute.PATCH(
      new NextRequest("http://localhost:3000/api/v1/settings", {
        method: "PATCH",
        headers: authHeaders,
        body: JSON.stringify({
          mode: "policy",
          id: createdSetting.id,
          value: "Paused",
          status: "pending",
        }),
      })
    );
    assert(patchSettingRes.status === 200, "PATCH /api/v1/settings failed");
    const patchedSetting = (await patchSettingRes.json()).data;
    assert(patchedSetting.value === "Paused", "Setting value did not update");

    const delCoreRes = await settingsRoute.DELETE(
      new NextRequest(
        `http://localhost:3000/api/v1/settings?id=${encodeURIComponent("pol_escrow_split")}`,
        { method: "DELETE", headers: authHeaders }
      )
    );
    assert(delCoreRes.status === 409, "Core policy deletion must be blocked (409)");

    const delCustomRes = await settingsRoute.DELETE(
      new NextRequest(
        `http://localhost:3000/api/v1/settings?id=${encodeURIComponent(createdSetting.id)}`,
        { method: "DELETE", headers: authHeaders }
      )
    );
    assert(delCustomRes.status === 200, "DELETE custom policy failed");
    console.log("   [PASS] Settings CRUD, split validation & core policy protection passed.\n");

    // 3. Support Tickets CRUD
    console.log("3. Testing /api/v1/support/tickets CRUD...");
    const createTkRes = await ticketsRoute.POST(
      new NextRequest("http://localhost:3000/api/v1/support/tickets", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          requesterName: "Test Customer",
          requesterRole: "Client",
          city: "Abuja",
          priority: "High",
          subject: "Verify ticket persistence",
        }),
      })
    );
    assert(createTkRes.status === 201, "POST /api/v1/support/tickets failed");
    const createdTk = (await createTkRes.json()).data;

    const patchTkRes = await ticketsRoute.PATCH(
      new NextRequest("http://localhost:3000/api/v1/support/tickets", {
        method: "PATCH",
        headers: authHeaders,
        body: JSON.stringify({ id: createdTk.id, status: "completed" }),
      })
    );
    assert(patchTkRes.status === 200, "PATCH ticket failed");
    assert((await patchTkRes.json()).data.status === "completed", "Ticket status mismatch");

    const delTkRes = await ticketsRoute.DELETE(
      new NextRequest(
        `http://localhost:3000/api/v1/support/tickets?id=${encodeURIComponent(createdTk.id)}`,
        { method: "DELETE", headers: authHeaders }
      )
    );
    assert(delTkRes.status === 200, "DELETE ticket failed");
    console.log("   [PASS] Support Tickets CRUD persisted & cleaned up.\n");

    // 4. Disputes CRUD
    console.log("4. Testing /api/v1/disputes CRUD...");
    const createDspRes = await disputesRoute.POST(
      new NextRequest("http://localhost:3000/api/v1/disputes", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          bookingCode: "S4U-VERIFY-001",
          clientName: "Test Customer",
          artisanName: sampleArtisan.name,
          serviceTitle: "Plumbing Inspection",
          escrowAmount: 25000,
          reason: "Automated persistence verification dispute",
          status: "disputed",
        }),
      })
    );
    assert(createDspRes.status === 201, "POST /api/v1/disputes failed");
    const createdDsp = (await createDspRes.json()).data;

    const patchDspRes = await disputesRoute.PATCH(
      new NextRequest("http://localhost:3000/api/v1/disputes", {
        method: "PATCH",
        headers: authHeaders,
        body: JSON.stringify({ id: createdDsp.id, status: "resolved" }),
      })
    );
    assert(patchDspRes.status === 200, "PATCH dispute failed");
    assert((await patchDspRes.json()).data.status === "resolved", "Dispute status mismatch");

    const delDspRes = await disputesRoute.DELETE(
      new NextRequest(
        `http://localhost:3000/api/v1/disputes?id=${encodeURIComponent(createdDsp.id)}`,
        { method: "DELETE", headers: authHeaders }
      )
    );
    assert(delDspRes.status === 200, "DELETE dispute failed");
    console.log("   [PASS] Disputes CRUD persisted & cleaned up.\n");

    // 5. Reviews CRUD & Artisan Rating Recalculation
    console.log("5. Testing /api/v1/reviews CRUD...");
    const origRating = sampleArtisan.rating;
    const origReviewsCount = sampleArtisan.reviewsCount;

    const createRevRes = await reviewsRoute.POST(
      new NextRequest("http://localhost:3000/api/v1/reviews", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          clientName: "Verify Reviewer",
          artisanId: sampleArtisan.id,
          serviceTitle: "Verification Service",
          rating: 5,
          comment: "Great work during automated verification!",
          status: "pending",
        }),
      })
    );
    assert(createRevRes.status === 201, "POST /api/v1/reviews failed");
    const createdRev = (await createRevRes.json()).data;
    assert(createdRev.status === "pending", "Review initial status should be pending");

    const patchRevRes = await reviewsRoute.PATCH(
      new NextRequest("http://localhost:3000/api/v1/reviews", {
        method: "PATCH",
        headers: authHeaders,
        body: JSON.stringify({ id: createdRev.id, status: "verified" }),
      })
    );
    assert(patchRevRes.status === 200, "PATCH review failed");
    assert((await patchRevRes.json()).data.status === "verified", "Review status should be verified");

    const delRevRes = await reviewsRoute.DELETE(
      new NextRequest(
        `http://localhost:3000/api/v1/reviews?id=${encodeURIComponent(createdRev.id)}`,
        { method: "DELETE", headers: authHeaders }
      )
    );
    assert(delRevRes.status === 200, "DELETE review failed");

    // Restore original seeded artisan rating/count if artisan had synthetic count
    await db
      .update(artisans)
      .set({ rating: origRating, reviewsCount: origReviewsCount })
      .where(eq(artisans.id, sampleArtisan.id));
    console.log("   [PASS] Reviews CRUD persisted & cleaned up.\n");

    // 6. Payments PATCH/DELETE + Financial Ledger Protection
    console.log("6. Testing /api/v1/payments PATCH, DELETE & ledger guard...");
    const testPayId = `pay_verify_${Date.now()}`;
    const testPayRef = `BCHS-VERIFY-${Date.now()}`;
    await db.insert(payments).values({
      id: testPayId,
      reference: testPayRef,
      clientName: "Verify Payer",
      clientEmail: "verify@skilled4u.ng",
      artisanId: sampleArtisan.id,
      artisanName: sampleArtisan.name,
      amount: 20000,
      platformFee: 2000,
      artisanPayout: 18000,
      currency: "NGN",
      paymentMethod: "card",
      status: "initialized",
      escrowStatus: "pending",
    });

    const patchPayHeld = await paymentsRoute.PATCH(
      new NextRequest("http://localhost:3000/api/v1/payments", {
        method: "PATCH",
        headers: authHeaders,
        body: JSON.stringify({ id: testPayId, escrowStatus: "held" }),
      })
    );
    assert(patchPayHeld.status === 200, "PATCH payment to held failed");

    const blockedDelPay = await paymentsRoute.DELETE(
      new NextRequest(
        `http://localhost:3000/api/v1/payments?id=${encodeURIComponent(testPayId)}`,
        { method: "DELETE", headers: authHeaders }
      )
    );
    assert(
      blockedDelPay.status === 409,
      "Funded/held escrow payment deletion must be blocked (409)"
    );

    const patchPayRefunded = await paymentsRoute.PATCH(
      new NextRequest("http://localhost:3000/api/v1/payments", {
        method: "PATCH",
        headers: authHeaders,
        body: JSON.stringify({ id: testPayId, escrowStatus: "refunded" }),
      })
    );
    assert(patchPayRefunded.status === 200, "PATCH payment to refunded failed");

    const delPayRes = await paymentsRoute.DELETE(
      new NextRequest(
        `http://localhost:3000/api/v1/payments?id=${encodeURIComponent(testPayId)}`,
        { method: "DELETE", headers: authHeaders }
      )
    );
    assert(delPayRes.status === 200, "DELETE refunded payment failed");
    console.log("   [PASS] Payments PATCH, DELETE & escrow protection passed.\n");

    // 7. Integration Health Diagnostic Endpoint
    console.log("7. Testing /api/v1/health/integrations...");
    const healthRes = await healthRoute.GET(
      new NextRequest("http://localhost:3000/api/v1/health/integrations", {
        headers: authHeaders,
      })
    );
    assert(healthRes.status === 200, "Health endpoint failed");
    const healthJson = await healthRes.json();
    assert(healthJson.data?.database?.status === "live", "Database health should be live");
    console.log("   [PASS] Integration health check:", JSON.stringify(healthJson.data));

    console.log("\n=== ALL FIXES VERIFIED SUCCESSFULLY ===");
  } finally {
    await db.delete(sessionTable).where(eq(sessionTable.id, testSessionId));
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Verification failed:", err);
    process.exit(1);
  });
