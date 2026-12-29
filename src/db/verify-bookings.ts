import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env" });

import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { and, eq, gte, inArray } from "drizzle-orm";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

function getFutureYmd(daysAhead: number): string {
  const d = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

async function main() {
  const { db, getTxPool } = await import("./index");
  const {
    artisans,
    bookings,
    disputes,
    notifications,
    payments,
    promoRedemptions,
    session: sessionTable,
    user: userTable,
  } = await import("./schema");
  const bookingsRoute = await import("../app/api/v1/bookings/route");
  const verifyPinRoute = await import(
    "../app/api/v1/bookings/[id]/verify-pin/route"
  );
  const availabilityRoute = await import(
    "../app/api/v1/artisans/[id]/availability/route"
  );
  const matchRoute = await import("../app/api/v1/bookings/match/route");
  const payInitRoute = await import(
    "../app/api/v1/payments/initialize/route"
  );
  const payReleaseRoute = await import("../app/api/v1/payments/release/route");
  const bachsWebhookRoute = await import("../app/api/webhooks/bachs/route");
  const disputesRoute = await import("../app/api/v1/disputes/route");

  console.log("=== VERIFYING BOOKING CONCURRENCY, SECURITY & EDGE CASES ===\n");

  const [sampleArtisan] = await db
    .select()
    .from(artisans)
    .where(eq(artisans.kycStatus, "verified"))
    .limit(1);
  assert(sampleArtisan, "At least one verified artisan must exist in NeonDB");
  assert(sampleArtisan.userId, "Verified artisan must have linked userId");

  const [adminUser] = await db
    .select()
    .from(userTable)
    .where(eq(userTable.role, "admin"))
    .limit(1);
  assert(adminUser, "At least one admin user must exist in NeonDB");

  const origOnline = sampleArtisan.isOnline;
  const origCompletedJobs = sampleArtisan.completedJobs;

  const createdUserIds: string[] = [];
  const createdSessionIds: string[] = [];
  const createdBookingIds: string[] = [];
  const createdPaymentIds: string[] = [];
  const createdDisputeIds: string[] = [];
  const testStartTime = new Date();
  const runTag = crypto.randomBytes(4).toString("hex");

  const createSessionHeaders = async (userId: string, ipOctet = 10) => {
    const token = `ver_bk_tok_${crypto.randomBytes(16).toString("hex")}`;
    const id = `ver_bk_ses_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const now = new Date();
    await db.insert(sessionTable).values({
      id,
      token,
      userId,
      expiresAt: new Date(Date.now() + 20 * 60 * 1000),
      createdAt: now,
      updatedAt: now,
      ipAddress: `10.99.0.${ipOctet}`,
      userAgent: "verify-bookings-script",
    });
    createdSessionIds.push(id);
    return {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "x-forwarded-for": `10.99.0.${ipOctet}`,
    };
  };

  const createTempClient = async (idx: number) => {
    const id = `usr_ver_bk_${runTag}_${idx}`;
    const email = `verify.bk.${runTag}.${idx}@skilled4u-test.local`;
    const now = new Date();
    await db.insert(userTable).values({
      id,
      name: `Test Client ${idx}`,
      email,
      emailVerified: true,
      role: "client",
      onboardingStatus: "completed",
      onboardingStep: 3,
      accountStatus: "verified",
      phone: `+23480900000${String(idx).padStart(2, "0")}`,
      address: "12 Verification Street, Wuse 2, Abuja",
      createdAt: now,
      updatedAt: now,
    });
    createdUserIds.push(id);
    const headers = await createSessionHeaders(id, 20 + idx);
    return { id, email, headers };
  };

  try {
    const artisanHeaders = await createSessionHeaders(sampleArtisan.userId, 5);
    const adminHeaders = await createSessionHeaders(adminUser.id, 6);

    // Ensure artisan is online for tests
    await db
      .update(artisans)
      .set({ isOnline: true })
      .where(eq(artisans.id, sampleArtisan.id));

    // Create 6 isolated verified test customers
    const clients = await Promise.all([1, 2, 3, 4, 5, 6].map(createTempClient));

    // Pick a clean future date 20 days ahead so existing DB rows don't interfere
    const futureDateA = getFutureYmd(20);
    const futureDateB = getFutureYmd(21);
    const futureDateC = getFutureYmd(22);

    // =========================================================================
    // 1. THUNDERING HERD CONCURRENCY TEST (6 simultaneous requests, same slot)
    // =========================================================================
    console.log("1. Thundering Herd: 6 concurrent customers racing for same artisan & slot...");
    const herdResponses = await Promise.all(
      clients.map((c, idx) =>
        bookingsRoute.POST(
          new NextRequest("http://localhost:3000/api/v1/bookings", {
            method: "POST",
            headers: {
              ...c.headers,
              "Idempotency-Key": `herd_${runTag}_${idx}`,
            },
            body: JSON.stringify({
              artisanId: sampleArtisan.id,
              serviceTitle: `Herd Test Service #${idx}`,
              bookingMode: "scheduled",
              scheduledDate: futureDateA,
              scheduledTime: "10:00 AM",
              address: "12 Test Way, Abuja",
              agreedAmount: 1, // Deliberate price-tampering attempt!
            }),
          })
        )
      )
    );

    const herdPayloads = await Promise.all(
      herdResponses.map(async (r) => ({ status: r.status, body: await r.json() }))
    );
    const winners = herdPayloads.filter((p) => p.status === 201);
    const conflicts = herdPayloads.filter((p) => p.status === 409);

    assert(
      winners.length === 1,
      `Expected EXACTLY 1 winner in thundering herd, got ${winners.length}: ${JSON.stringify(herdPayloads)}`
    );
    assert(
      conflicts.length === 5,
      `Expected 5 conflicts (409), got ${conflicts.length}`
    );

    const winnerBooking = winners[0].body.data;
    createdBookingIds.push(winnerBooking.id);
    assert(
      winnerBooking.agreedAmount >= 5000 && winnerBooking.agreedAmount !== 1,
      `Price tampering FAILED to be blocked! Got agreedAmount=${winnerBooking.agreedAmount}`
    );
    assert(
      typeof winnerBooking.handshakePin === "string" &&
        /^\d{4}$/.test(winnerBooking.handshakePin),
      "Client should receive server-generated 4-digit handshakePin"
    );
    console.log(
      `   [PASS] Exactly 1/6 won (${winnerBooking.bookingCode}), 5/6 got 409, price tampering blocked (₦${winnerBooking.agreedAmount}).`
    );

    // =========================================================================
    // 2. AVAILABILITY API CHECK (Booked slot must show available: false)
    // =========================================================================
    console.log("2. Verifying GET /artisans/[id]/availability marks 10:00 AM booked...");
    const availRes = await availabilityRoute.GET(
      new NextRequest(
        `http://localhost:3000/api/v1/artisans/${sampleArtisan.id}/availability?date=${futureDateA}`
      ),
      { params: Promise.resolve({ id: sampleArtisan.id }) }
    );
    const availJson = await availRes.json();
    assert(availRes.status === 200, "Availability endpoint should return 200");
    const slot10am = availJson.data.slots.find(
      (s: { time: string }) => s.time === "10:00 AM"
    );
    assert(
      slot10am && slot10am.available === false && slot10am.reason === "booked",
      `Expected 10:00 AM to be marked booked, got ${JSON.stringify(slot10am)}`
    );
    console.log("   [PASS] Availability endpoint accurately reports 10:00 AM as booked.");

    // =========================================================================
    // 3. IDEMPOTENT RETRY TEST (4 concurrent identical requests with same key)
    // =========================================================================
    console.log("3. Testing concurrent idempotent retries (same Idempotency-Key)...");
    const idemKey = `idem_retry_${runTag}`;
    const retryResponses = await Promise.all(
      [1, 2, 3, 4].map(() =>
        bookingsRoute.POST(
          new NextRequest("http://localhost:3000/api/v1/bookings", {
            method: "POST",
            headers: {
              ...clients[1].headers,
              "Idempotency-Key": idemKey,
            },
            body: JSON.stringify({
              artisanId: sampleArtisan.id,
              serviceTitle: "Idempotent Plumbing Check",
              bookingMode: "scheduled",
              scheduledDate: futureDateB,
              scheduledTime: "1:00 PM",
              promoCode: "FIRSTFIX20",
            }),
          })
        )
      )
    );
    const retryBodies = await Promise.all(retryResponses.map((r) => r.json()));
    const retryIds = new Set(
      retryBodies.map((b) => b.data?.id).filter(Boolean)
    );
    assert(
      retryIds.size === 1,
      `Expected all retries to return 1 identical booking id, got: ${JSON.stringify(retryBodies)}`
    );
    const idemBookingId = [...retryIds][0] as string;
    createdBookingIds.push(idemBookingId);
    console.log(`   [PASS] 4 concurrent retries converged to 1 booking (${idemBookingId}).`);

    // =========================================================================
    // 4. SINGLE-USE PROMO CODE ENFORCEMENT & PAST DATE REJECTION
    // =========================================================================
    console.log("4. Testing duplicate promo redemption block & past date rejection...");
    const dupPromoRes = await bookingsRoute.POST(
      new NextRequest("http://localhost:3000/api/v1/bookings", {
        method: "POST",
        headers: clients[1].headers,
        body: JSON.stringify({
          artisanId: sampleArtisan.id,
          serviceTitle: "Second Promo Attempt",
          bookingMode: "scheduled",
          scheduledDate: futureDateB,
          scheduledTime: "4:00 PM",
          promoCode: "FIRSTFIX20",
        }),
      })
    );
    assert(
      dupPromoRes.status === 409,
      `Duplicate promo code should return 409, got ${dupPromoRes.status}`
    );

    const pastDateRes = await bookingsRoute.POST(
      new NextRequest("http://localhost:3000/api/v1/bookings", {
        method: "POST",
        headers: clients[2].headers,
        body: JSON.stringify({
          artisanId: sampleArtisan.id,
          serviceTitle: "Time Machine Job",
          bookingMode: "scheduled",
          scheduledDate: "2020-01-01",
          scheduledTime: "10:00 AM",
        }),
      })
    );
    assert(
      pastDateRes.status === 400,
      `Past scheduled date should return 400, got ${pastDateRes.status}`
    );
    console.log("   [PASS] Duplicate promo rejected (409) & past date rejected (400).");

    // =========================================================================
    // 5. OFFLINE ARTISAN EXPRESS BLOCK + ANTI-DOS CAP + STALE HOLD EXPIRY
    // =========================================================================
    console.log("5. Testing offline express block, anti-DoS pending cap & stale hold expiry...");
    await db
      .update(artisans)
      .set({ isOnline: false })
      .where(eq(artisans.id, sampleArtisan.id));

    const offlineExpressRes = await bookingsRoute.POST(
      new NextRequest("http://localhost:3000/api/v1/bookings", {
        method: "POST",
        headers: clients[2].headers,
        body: JSON.stringify({
          artisanId: sampleArtisan.id,
          serviceTitle: "Express While Offline",
          bookingMode: "express",
        }),
      })
    );
    assert(
      offlineExpressRes.status === 409,
      `Express booking on offline artisan expected 409, got ${offlineExpressRes.status}`
    );

    // Restore online for match & remaining tests
    await db
      .update(artisans)
      .set({ isOnline: true })
      .where(eq(artisans.id, sampleArtisan.id));

    // Verify match endpoint works
    const matchRes = await matchRoute.POST(
      new NextRequest("http://localhost:3000/api/v1/bookings/match", {
        method: "POST",
        headers: clients[2].headers,
        body: JSON.stringify({ trade: sampleArtisan.trade, mode: "express" }),
      })
    );
    assert(matchRes.status === 200, "POST /bookings/match should return 200");

    // Anti-DoS cap: clients[2] creates 2 pending bookings -> 3rd must return 429
    const dos1 = await bookingsRoute.POST(
      new NextRequest("http://localhost:3000/api/v1/bookings", {
        method: "POST",
        headers: clients[2].headers,
        body: JSON.stringify({
          artisanId: sampleArtisan.id,
          serviceTitle: "Pending Hold #1",
          bookingMode: "scheduled",
          scheduledDate: futureDateC,
          scheduledTime: "9:00 AM",
        }),
      })
    );
    assert(dos1.status === 201, `DoS hold #1 failed: ${dos1.status}`);
    const dos1Data = (await dos1.json()).data;
    createdBookingIds.push(dos1Data.id);

    const dos2 = await bookingsRoute.POST(
      new NextRequest("http://localhost:3000/api/v1/bookings", {
        method: "POST",
        headers: clients[2].headers,
        body: JSON.stringify({
          artisanId: sampleArtisan.id,
          serviceTitle: "Pending Hold #2",
          bookingMode: "scheduled",
          scheduledDate: futureDateC,
          scheduledTime: "1:00 PM",
        }),
      })
    );
    assert(dos2.status === 201, `DoS hold #2 failed: ${dos2.status}`);
    const dos2Data = (await dos2.json()).data;
    createdBookingIds.push(dos2Data.id);

    const dos3 = await bookingsRoute.POST(
      new NextRequest("http://localhost:3000/api/v1/bookings", {
        method: "POST",
        headers: clients[2].headers,
        body: JSON.stringify({
          artisanId: sampleArtisan.id,
          serviceTitle: "Pending Hold #3 (Blocked)",
          bookingMode: "scheduled",
          scheduledDate: futureDateC,
          scheduledTime: "4:00 PM",
        }),
      })
    );
    assert(
      dos3.status === 429,
      `3rd concurrent pending booking expected 429 TOO_MANY_PENDING_BOOKINGS, got ${dos3.status}`
    );

    // Backdate holdExpiresAt of dos1 into the past -> clients[3] should now take that exact 9:00 AM slot!
    await db
      .update(bookings)
      .set({ holdExpiresAt: new Date(Date.now() - 60_000) })
      .where(eq(bookings.id, dos1Data.id));

    const takeoverRes = await bookingsRoute.POST(
      new NextRequest("http://localhost:3000/api/v1/bookings", {
        method: "POST",
        headers: clients[3].headers,
        body: JSON.stringify({
          artisanId: sampleArtisan.id,
          serviceTitle: "Takeover After Expiry",
          bookingMode: "scheduled",
          scheduledDate: futureDateC,
          scheduledTime: "9:00 AM",
        }),
      })
    );
    assert(
      takeoverRes.status === 201,
      `Expired hold takeover expected 201, got ${takeoverRes.status}`
    );
    const takeoverData = (await takeoverRes.json()).data;
    createdBookingIds.push(takeoverData.id);
    const [expiredRow] = await db
      .select({ status: bookings.status })
      .from(bookings)
      .where(eq(bookings.id, dos1Data.id));
    assert(
      expiredRow?.status === "expired",
      `Stale hold should now be 'expired', got ${expiredRow?.status}`
    );
    console.log("   [PASS] Offline express blocked, DoS cap enforced (429), expired hold auto-released!");

    // =========================================================================
    // 6. CANCEL VS ACCEPT RACE CONDITION TEST
    // =========================================================================
    console.log("6. Testing concurrent Client Cancel vs Artisan Accept race...");
    const [raceCancelRes, raceAcceptRes] = await Promise.all([
      bookingsRoute.PATCH(
        new NextRequest("http://localhost:3000/api/v1/bookings", {
          method: "PATCH",
          headers: clients[3].headers,
          body: JSON.stringify({
            id: takeoverData.id,
            status: "cancelled",
            expectedVersion: takeoverData.version,
            cancellationReason: "Changed my mind",
          }),
        })
      ),
      bookingsRoute.PATCH(
        new NextRequest("http://localhost:3000/api/v1/bookings", {
          method: "PATCH",
          headers: artisanHeaders,
          body: JSON.stringify({
            id: takeoverData.id,
            status: "accepted",
            expectedVersion: takeoverData.version,
          }),
        })
      ),
    ]);
    const raceStatuses = [raceCancelRes.status, raceAcceptRes.status].sort();
    assert(
      raceStatuses[0] === 200 && raceStatuses[1] === 409,
      `Cancel-vs-Accept race expected [200, 409], got ${JSON.stringify(raceStatuses)}`
    );
    console.log("   [PASS] Cancel-vs-Accept serialized cleanly: 1 won (200), 1 rejected (409).");

    // =========================================================================
    // 7. STATE MACHINE + SERVER-SIDE HANDSHAKE PIN + COMPLETED JOBS COUNTER
    // =========================================================================
    console.log("7. Testing state machine guards, PIN redaction & server PIN verification...");
    const winnerClient = clients.find((c) => c.id === winnerBooking.clientId)!;

    // Artisan cannot jump pending -> completed
    const jumpRes = await bookingsRoute.PATCH(
      new NextRequest("http://localhost:3000/api/v1/bookings", {
        method: "PATCH",
        headers: artisanHeaders,
        body: JSON.stringify({ id: winnerBooking.id, status: "completed" }),
      })
    );
    assert(
      jumpRes.status === 409,
      `pending -> completed should return 409, got ${jumpRes.status}`
    );

    // Artisan sees handshakePin: null in GET /bookings
    const artGetRes = await bookingsRoute.GET(
      new NextRequest("http://localhost:3000/api/v1/bookings", {
        headers: artisanHeaders,
      })
    );
    const artGetJson = await artGetRes.json();
    const artViewBooking = artGetJson.data.find(
      (b: { id: string }) => b.id === winnerBooking.id
    );
    assert(
      artViewBooking && artViewBooking.handshakePin === null,
      "SECURITY: Artisan must NEVER see plaintext handshakePin!"
    );

    // Artisan accepts -> starts in_progress
    const acceptRes = await bookingsRoute.PATCH(
      new NextRequest("http://localhost:3000/api/v1/bookings", {
        method: "PATCH",
        headers: artisanHeaders,
        body: JSON.stringify({ id: winnerBooking.id, status: "accepted" }),
      })
    );
    assert(acceptRes.status === 200, "Artisan accept failed");

    const startRes = await bookingsRoute.PATCH(
      new NextRequest("http://localhost:3000/api/v1/bookings", {
        method: "PATCH",
        headers: artisanHeaders,
        body: JSON.stringify({ id: winnerBooking.id, status: "in_progress" }),
      })
    );
    assert(startRes.status === 200, "Artisan start work failed");

    // Client CANNOT cancel once work is in_progress
    const cancelInProgRes = await bookingsRoute.PATCH(
      new NextRequest("http://localhost:3000/api/v1/bookings", {
        method: "PATCH",
        headers: winnerClient.headers,
        body: JSON.stringify({ id: winnerBooking.id, status: "cancelled" }),
      })
    );
    assert(
      cancelInProgRes.status === 409,
      `Client cancel during in_progress expected 409, got ${cancelInProgRes.status}`
    );

    // Wrong PIN must be rejected with 403
    const wrongPin = winnerBooking.handshakePin === "0000" ? "9999" : "0000";
    const badPinRes = await verifyPinRoute.POST(
      new NextRequest(
        `http://localhost:3000/api/v1/bookings/${winnerBooking.id}/verify-pin`,
        {
          method: "POST",
          headers: artisanHeaders,
          body: JSON.stringify({ pin: wrongPin }),
        }
      ),
      { params: Promise.resolve({ id: winnerBooking.id }) }
    );
    assert(
      badPinRes.status === 403,
      `Wrong PIN expected 403, got ${badPinRes.status}`
    );

    // Correct PIN completes job & increments artisan completedJobs
    const goodPinRes = await verifyPinRoute.POST(
      new NextRequest(
        `http://localhost:3000/api/v1/bookings/${winnerBooking.id}/verify-pin`,
        {
          method: "POST",
          headers: artisanHeaders,
          body: JSON.stringify({ pin: winnerBooking.handshakePin }),
        }
      ),
      { params: Promise.resolve({ id: winnerBooking.id }) }
    );
    assert(
      goodPinRes.status === 200,
      `Valid PIN expected 200, got ${goodPinRes.status}`
    );
    const [artAfter] = await db
      .select({ completedJobs: artisans.completedJobs })
      .from(artisans)
      .where(eq(artisans.id, sampleArtisan.id));
    assert(
      artAfter.completedJobs === origCompletedJobs + 1,
      `Expected completedJobs=${origCompletedJobs + 1}, got ${artAfter.completedJobs}`
    );

    // Cannot cancel after completed
    const cancelAfterDoneRes = await bookingsRoute.PATCH(
      new NextRequest("http://localhost:3000/api/v1/bookings", {
        method: "PATCH",
        headers: winnerClient.headers,
        body: JSON.stringify({ id: winnerBooking.id, status: "cancelled" }),
      })
    );
    assert(
      cancelAfterDoneRes.status === 409,
      `Cancel after completed expected 409, got ${cancelAfterDoneRes.status}`
    );
    console.log("   [PASS] State machine, PIN redaction, PIN verification & completedJobs counter verified!");

    // =========================================================================
    // 8. PAYMENT IDEMPOTENCY, WEBHOOK NON-AUTO-ACCEPT, LATE WEBHOOK & DISPUTES
    // =========================================================================
    console.log("8. Testing payment idempotency, webhook safety, late-payment refund & dispute freeze...");
    // Initialize payment twice on idemBookingId -> must return same payment idempotently
    const pay1Res = await payInitRoute.POST(
      new NextRequest("http://localhost:3000/api/v1/payments/initialize", {
        method: "POST",
        headers: clients[1].headers,
        body: JSON.stringify({
          bookingId: idemBookingId,
          paymentMethod: "card",
        }),
      })
    );
    assert(pay1Res.status === 201, `Payment init #1 expected 201, got ${pay1Res.status}`);
    const pay1 = (await pay1Res.json()).data;
    createdPaymentIds.push(pay1.id);

    const pay2Res = await payInitRoute.POST(
      new NextRequest("http://localhost:3000/api/v1/payments/initialize", {
        method: "POST",
        headers: clients[1].headers,
        body: JSON.stringify({
          bookingId: idemBookingId,
          paymentMethod: "card",
        }),
      })
    );
    const pay2Json = await pay2Res.json();
    assert(
      pay2Res.status === 200 && pay2Json.data.id === pay1.id && pay2Json.idempotent === true,
      `Duplicate payment init should return existing checkout idempotently, got ${pay2Res.status} ${JSON.stringify(pay2Json)}`
    );

    // Send simulated admin charge.success webhook -> must set paymentStatus=escrowed WITHOUT auto-accepting booking!
    const whRes = await bachsWebhookRoute.POST(
      new NextRequest("http://localhost:3000/api/webhooks/bachs", {
        method: "POST",
        headers: {
          ...adminHeaders,
          "x-bachs-sandbox-simulate": "true",
        },
        body: JSON.stringify({
          event: "charge.success",
          data: {
            id: `tx_sim_${runTag}`,
            reference: pay1.reference,
            amount: pay1.amount,
            currency: "NGN",
            metadata: { bookingId: idemBookingId },
          },
        }),
      })
    );
    assert(whRes.status === 200, `Webhook failed: ${whRes.status}`);
    const [idemAfterWh] = await db
      .select()
      .from(bookings)
      .where(eq(bookings.id, idemBookingId));
    assert(
      idemAfterWh.paymentStatus === "escrowed" && idemAfterWh.status === "pending",
      `Webhook should set paymentStatus=escrowed while keeping status=pending! Got status=${idemAfterWh.status}, paymentStatus=${idemAfterWh.paymentStatus}`
    );

    // Accept booking, then open dispute -> escrow release MUST be blocked (409)
    await bookingsRoute.PATCH(
      new NextRequest("http://localhost:3000/api/v1/bookings", {
        method: "PATCH",
        headers: artisanHeaders,
        body: JSON.stringify({ id: idemBookingId, status: "accepted" }),
      })
    );
    const dspRes = await disputesRoute.POST(
      new NextRequest("http://localhost:3000/api/v1/disputes", {
        method: "POST",
        headers: clients[1].headers,
        body: JSON.stringify({
          bookingId: idemBookingId,
          reason: "Testing escrow freeze while disputed",
        }),
      })
    );
    assert(dspRes.status === 201, `Open dispute failed: ${dspRes.status}`);
    const dspData = (await dspRes.json()).data;
    createdDisputeIds.push(dspData.id);

    // Duplicate dispute must return 409
    const dupDspRes = await disputesRoute.POST(
      new NextRequest("http://localhost:3000/api/v1/disputes", {
        method: "POST",
        headers: clients[1].headers,
        body: JSON.stringify({
          bookingId: idemBookingId,
          reason: "Duplicate dispute spam",
        }),
      })
    );
    assert(
      dupDspRes.status === 409,
      `Duplicate dispute expected 409, got ${dupDspRes.status}`
    );

    // Attempting escrow release while disputed must return 409 OPEN_DISPUTE_BLOCKS_RELEASE
    const relBlockedRes = await payReleaseRoute.POST(
      new NextRequest("http://localhost:3000/api/v1/payments/release", {
        method: "POST",
        headers: clients[1].headers,
        body: JSON.stringify({ paymentId: pay1.id }),
      })
    );
    assert(
      relBlockedRes.status === 409,
      `Escrow release while disputed expected 409, got ${relBlockedRes.status}`
    );

    // Admin resolves dispute in client's favor -> booking cancelled & payment refunded
    const resolveRes = await disputesRoute.PATCH(
      new NextRequest("http://localhost:3000/api/v1/disputes", {
        method: "PATCH",
        headers: adminHeaders,
        body: JSON.stringify({
          id: dspData.id,
          status: "resolved",
          resolutionOutcome: "refund_client",
        }),
      })
    );
    assert(resolveRes.status === 200, "Admin dispute resolution failed");
    const [idemAfterResolve] = await db
      .select()
      .from(bookings)
      .where(eq(bookings.id, idemBookingId));
    assert(
      idemAfterResolve.status === "cancelled" &&
        idemAfterResolve.paymentStatus === "refunded",
      `Expected cancelled+refunded after refund_client resolution, got ${idemAfterResolve.status}/${idemAfterResolve.paymentStatus}`
    );

    // Late webhook test: initialize payment on dos2Data, cancel dos2Data, then send charge.success webhook!
    const latePayRes = await payInitRoute.POST(
      new NextRequest("http://localhost:3000/api/v1/payments/initialize", {
        method: "POST",
        headers: clients[2].headers,
        body: JSON.stringify({ bookingId: dos2Data.id, paymentMethod: "card" }),
      })
    );
    assert(latePayRes.status === 201, "Late pay init failed");
    const latePay = (await latePayRes.json()).data;
    createdPaymentIds.push(latePay.id);

    await bookingsRoute.PATCH(
      new NextRequest("http://localhost:3000/api/v1/bookings", {
        method: "PATCH",
        headers: clients[2].headers,
        body: JSON.stringify({ id: dos2Data.id, status: "cancelled" }),
      })
    );

    const lateWhRes = await bachsWebhookRoute.POST(
      new NextRequest("http://localhost:3000/api/webhooks/bachs", {
        method: "POST",
        headers: {
          ...adminHeaders,
          "x-bachs-sandbox-simulate": "true",
        },
        body: JSON.stringify({
          event: "charge.success",
          data: {
            id: `tx_late_${runTag}`,
            reference: latePay.reference,
            amount: latePay.amount,
            currency: "NGN",
            metadata: { bookingId: dos2Data.id },
          },
        }),
      })
    );
    const lateWhJson = await lateWhRes.json();
    assert(
      lateWhRes.status === 200 && lateWhJson.latePaymentRefunded === true,
      `Late webhook after cancel expected latePaymentRefunded=true, got ${JSON.stringify(lateWhJson)}`
    );
    const [dos2AfterWh] = await db
      .select()
      .from(bookings)
      .where(eq(bookings.id, dos2Data.id));
    assert(
      dos2AfterWh.status === "cancelled" &&
        dos2AfterWh.paymentStatus === "refunded",
      "Late webhook must NOT resurrect cancelled booking!"
    );

    console.log("   [PASS] Payment idempotency, webhook safety, late refund & dispute freeze verified!\n");
    console.log("ALL 8 BOOKING CONCURRENCY, SECURITY & EDGE-CASE SUITES PASSED!");
  } finally {
    // Thorough cleanup of all test records
    if (createdDisputeIds.length > 0) {
      await db.delete(disputes).where(inArray(disputes.id, createdDisputeIds));
    }
    if (createdPaymentIds.length > 0) {
      await db.delete(payments).where(inArray(payments.id, createdPaymentIds));
    }
    if (createdBookingIds.length > 0) {
      await db
        .delete(promoRedemptions)
        .where(inArray(promoRedemptions.bookingId, createdBookingIds));
      await db.delete(bookings).where(inArray(bookings.id, createdBookingIds));
    }
    if (createdUserIds.length > 0) {
      await db
        .delete(notifications)
        .where(
          and(
            gte(notifications.createdAt, testStartTime),
            inArray(notifications.recipientUserId, [
              ...createdUserIds,
              sampleArtisan.userId,
            ])
          )
        );
    }
    if (createdSessionIds.length > 0) {
      await db
        .delete(sessionTable)
        .where(inArray(sessionTable.id, createdSessionIds));
    }
    if (createdUserIds.length > 0) {
      await db.delete(userTable).where(inArray(userTable.id, createdUserIds));
    }
    await db
      .update(artisans)
      .set({ isOnline: origOnline, completedJobs: origCompletedJobs })
      .where(eq(artisans.id, sampleArtisan.id));

    try {
      await getTxPool().end();
    } catch {
      // ignore pool shutdown error
    }
  }
}

main().catch((err) => {
  console.error("Booking verification failed:", err);
  process.exit(1);
});
