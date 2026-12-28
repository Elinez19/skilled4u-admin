import crypto from "node:crypto";
import { NextRequest, NextResponse, connection } from "next/server";
import { and, desc, eq, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  artisans,
  bookings,
  chatConversations,
  supportTickets,
  user as userTable,
} from "@/db/schema";
import { protectMutationApi } from "@/lib/arcjet";
import { normalizeUserRole, requireAuth } from "@/lib/auth-guard";
import {
  ensureChatParticipant,
  hydrateConversationsForUser,
  listConversationsForUser,
  type ChatRole,
} from "@/lib/chat-realtime";

const createConversationSchema = z.object({
  type: z.enum(["booking", "direct", "support"]).default("direct"),
  bookingId: z.string().trim().min(1).optional(),
  supportTicketId: z.string().trim().min(1).optional(),
  artisanId: z.string().trim().min(1).optional(),
  artisanUserId: z.string().trim().min(1).optional(),
  targetUserId: z.string().trim().min(1).optional(),
  title: z.string().trim().max(160).optional(),
});

export async function GET(req: NextRequest) {
  try {
    await connection();
  } catch {
    // Ignore outside Next.js request store
  }

  try {
    const authGuard = await requireAuth(req);
    if (!authGuard.ok) return authGuard.response;

    const url = new URL(req.url);
    const typeParam = url.searchParams.get("type");
    const limitParam = Number(url.searchParams.get("limit") || 80);

    const result = await listConversationsForUser(authGuard.auth.user, {
      type: typeParam,
      limit: Number.isFinite(limitParam) ? limitParam : 80,
    });

    return NextResponse.json({
      data: result.conversations,
      totalUnreadCount: result.totalUnreadCount,
    });
  } catch (error) {
    console.error("GET /api/v1/chat/conversations error:", error);
    return NextResponse.json(
      { error: "Failed to load chat conversations" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const authGuard = await requireAuth(req);
    if (!authGuard.ok) return authGuard.response;

    const rawBody = await req.json().catch(() => ({}));
    const parsed = createConversationSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid chat payload" },
        { status: 400 }
      );
    }

    const caller = authGuard.auth.user;
    const callerRole: ChatRole = normalizeUserRole(caller.role);
    const input = parsed.data;
    const now = new Date();

    // ------------------------------------------------------------------
    // 1. SUPPORT CHAT (Client/Artisan <-> Skilled4U Admin Support)
    // ------------------------------------------------------------------
    if (input.type === "support") {
      let subjectUserId = caller.id;
      let subjectRole: ChatRole = callerRole;
      let title = input.title || "Skilled4U Live Support";
      let supportTicketId: string | null = null;

      if (input.supportTicketId) {
        const [ticket] = await db
          .select()
          .from(supportTickets)
          .where(eq(supportTickets.id, input.supportTicketId))
          .limit(1);
        if (ticket) {
          supportTicketId = ticket.id;
          title = `${ticket.ticketCode} · ${ticket.subject.slice(0, 80)}`;
          if (callerRole === "admin" && ticket.requesterUserId) {
            subjectUserId = ticket.requesterUserId;
            subjectRole =
              ticket.requesterRole === "Artisan Pro" ? "artisan" : "client";
          }
        }
      } else if (callerRole === "admin" && input.targetUserId) {
        const [targetUser] = await db
          .select()
          .from(userTable)
          .where(eq(userTable.id, input.targetUserId))
          .limit(1);
        if (!targetUser) {
          return NextResponse.json(
            { error: "Target user not found" },
            { status: 404 }
          );
        }
        subjectUserId = targetUser.id;
        subjectRole = normalizeUserRole(targetUser.role);
        title = input.title || `Support · ${targetUser.name}`;
      }

      const clientUserId = subjectRole === "client" ? subjectUserId : null;
      const artisanUserId = subjectRole === "artisan" ? subjectUserId : null;

      // Reuse existing open support thread for this ticket or user
      const existingQuery = supportTicketId
        ? eq(chatConversations.supportTicketId, supportTicketId)
        : and(
            eq(chatConversations.type, "support"),
            eq(chatConversations.status, "open"),
            subjectRole === "artisan"
              ? eq(chatConversations.artisanUserId, subjectUserId)
              : eq(chatConversations.clientUserId, subjectUserId)
          );

      const [existing] = await db
        .select()
        .from(chatConversations)
        .where(existingQuery)
        .orderBy(desc(chatConversations.lastMessageAt))
        .limit(1);

      if (existing) {
        await ensureChatParticipant({
          conversationId: existing.id,
          userId: caller.id,
          role: callerRole,
        });
        if (subjectUserId !== caller.id) {
          await ensureChatParticipant({
            conversationId: existing.id,
            userId: subjectUserId,
            role: subjectRole,
          });
        }
        const hydrated = await hydrateConversationsForUser(caller, [existing]);
        return NextResponse.json({ data: hydrated.conversations[0] });
      }

      const convId = `conv_${crypto.randomUUID().slice(0, 14)}`;
      const [created] = await db
        .insert(chatConversations)
        .values({
          id: convId,
          type: "support",
          status: "open",
          title,
          supportTicketId,
          clientUserId,
          artisanUserId,
          assignedAdminId: callerRole === "admin" ? caller.id : null,
          lastMessageAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      await ensureChatParticipant({
        conversationId: created.id,
        userId: subjectUserId,
        role: subjectRole,
      });

      if (callerRole === "admin") {
        await ensureChatParticipant({
          conversationId: created.id,
          userId: caller.id,
          role: "admin",
        });
      } else {
        // Pre-attach active admins so their unread count increments immediately
        const activeAdmins = await db
          .select({ id: userTable.id })
          .from(userTable)
          .where(eq(userTable.role, "admin"))
          .limit(12);
        await Promise.all(
          activeAdmins.map((adm) =>
            ensureChatParticipant({
              conversationId: created.id,
              userId: adm.id,
              role: "admin",
            })
          )
        );
      }

      const hydrated = await hydrateConversationsForUser(caller, [created]);
      return NextResponse.json(
        { data: hydrated.conversations[0] },
        { status: 201 }
      );
    }

    // ------------------------------------------------------------------
    // 2. BOOKING CHAT (Client <-> Artisan, Admin accessible)
    // ------------------------------------------------------------------
    if (input.type === "booking" && input.bookingId) {
      const [booking] = await db
        .select()
        .from(bookings)
        .where(eq(bookings.id, input.bookingId))
        .limit(1);

      if (!booking) {
        return NextResponse.json(
          { error: "Booking not found" },
          { status: 404 }
        );
      }

      // Resolve artisan user ID
      const [artisanRow] = await db
        .select()
        .from(artisans)
        .where(eq(artisans.id, booking.artisanId))
        .limit(1);

      let clientUserId = booking.clientId ?? null;
      if (!clientUserId && booking.clientEmail) {
        const [matchedClient] = await db
          .select({ id: userTable.id })
          .from(userTable)
          .where(eq(userTable.email, booking.clientEmail.toLowerCase()))
          .limit(1);
        clientUserId = matchedClient?.id ?? null;
      }

      const artisanUserId = artisanRow?.userId ?? null;

      // Verify caller belongs to this booking (or is admin)
      const isAuthorized =
        callerRole === "admin" ||
        (clientUserId && clientUserId === caller.id) ||
        (artisanUserId && artisanUserId === caller.id) ||
        booking.clientEmail.toLowerCase() === caller.email.toLowerCase();

      if (!isAuthorized) {
        return NextResponse.json(
          { error: "Forbidden: You are not part of this booking." },
          { status: 403 }
        );
      }

      const [existing] = await db
        .select()
        .from(chatConversations)
        .where(eq(chatConversations.bookingId, booking.id))
        .limit(1);

      if (existing) {
        await ensureChatParticipant({
          conversationId: existing.id,
          userId: caller.id,
          role: callerRole,
        });
        const hydrated = await hydrateConversationsForUser(caller, [existing]);
        return NextResponse.json({ data: hydrated.conversations[0] });
      }

      const convId = `conv_${crypto.randomUUID().slice(0, 14)}`;
      const [created] = await db
        .insert(chatConversations)
        .values({
          id: convId,
          type: "booking",
          status: "open",
          title: `${booking.bookingCode} · ${booking.serviceTitle}`,
          bookingId: booking.id,
          clientUserId: clientUserId ?? (callerRole === "client" ? caller.id : null),
          artisanUserId: artisanUserId ?? (callerRole === "artisan" ? caller.id : null),
          assignedAdminId: callerRole === "admin" ? caller.id : null,
          lastMessageAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      const participantSeeds: Array<{ userId: string; role: ChatRole }> = [];
      if (created.clientUserId) {
        participantSeeds.push({ userId: created.clientUserId, role: "client" });
      }
      if (created.artisanUserId) {
        participantSeeds.push({
          userId: created.artisanUserId,
          role: "artisan",
        });
      }
      if (callerRole === "admin") {
        participantSeeds.push({ userId: caller.id, role: "admin" });
      }

      await Promise.all(
        participantSeeds.map((p) =>
          ensureChatParticipant({
            conversationId: created.id,
            userId: p.userId,
            role: p.role,
          })
        )
      );

      const hydrated = await hydrateConversationsForUser(caller, [created]);
      return NextResponse.json(
        { data: hydrated.conversations[0] },
        { status: 201 }
      );
    }

    // ------------------------------------------------------------------
    // 3. DIRECT CHAT (Client <-> Artisan or Admin <-> User)
    // ------------------------------------------------------------------
    let clientUserId: string | null = callerRole === "client" ? caller.id : null;
    let artisanUserId: string | null =
      callerRole === "artisan" ? caller.id : null;
    let title = input.title || "Direct Chat";

    if (input.artisanId || input.artisanUserId) {
      const [art] = input.artisanId
        ? await db
            .select()
            .from(artisans)
            .where(
              or(
                eq(artisans.id, input.artisanId),
                eq(artisans.userId, input.artisanId)
              )
            )
            .limit(1)
        : await db
            .select()
            .from(artisans)
            .where(eq(artisans.userId, input.artisanUserId!))
            .limit(1);

      if (!art?.userId) {
        return NextResponse.json(
          {
            error:
              "This artisan does not have an active messaging account yet. Try Skilled4U Live Support instead.",
          },
          { status: 404 }
        );
      }

      artisanUserId = art.userId;
      title = input.title || `${art.name} · ${art.trade || "Artisan Pro"}`;
    } else if (input.targetUserId) {
      const [target] = await db
        .select()
        .from(userTable)
        .where(eq(userTable.id, input.targetUserId))
        .limit(1);
      if (!target) {
        return NextResponse.json(
          { error: "Target user not found" },
          { status: 404 }
        );
      }
      const targetRole = normalizeUserRole(target.role);
      if (targetRole === "artisan") {
        artisanUserId = target.id;
      } else if (targetRole === "client") {
        clientUserId = target.id;
      }
      title = input.title || `Chat with ${target.name}`;
    } else {
      return NextResponse.json(
        {
          error:
            "Provide bookingId, artisanId, targetUserId, or set type='support'.",
        },
        { status: 400 }
      );
    }

    if (clientUserId && artisanUserId && clientUserId === artisanUserId) {
      return NextResponse.json(
        { error: "You cannot start a direct chat with yourself." },
        { status: 400 }
      );
    }

    // Reuse existing open direct thread between the same pair
    if (clientUserId && artisanUserId) {
      const [existing] = await db
        .select()
        .from(chatConversations)
        .where(
          and(
            eq(chatConversations.type, "direct"),
            eq(chatConversations.status, "open"),
            eq(chatConversations.clientUserId, clientUserId),
            eq(chatConversations.artisanUserId, artisanUserId)
          )
        )
        .limit(1);

      if (existing) {
        await ensureChatParticipant({
          conversationId: existing.id,
          userId: caller.id,
          role: callerRole,
        });
        const hydrated = await hydrateConversationsForUser(caller, [existing]);
        return NextResponse.json({ data: hydrated.conversations[0] });
      }
    }

    const convId = `conv_${crypto.randomUUID().slice(0, 14)}`;
    const [created] = await db
      .insert(chatConversations)
      .values({
        id: convId,
        type: "direct",
        status: "open",
        title,
        clientUserId,
        artisanUserId,
        assignedAdminId: callerRole === "admin" ? caller.id : null,
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    const seeds: Array<{ userId: string; role: ChatRole }> = [
      { userId: caller.id, role: callerRole },
    ];
    if (clientUserId && clientUserId !== caller.id) {
      seeds.push({ userId: clientUserId, role: "client" });
    }
    if (artisanUserId && artisanUserId !== caller.id) {
      seeds.push({ userId: artisanUserId, role: "artisan" });
    }

    await Promise.all(
      seeds.map((s) =>
        ensureChatParticipant({
          conversationId: created.id,
          userId: s.userId,
          role: s.role,
        })
      )
    );

    const hydrated = await hydrateConversationsForUser(caller, [created]);
    return NextResponse.json(
      { data: hydrated.conversations[0] },
      { status: 201 }
    );
  } catch (error) {
    console.error("POST /api/v1/chat/conversations error:", error);
    return NextResponse.json(
      { error: "Failed to start conversation" },
      { status: 500 }
    );
  }
}
