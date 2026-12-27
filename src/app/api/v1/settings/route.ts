import crypto from "node:crypto";
import { NextRequest, NextResponse, connection } from "next/server";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { platformSettings } from "@/db/schema";
import { protectMutationApi } from "@/lib/arcjet";
import { recordAdminAudit } from "@/lib/audit";
import { requireAdmin } from "@/lib/auth-guard";
import {
  CORE_SETTING_KEYS,
  loadPlatformSettingsState,
  serializeSettingRow,
} from "@/lib/settings-service";

const policyGroupSchema = z.enum(["financials", "dispatch", "governance"]);
const policyStatusSchema = z.enum(["active", "pending"]);

const createPolicySchema = z.object({
  title: z.string().trim().min(2, "Policy title is required").max(160),
  keyCode: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .optional(),
  value: z.string().trim().min(1, "Configured value is required").max(200),
  description: z.string().trim().max(500).optional().default(""),
  category: policyGroupSchema.optional().default("governance"),
  status: policyStatusSchema.optional().default("active"),
});

const patchCoreRulesSchema = z.object({
  mode: z.literal("core_rules"),
  artisanSharePercent: z.coerce.number().int().min(1).max(99),
  platformFeePercent: z.coerce.number().int().min(1).max(99),
  dispatchRadiusKm: z.coerce.number().int().min(1).max(500),
  disputeWindowHours: z.coerce.number().int().min(1).max(720),
  supportEmail: z.string().trim().email("Valid support email is required"),
  supportPhone: z.string().trim().min(5, "Support hotline is required").max(40),
});

const patchSinglePolicySchema = z.object({
  mode: z.literal("policy").optional(),
  id: z.string().trim().min(1, "Policy id is required"),
  title: z.string().trim().min(2).max(160).optional(),
  keyCode: z.string().trim().min(2).max(80).optional(),
  value: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(500).optional(),
  category: policyGroupSchema.optional(),
  status: policyStatusSchema.optional(),
  resetToDefault: z.boolean().optional(),
});

function normalizeKeyCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/(^_|_$)/g, "");
}

export async function GET(req: NextRequest) {
  try {
    await connection();
  } catch {
    // Direct invocation outside Next.js request store
  }

  try {
    const adminGuard = await requireAdmin(req);
    if (!adminGuard.ok) return adminGuard.response;

    const state = await loadPlatformSettingsState();
    return NextResponse.json({
      data: state.policies,
      coreRules: state.coreRules,
    });
  } catch (error) {
    console.error("GET /api/v1/settings error:", error);
    return NextResponse.json(
      { error: "Failed to fetch platform settings" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const adminGuard = await requireAdmin(req);
    if (!adminGuard.ok) return adminGuard.response;

    const rawBody = await req.json().catch(() => ({}));
    const parsed = createPolicySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid policy payload" },
        { status: 400 }
      );
    }

    const { title, value, description, category, status } = parsed.data;
    const keyCode = normalizeKeyCode(parsed.data.keyCode || title);
    if (!keyCode) {
      return NextResponse.json(
        { error: "A valid alphanumeric policy key is required" },
        { status: 400 }
      );
    }

    const [existing] = await db
      .select({ id: platformSettings.id })
      .from(platformSettings)
      .where(eq(platformSettings.keyCode, keyCode))
      .limit(1);

    if (existing) {
      return NextResponse.json(
        { error: `A policy with key "${keyCode}" already exists` },
        { status: 409 }
      );
    }

    const id = `pol_${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date();
    const [created] = await db
      .insert(platformSettings)
      .values({
        id,
        keyCode,
        title,
        category,
        value,
        defaultValue: value,
        description:
          description ||
          `Configured ${category} rule for marketplace operations.`,
        status,
        isCore: false,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await recordAdminAudit({
      actorId: adminGuard.auth.user.id,
      actorEmail: adminGuard.auth.user.email,
      action: "update_settings",
      details: { operation: "create", keyCode, value },
    });

    return NextResponse.json(
      { data: serializeSettingRow(created) },
      { status: 201 }
    );
  } catch (error) {
    console.error("POST /api/v1/settings error:", error);
    return NextResponse.json(
      { error: "Failed to create platform setting" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const blocked = await protectMutationApi(req);
    if (blocked) return blocked;

    const adminGuard = await requireAdmin(req);
    if (!adminGuard.ok) return adminGuard.response;

    const rawBody = await req.json().catch(() => ({}));

    if (rawBody?.mode === "core_rules") {
      const parsed = patchCoreRulesSchema.safeParse(rawBody);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || "Invalid core rules" },
          { status: 400 }
        );
      }

      const {
        artisanSharePercent,
        platformFeePercent,
        dispatchRadiusKm,
        disputeWindowHours,
        supportEmail,
        supportPhone,
      } = parsed.data;

      if (artisanSharePercent + platformFeePercent !== 100) {
        return NextResponse.json(
          {
            error:
              "Artisan Earnings Share (%) and Platform Service Fee (%) must add up to 100%.",
          },
          { status: 400 }
        );
      }

      const now = new Date();
      const updates: Array<{ keyCode: string; value: string }> = [
        {
          keyCode: "ESCROW_COMMISSION_SPLIT",
          value: `${artisanSharePercent}% / ${platformFeePercent}%`,
        },
        {
          keyCode: "MAX_DISPATCH_RADIUS_KM",
          value: `${dispatchRadiusKm} km`,
        },
        {
          keyCode: "DISPUTE_HOLD_WINDOW",
          value: `${disputeWindowHours} Hours`,
        },
        {
          keyCode: "SUPPORT_EMAIL",
          value: supportEmail,
        },
        {
          keyCode: "SUPPORT_PHONE",
          value: supportPhone,
        },
      ];

      for (const item of updates) {
        await db
          .update(platformSettings)
          .set({ value: item.value, updatedAt: now })
          .where(eq(platformSettings.keyCode, item.keyCode));
      }

      await recordAdminAudit({
        actorId: adminGuard.auth.user.id,
        actorEmail: adminGuard.auth.user.email,
        action: "update_settings",
        details: {
          operation: "update_core_rules",
          artisanSharePercent,
          platformFeePercent,
          dispatchRadiusKm,
          disputeWindowHours,
        },
      });

      const refreshed = await loadPlatformSettingsState();
      return NextResponse.json({
        data: refreshed.policies,
        coreRules: refreshed.coreRules,
      });
    }

    const parsed = patchSinglePolicySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid policy update" },
        { status: 400 }
      );
    }

    const { id, title, keyCode, value, description, category, status, resetToDefault } =
      parsed.data;

    const [existing] = await db
      .select()
      .from(platformSettings)
      .where(eq(platformSettings.id, id))
      .limit(1);

    if (!existing) {
      return NextResponse.json(
        { error: "Policy setting not found" },
        { status: 404 }
      );
    }

    const updateValues: Partial<typeof platformSettings.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (resetToDefault) {
      updateValues.value = existing.defaultValue;
    } else {
      if (title !== undefined) updateValues.title = title;
      if (value !== undefined) updateValues.value = value;
      if (description !== undefined) updateValues.description = description;
      if (category !== undefined) updateValues.category = category;
      if (status !== undefined) updateValues.status = status;
      if (keyCode !== undefined && !existing.isCore) {
        const normalized = normalizeKeyCode(keyCode);
        if (normalized) updateValues.keyCode = normalized;
      }
    }

    const [updated] = await db
      .update(platformSettings)
      .set(updateValues)
      .where(eq(platformSettings.id, id))
      .returning();

    await recordAdminAudit({
      actorId: adminGuard.auth.user.id,
      actorEmail: adminGuard.auth.user.email,
      action: "update_settings",
      details: {
        operation: resetToDefault ? "reset_default" : "update_policy",
        id,
        keyCode: updated.keyCode,
        value: updated.value,
      },
    });

    const refreshed = await loadPlatformSettingsState();
    return NextResponse.json({
      data: serializeSettingRow(updated),
      coreRules: refreshed.coreRules,
    });
  } catch (error) {
    console.error("PATCH /api/v1/settings error:", error);
    return NextResponse.json(
      { error: "Failed to update platform setting" },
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
    const id = searchParams.get("id");
    const idsParam = searchParams.get("ids");
    const targetIds = idsParam
      ? idsParam
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : id
        ? [id]
        : [];

    if (targetIds.length === 0) {
      return NextResponse.json(
        { error: "Setting id or ids is required" },
        { status: 400 }
      );
    }

    const targets = await db
      .select()
      .from(platformSettings)
      .where(inArray(platformSettings.id, targetIds));

    const protectedCore = targets.filter(
      (t) => t.isCore || CORE_SETTING_KEYS.has(t.keyCode)
    );
    if (protectedCore.length > 0) {
      return NextResponse.json(
        {
          error: `Core marketplace policies (${protectedCore.map((p) => p.keyCode).join(", ")}) cannot be deleted. You can edit or reset them instead.`,
        },
        { status: 409 }
      );
    }

    const deletableIds = targets.map((t) => t.id);
    if (deletableIds.length > 0) {
      await db
        .delete(platformSettings)
        .where(inArray(platformSettings.id, deletableIds));

      await recordAdminAudit({
        actorId: adminGuard.auth.user.id,
        actorEmail: adminGuard.auth.user.email,
        action: "delete_settings",
        details: { deletedIds: deletableIds },
      });
    }

    return NextResponse.json({ success: true, deletedIds: deletableIds });
  } catch (error) {
    console.error("DELETE /api/v1/settings error:", error);
    return NextResponse.json(
      { error: "Failed to delete platform setting" },
      { status: 500 }
    );
  }
}
