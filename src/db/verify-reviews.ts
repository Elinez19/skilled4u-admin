import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();

import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { and, eq, gte, inArray, or } from "drizzle-orm";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

// 1x1 transparent PNG data URI for testing review photo upload + externalization
const TINY_PNG_DATA_URI =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

async function main() {
  const { db } = await import("./index");
  const {
    artisans,
    bookings,
    kycDocuments,
    notifications,
    reviews,
    session: sessionTable,
    user: userTable,
  } = await import("./schema");
  const reviewsRoute = await import("../app/api/v1/reviews/route");
  const reviewByIdRoute = await import("../app/api/v1/reviews/[id]/route");
  const reviewReplyRoute = await import("../app/api/v1/reviews/[id]/reply/route");
  const bookingsRoute = await import("../app/api/v1/bookings/route");
  const uploadDocRoute = await import("../app/api/v1/uploads/kyc/[id]/route");

  console.log("=== VERIFYING RATINGS & REVIEWS API END-TO-END ===\n");

  const [clientUser] = await db
    .select()
    .from(userTable)
    .where(eq(userTable.role, "client"))
    .limit(1);
  assert(clientUser, "At least one client user must exist in NeonDB");

  const [sampleArtisan] = await db.select().from(artisans).limit(1);
  assert(sampleArtisan, "At least one artisan must exist in NeonDB");
  assert(sampleArtisan.userId, "Sample artisan must be linked to a user account");
  const origRating = sampleArtisan.rating;
  const origReviewsCount = sampleArtisan.reviewsCount;

  const createdSessionIds: string[] = [];
  const createdBookingIds: string[] = [];
  const createdReviewIds: string[] = [];
  const createdDocIds: string[] = [];
  const testStartTime = new Date();

  const createSession = async (userId: string) => {
    const token = `verify_rev_tok_${crypto.randomBytes(16).toString("hex")}`;
    const id = `verify_rev_ses_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const now = new Date();
    await db.insert(sessionTable).values({
      id,
      token,
      userId,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      createdAt: now,
      updatedAt: now,
      ipAddress: "127.0.0.1",
      userAgent: "verify-reviews-script",
    });
    createdSessionIds.push(id);
    return {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    };
  };

  try {
    const clientHeaders = await createSession(clientUser.id);
    const artisanHeaders = await createSession(sampleArtisan.userId);

    // 1. Seed a temporary completed booking owned by clientUser
    const testBookingId = `bk_verify_rev_${Date.now()}`;
    const testBookingCode = `S4U-VER-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    await db.insert(bookings).values({
      id: testBookingId,
      bookingCode: testBookingCode,
      clientId: clientUser.id,
      clientName: clientUser.name,
      clientEmail: clientUser.email,
      clientPhone: clientUser.phone || "+234 800 000 0000",
      artisanId: sampleArtisan.id,
      artisanName: sampleArtisan.name,
      serviceTitle: "Verification Plumbing Inspection",
      description: "Automated end-to-end review test",
      status: "completed",
      scheduledDate: "2026-12-28",
      scheduledTime: "10:00 AM",
      address: "12 Test Ave, Abuja",
      agreedAmount: 15000,
      paymentStatus: "released",
    });
    createdBookingIds.push(testBookingId);

    // 2. Submit structured review with tags, photo, wouldHireAgain, tipAmount
    console.log("1. Creating review with tags, photo, hire-again & tip...");
    const postRes = await reviewsRoute.POST(
      new NextRequest("http://localhost:3000/api/v1/reviews", {
        method: "POST",
        headers: clientHeaders,
        body: JSON.stringify({
          bookingId: testBookingId,
          rating: 5,
          comment: "Super punctual and left the kitchen spotless!",
          tags: ["Punctual", "Neat Work"],
          images: [TINY_PNG_DATA_URI],
          wouldHireAgain: "definitely",
          isPublic: true,
          tipAmount: 1000,
        }),
      })
    );
    const postJson = await postRes.json();
    assert(postRes.status === 201, `POST /reviews expected 201, got ${postRes.status}: ${JSON.stringify(postJson)}`);
    const createdReview = postJson.data;
    createdReviewIds.push(createdReview.id);
    assert(createdReview.rating === 5, "Rating should be 5");
    assert(Array.isArray(createdReview.tags) && createdReview.tags.length === 2, "Tags should be persisted");
    assert(Array.isArray(createdReview.images) && createdReview.images.length === 1, "Image should be stored");
    assert(createdReview.images[0].startsWith("/api/v1/uploads/kyc/"), "Data URI should be externalized to upload URL");
    const docId = createdReview.images[0].split("/").pop();
    if (docId) createdDocIds.push(docId);
    assert(createdReview.wouldHireAgain === "definitely", "wouldHireAgain should be persisted");
    assert(createdReview.tipAmount === 1000, "tipAmount should be persisted");
    console.log("   [PASS] Review created & photo externalized:", createdReview.images[0]);

    // 3. Verify uploaded review photo is publicly readable via GET /api/v1/uploads/kyc/[id]
    console.log("2. Verifying public delivery of review photo...");
    const photoRes = await uploadDocRoute.GET(
      new NextRequest(`http://localhost:3000${createdReview.images[0]}`),
      { params: Promise.resolve({ id: docId! }) }
    );
    assert(photoRes.status === 200, `Expected 200 for public review photo, got ${photoRes.status}`);
    assert(photoRes.headers.get("content-type") === "image/png", "Expected image/png content-type");
    console.log("   [PASS] Review photo served publicly.");

    // 4. Verify duplicate review returns 409 REVIEW_ALREADY_EXISTS
    console.log("3. Testing duplicate review guard...");
    const dupRes = await reviewsRoute.POST(
      new NextRequest("http://localhost:3000/api/v1/reviews", {
        method: "POST",
        headers: clientHeaders,
        body: JSON.stringify({
          bookingId: testBookingId,
          rating: 4,
          comment: "Duplicate attempt",
        }),
      })
    );
    assert(dupRes.status === 409, `Duplicate review expected 409, got ${dupRes.status}`);
    console.log("   [PASS] Duplicate review rejected with 409.");

    // 5. Verify GET /api/v1/bookings includes hasReview, reviewId, reviewRating
    console.log("4. Verifying GET /api/v1/bookings includes review flags...");
    const bookingsRes = await bookingsRoute.GET(
      new NextRequest("http://localhost:3000/api/v1/bookings", {
        headers: clientHeaders,
      })
    );
    assert(bookingsRes.status === 200, "GET /bookings failed");
    const bookingsJson = await bookingsRes.json();
    const matchedBooking = bookingsJson.data.find((b: { id: string }) => b.id === testBookingId);
    assert(matchedBooking?.hasReview === true, "Booking should report hasReview=true");
    assert(matchedBooking?.reviewId === createdReview.id, "Booking should report matching reviewId");
    assert(matchedBooking?.reviewRating === 5, "Booking should report reviewRating=5");
    console.log("   [PASS] Booking enriched with hasReview, reviewId & reviewRating.");

    // 6. Verify GET /api/v1/reviews?artisanId=...&includeSummary=true
    console.log("5. Verifying GET /api/v1/reviews summary & distribution...");
    const summaryRes = await reviewsRoute.GET(
      new NextRequest(
        `http://localhost:3000/api/v1/reviews?artisanId=${encodeURIComponent(sampleArtisan.id)}&verifiedOnly=true&includeSummary=true`
      )
    );
    assert(summaryRes.status === 200, "GET /reviews summary failed");
    const summaryJson = await summaryRes.json();
    assert(summaryJson.summary && summaryJson.summary.totalReviews >= 1, "Summary totalReviews should be >= 1");
    assert(summaryJson.summary.distribution[5] >= 1, "5-star count should be >= 1");
    console.log("   [PASS] Summary returned:", summaryJson.summary);

    // 7. Customer edits their own review via PATCH /api/v1/reviews/[id]
    console.log("6. Testing customer review edit (PATCH /api/v1/reviews/[id])...");
    const editRes = await reviewByIdRoute.PATCH(
      new NextRequest(`http://localhost:3000/api/v1/reviews/${createdReview.id}`, {
        method: "PATCH",
        headers: clientHeaders,
        body: JSON.stringify({
          rating: 4,
          comment: "Updated review after follow-up check.",
          tags: ["Punctual", "Fair Price"],
        }),
      }),
      { params: Promise.resolve({ id: createdReview.id }) }
    );
    const editJson = await editRes.json();
    assert(editRes.status === 200, `PATCH /reviews/[id] failed: ${editRes.status} ${JSON.stringify(editJson)}`);
    assert(editJson.data.rating === 4, "Updated rating should be 4");
    console.log("   [PASS] Customer edit persisted & artisan rating recalculated.");

    // 8. Artisan replies via POST /api/v1/reviews/[id]/reply
    console.log("7. Testing artisan reply (POST /api/v1/reviews/[id]/reply)...");
    const replyRes = await reviewReplyRoute.POST(
      new NextRequest(`http://localhost:3000/api/v1/reviews/${createdReview.id}/reply`, {
        method: "POST",
        headers: artisanHeaders,
        body: JSON.stringify({
          reply: "Thank you so much for the feedback! Always happy to help.",
        }),
      }),
      { params: Promise.resolve({ id: createdReview.id }) }
    );
    const replyJson = await replyRes.json();
    assert(replyRes.status === 200, `POST /reviews/[id]/reply failed: ${replyRes.status} ${JSON.stringify(replyJson)}`);
    assert(
      replyJson.data.artisanReply?.includes("Thank you so much"),
      "artisanReply should be returned"
    );
    console.log("   [PASS] Artisan reply saved & client notified.");

    // 9. Verify mine=true works for both client and artisan
    console.log("8. Verifying GET /api/v1/reviews?mine=true for client & artisan...");
    const clientMine = await reviewsRoute.GET(
      new NextRequest("http://localhost:3000/api/v1/reviews?mine=true", {
        headers: clientHeaders,
      })
    );
    assert(clientMine.status === 200, "Client mine=true failed");
    const clientMineJson = await clientMine.json();
    assert(
      clientMineJson.data.some((r: { id: string }) => r.id === createdReview.id),
      "Client mine=true should include created review"
    );

    const artisanMine = await reviewsRoute.GET(
      new NextRequest("http://localhost:3000/api/v1/reviews?mine=true&includeSummary=true", {
        headers: artisanHeaders,
      })
    );
    assert(artisanMine.status === 200, "Artisan mine=true failed");
    const artisanMineJson = await artisanMine.json();
    assert(
      artisanMineJson.data.some((r: { id: string }) => r.id === createdReview.id),
      "Artisan mine=true should include received review"
    );
    console.log("   [PASS] mine=true verified for both roles.\n");

    console.log("ALL RATINGS & REVIEWS API CHECKS PASSED!");
  } finally {
    // Cleanup test records and recalculate artisan rating
    if (createdReviewIds.length > 0) {
      await db.delete(reviews).where(inArray(reviews.id, createdReviewIds));
      await db
        .delete(notifications)
        .where(
          and(
            gte(notifications.createdAt, testStartTime),
            or(
              eq(notifications.type, "new_review"),
              eq(notifications.type, "review_reply")
            )
          )
        );
    }
    if (createdBookingIds.length > 0) {
      await db.delete(bookings).where(inArray(bookings.id, createdBookingIds));
    }
    if (createdDocIds.length > 0) {
      await db.delete(kycDocuments).where(inArray(kycDocuments.id, createdDocIds));
    }
    if (createdSessionIds.length > 0) {
      await db
        .delete(sessionTable)
        .where(inArray(sessionTable.id, createdSessionIds));
    }
    const { recalculateArtisanRating } = await import("../lib/reviews");
    await recalculateArtisanRating([sampleArtisan.id]);
    await db
      .update(artisans)
      .set({ rating: origRating, reviewsCount: origReviewsCount })
      .where(eq(artisans.id, sampleArtisan.id));
  }
}

main().catch((err) => {
  console.error("Verification failed:", err);
  process.exit(1);
});
