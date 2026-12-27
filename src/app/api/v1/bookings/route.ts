import crypto from "node:crypto";
import { NextRequest, NextResponse, connection } from "next/server";
import { desc, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { normalizeUserRole, requireAdmin, requireAuth } from "@/lib/auth-guard";
import { protectMutationApi } from "@/lib/arcjet";
import { db } from "@/db";
import { artisans, bookings, payments } from "@/db/schema";

const BOOKING_STATUSES = [
  "pending",
  "accepted",
  "in_progress",
  "completed",
  "cancelled",
  "disputed",
] as const;

const PAYMENT_STATUSES = [
  "unpaid",
  "escrowed",
  "released",
  "refunded",
] as const;

const createBookingSchema = z.object({
  clientId: z.string().trim().max(80).optional().nullable(),
  clientName: z.string().trim().min(1).max(120).optional(),
  clientEmail: z.string().trim().email().optional(),
  clientPhone: z.string().trim().max(32).optional(),
  artisanId: z.string().trim().min(1, "artisanId is required"),
  artisanName: z.string().trim().max(120).optional(),
  categoryId: z.string().trim().max(80).optional().nullable(),
  serviceTitle: z.string().trim().min(1, "serviceTitle is required").max(160),
  description: z.string().trim().max(2000).optional(),
  scheduledDate: z.string().trim().max(40).optional(),
  scheduledTime: z.string().trim().max(40).optional(),
  address: z.string().trim().max(240).optional(),
  agreedAmount: z.coerce
    .number()
    .int("agreedAmount must be a whole number")
    .positive("agreedAmount must be greater than zero")
    .max(50_000_000, "agreedAmount exceeds maximum allowed limit"),
});

const patchBookingSchema = z.object({
  id: z.string().trim().min(1, "Booking id is required"),
  status: z.enum(BOOKING_STATUSES).optional(),
  paymentStatus: z.enum(PAYMENT_STATUSES).optional(),
  clientId: z.string().trim().max(80).optional().nullable(),
  clientName: z.string().trim().min(1).max(120).optional(),
  clientEmail: z.string().trim().email().optional(),
  clientPhone: z.string().trim().max(32).optional(),
  address: z.string().trim().max(240).optional(),
  categoryId: z.string().trim().max(80).optional().nullable(),
  serviceTitle: z.string().trim().min(1).max(160).optional(),
  artisanId: z.string().trim().min(1).max(80).optional(),
  artisanName: z.string().trim().min(1).max(120).optional(),
  scheduledDate: z.string().trim().max(40).optional(),
  scheduledTime: z.string().trim().max(40).optional(),
  agreedAmount: z.coerce
    .number()
    .int("agreedAmount must be a whole number")
    .positive("agreedAmount must be greater than zero")
    .max(50_000_000)
    .optional(),
});

const CLIENT_ALLOWED_STATUSES = new Set(["cancelled", "completed", "disputed"]);
const ARTISAN_ALLOWED_STATUSES = new Set([
  "accepted",
  "in_progress",
  "completed",
  "cancelled",
]);

export async function GET(req: NextRequest) {
  try {
    await connection();
  } catch {
    // Direct invocation outside Next.js request store
  }

  try {
    const guard = await requireAuth(req);
    if (!guard.ok) return guard.response;

    const { user } = guard.auth;
    const role = normalizeUserRole(user.role);

    if (role === "admin") {
      const rows = await db
        .select()
        .from(bookings)
        .orderBy(desc(bookings.createdAt));
      return NextResponse.json({ data: rows });
    }

    if (role === "artisan") {
      const [artisanProfile] = await db
        .select({ id: artisans.id })
        .from(artisans)
        .where(
          or(eq(artisans.userId, user.id), eq(artisans.email, user.email))
        )
        .limit(1);

      if (!artisanProfile) {
        return NextResponse.json({ data: [] });
      }

      const rows = await db
        .select()
        .from(bookings)
        .where(eq(bookings.artisanId, artisanProfile.id))
        .orderBy(desc(bookings.createdAt));
      return NextResponse.json({ data: rows });
    }

    const rows = await db
      .select()
      .from(bookings)
      .where(
        or(
          eq(bookings.clientId, user.id),
          eq(bookings.clientEmail, user.email)
        )
      )
      .orderBy(desc(bookings.createdAt));

    return NextResponse.json({ data: rows });
  } catch (error) {
    if (
      (error as { digest?: string })?.digest === "NEXT_PRERENDER_INTERRUPTED"
    ) {
      throw error;
    }
    console.error("GET /api/v1/bookings error:", error);
    return NextResponse.json(
      { error: "Failed to fetch bookings" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const guard = await requireAuth(req);
    if (!guard.ok) return guard.response;

    const rawBody = await req.json().catch(() => ({}));
    const parsed = createBookingSchema.safeParse(rawBody);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message || "Invalid booking request data",
          code: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const {
      clientId,
      clientName,
      clientEmail,
      clientPhone,
      artisanId,
      artisanName,
      categoryId,
      serviceTitle,
      description,
      scheduledDate,
      scheduledTime,
      address,
      agreedAmount,
    } = parsed.data;

    const isAdmin = normalizeUserRole(guard.auth.user.role) === "admin";
    const resolvedClientName = clientName || guard.auth.user.name;
    const resolvedClientEmail =
      isAdmin && clientEmail ? clientEmail : guard.auth.user.email;
    const resolvedClientId = isAdmin
      ? clientId || null
      : guard.auth.user.id;

    const id = `bk_${crypto.randomUUID()}`;
    const bookingCode = `S4U-${new Date().getFullYear()}-${crypto
      .randomBytes(3)
      .toString("hex")
      .toUpperCase()}`;

    const [created] = await db
      .insert(bookings)
      .values({
        id,
        bookingCode,
        clientId: resolvedClientId,
        clientName: resolvedClientName,
        clientEmail: resolvedClientEmail,
        clientPhone:
          clientPhone || guard.auth.user.phone || "+234 800 000 0000",
        artisanId,
        artisanName: artisanName || "Skilled4U Pro",
        categoryId: categoryId || null,
        serviceTitle,
        description: description || serviceTitle,
        status: "pending",
        scheduledDate: scheduledDate || new Date().toISOString().split("T")[0],
        scheduledTime: scheduledTime || "10:00 AM",
        address: address || guard.auth.user.address || "Abuja (Wuse II)",
        agreedAmount,
        paymentStatus: "unpaid",
      })
      .returning();

    return NextResponse.json({ data: created }, { status: 201 });
  } catch (error) {
    console.error("POST /api/v1/bookings error:", error);
    return NextResponse.json(
      { error: "Failed to create booking" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const guard = await requireAuth(req);
    if (!guard.ok) return guard.response;

    const rawBody = await req.json().catch(() => ({}));
    const parsed = patchBookingSchema.safeParse(rawBody);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message || "Invalid booking update payload",
          code: "VALIDATION_ERROR",
        },
        { status: 400 }
      );
    }

    const {
      id,
      status,
      paymentStatus,
      clientId,
      clientName,
      clientEmail,
      clientPhone,
      address,
      categoryId,
      serviceTitle,
      artisanId,
      artisanName,
      scheduledDate,
      scheduledTime,
      agreedAmount,
    } = parsed.data;

    const [existingBooking] = await db
      .select()
      .from(bookings)
      .where(eq(bookings.id, id))
      .limit(1);

    if (!existingBooking) {
      return NextResponse.json({ error: "Booking not found" }, { status: 404 });
    }

    const caller = guard.auth.user;
    const callerRole = normalizeUserRole(caller.role);
    const isAdmin = callerRole === "admin";
    const isBookingClient =
      existingBooking.clientId === caller.id ||
      existingBooking.clientEmail.toLowerCase() === caller.email.toLowerCase();

    let isAssignedArtisan = false;
    if (callerRole === "artisan") {
      const [artisanProfile] = await db
        .select({ id: artisans.id })
        .from(artisans)
        .where(
          or(eq(artisans.userId, caller.id), eq(artisans.email, caller.email))
        )
        .limit(1);
      isAssignedArtisan = Boolean(
        artisanProfile && existingBooking.artisanId === artisanProfile.id
      );
    }

    if (!isAdmin && !isBookingClient && !isAssignedArtisan) {
      return NextResponse.json(
        {
          error:
            "Forbidden: You do not have permission to modify this booking.",
          code: "FORBIDDEN",
        },
        { status: 403 }
      );
    }

    if (status && !isAdmin) {
      const allowedForCaller =
        (isBookingClient && CLIENT_ALLOWED_STATUSES.has(status)) ||
        (isAssignedArtisan && ARTISAN_ALLOWED_STATUSES.has(status));

      if (!allowedForCaller) {
        return NextResponse.json(
          {
            error: `Forbidden: Your account role cannot transition this booking to "${status}".`,
            code: "FORBIDDEN_STATUS_TRANSITION",
          },
          { status: 403 }
        );
      }
    }

    const updateData: Partial<typeof bookings.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (status) updateData.status = status;

    // Only Admins may directly mutate paymentStatus or dispatch fields on a booking
    if (isAdmin) {
      if (paymentStatus) updateData.paymentStatus = paymentStatus;
      if (clientId !== undefined) updateData.clientId = clientId || null;
      if (clientName !== undefined) updateData.clientName = clientName;
      if (clientEmail !== undefined) updateData.clientEmail = clientEmail;
      if (clientPhone !== undefined) updateData.clientPhone = clientPhone;
      if (address !== undefined) updateData.address = address;
      if (categoryId !== undefined) updateData.categoryId = categoryId || null;
      if (serviceTitle !== undefined) updateData.serviceTitle = serviceTitle;
      if (artisanId !== undefined) updateData.artisanId = artisanId;
      if (artisanName !== undefined) updateData.artisanName = artisanName;
      if (scheduledDate !== undefined) updateData.scheduledDate = scheduledDate;
      if (scheduledTime !== undefined) updateData.scheduledTime = scheduledTime;
      if (agreedAmount !== undefined) updateData.agreedAmount = agreedAmount;
    }

    const [updated] = await db
      .update(bookings)
      .set(updateData)
      .where(eq(bookings.id, id))
      .returning();

    return NextResponse.json({ data: updated });
  } catch (error) {
    console.error("PATCH /api/v1/bookings error:", error);
    return NextResponse.json(
      { error: "Failed to update booking" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const adminGuard = await requireAdmin(req);
    if (!adminGuard.ok) return adminGuard.response;

    const { searchParams } = new URL(req.url);
    const singleId = searchParams.get("id")?.trim();
    const multiIds = searchParams
      .get("ids")
      ?.split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const targetIds = multiIds && multiIds.length > 0 ? multiIds : singleId ? [singleId] : [];
    if (targetIds.length === 0) {
      return NextResponse.json(
        { error: "Booking id or ids query parameter is required" },
        { status: 400 }
      );
    }

    // Prevent deleting bookings that have linked payment records to preserve financial audit trail
    const linkedPayments = await db
      .select({ bookingId: payments.bookingId })
      .from(payments)
      .where(inArray(payments.bookingId, targetIds))
      .limit(1);

    if (linkedPayments.length > 0) {
      return NextResponse.json(
        {
          error:
            "Cannot delete booking(s) with linked payment or escrow records. Cancel the booking instead.",
          code: "BOOKING_HAS_PAYMENTS",
        },
        { status: 409 }
      );
    }

    const deleted = await db
      .delete(bookings)
      .where(inArray(bookings.id, targetIds))
      .returning({ id: bookings.id });

    if (deleted.length === 0) {
      return NextResponse.json(
        { error: "No matching booking found to delete" },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      deletedIds: deleted.map((d) => d.id),
    });
  } catch (error) {
    console.error("DELETE /api/v1/bookings error:", error);
    return NextResponse.json(
      { error: "Failed to delete booking" },
      { status: 500 }
    );
  }
}
