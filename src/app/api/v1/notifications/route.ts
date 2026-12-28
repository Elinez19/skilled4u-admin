import { NextRequest, NextResponse, connection } from "next/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { requireAuth } from "@/lib/auth-guard";
import { db } from "@/db";
import { notifications } from "@/db/schema";

const markReadSchema = z.object({
  ids: z.array(z.string().trim().min(1)).optional(),
  markAll: z.boolean().optional(),
});

/**
 * GET /api/v1/notifications
 * Returns the authenticated user's persisted notifications + unread count
 * (used by both the Web Admin Console and the Customer/Artisan Mobile App).
 */
export async function GET(req: NextRequest) {
  try {
    await connection();
  } catch {
    // Direct invocation
  }

  try {
    const guard = await requireAuth(req);
    if (!guard.ok) return guard.response;

    const { searchParams } = new URL(req.url);
    const limitRaw = Number(searchParams.get("limit") || 40);
    const limit = Math.min(Math.max(Number.isFinite(limitRaw) ? limitRaw : 40, 1), 100);

    const rows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.recipientUserId, guard.auth.user.id))
      .orderBy(desc(notifications.createdAt))
      .limit(limit);

    const unreadCount = rows.filter((n) => !n.isRead).length;

    return NextResponse.json({
      data: {
        notifications: rows,
        unreadCount,
      },
    });
  } catch (error) {
    if (
      (error as { digest?: string })?.digest === "NEXT_PRERENDER_INTERRUPTED"
    ) {
      throw error;
    }
    console.error("GET /api/v1/notifications error:", error);
    return NextResponse.json(
      { error: "Failed to load notifications" },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/v1/notifications
 * Marks specific notification IDs or all notifications as read for the authenticated user.
 */
export async function PATCH(req: NextRequest) {
  try {
    const guard = await requireAuth(req);
    if (!guard.ok) return guard.response;

    const body = await req.json().catch(() => ({}));
    const parsed = markReadSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid notification read request" },
        { status: 400 }
      );
    }

    const now = new Date();
    if (parsed.data.markAll) {
      await db
        .update(notifications)
        .set({ isRead: true, readAt: now })
        .where(
          and(
            eq(notifications.recipientUserId, guard.auth.user.id),
            eq(notifications.isRead, false)
          )
        );
    } else if (parsed.data.ids && parsed.data.ids.length > 0) {
      await db
        .update(notifications)
        .set({ isRead: true, readAt: now })
        .where(
          and(
            eq(notifications.recipientUserId, guard.auth.user.id),
            inArray(notifications.id, parsed.data.ids)
          )
        );
    }

    return NextResponse.json({ data: { updated: true } });
  } catch (error) {
    console.error("PATCH /api/v1/notifications error:", error);
    return NextResponse.json(
      { error: "Failed to update notifications" },
      { status: 500 }
    );
  }
}
