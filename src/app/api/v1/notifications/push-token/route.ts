import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { requireAuth } from "@/lib/auth-guard";
import { db } from "@/db";
import { pushTokens } from "@/db/schema";

const registerPushTokenSchema = z.object({
  token: z.string().trim().min(10).max(255),
  platform: z.enum(["ios", "android", "web", "unknown"]).optional().default("unknown"),
  deviceId: z.string().trim().max(128).optional(),
});

/**
 * POST /api/v1/notifications/push-token
 * Registers or refreshes an Expo push token for the authenticated mobile user.
 */
export async function POST(req: NextRequest) {
  try {
    const guard = await requireAuth(req);
    if (!guard.ok) return guard.response;

    const body = await req.json().catch(() => ({}));
    const parsed = registerPushTokenSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid push token" },
        { status: 400 }
      );
    }

    const now = new Date();
    const [existing] = await db
      .select()
      .from(pushTokens)
      .where(eq(pushTokens.token, parsed.data.token))
      .limit(1);

    if (existing) {
      const [updated] = await db
        .update(pushTokens)
        .set({
          userId: guard.auth.user.id,
          platform: parsed.data.platform,
          deviceId: parsed.data.deviceId || existing.deviceId,
          lastActiveAt: now,
        })
        .where(eq(pushTokens.id, existing.id))
        .returning();
      return NextResponse.json({ data: updated });
    }

    const [created] = await db
      .insert(pushTokens)
      .values({
        id: `ptk_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`,
        userId: guard.auth.user.id,
        token: parsed.data.token,
        platform: parsed.data.platform,
        deviceId: parsed.data.deviceId || null,
        lastActiveAt: now,
      })
      .returning();

    return NextResponse.json({ data: created }, { status: 201 });
  } catch (error) {
    console.error("POST /api/v1/notifications/push-token error:", error);
    return NextResponse.json(
      { error: "Failed to register push token" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const guard = await requireAuth(req);
    if (!guard.ok) return guard.response;

    const { searchParams } = new URL(req.url);
    const token = searchParams.get("token")?.trim();

    if (token) {
      await db
        .delete(pushTokens)
        .where(
          and(
            eq(pushTokens.userId, guard.auth.user.id),
            eq(pushTokens.token, token)
          )
        );
    } else {
      await db
        .delete(pushTokens)
        .where(eq(pushTokens.userId, guard.auth.user.id));
    }

    return NextResponse.json({ data: { removed: true } });
  } catch (error) {
    console.error("DELETE /api/v1/notifications/push-token error:", error);
    return NextResponse.json(
      { error: "Failed to remove push token" },
      { status: 500 }
    );
  }
}
