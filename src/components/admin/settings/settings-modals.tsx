"use client";

import * as React from "react";
import { ShieldCheck, SlidersHorizontal } from "lucide-react";
import { AdminFormModal } from "@/components/admin/ui/admin-form-modal";
import {
  AdminSelectField,
  AdminTextareaField,
  AdminTextField,
} from "@/components/admin/ui/admin-form-controls";
import { POLICY_CATEGORY_OPTIONS, POLICY_STATUS_OPTIONS } from "./constants";
import type {
  GlobalMarketplaceParameters,
  PolicyGroup,
  PolicySettingItem,
  PolicyStatus,
} from "./types";

/* -------------------- 1. Single-Action Core Marketplace Rules Modal -------------------- */
export interface CoreRulesModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  values: GlobalMarketplaceParameters;
  saving?: boolean;
  onSave: (next: GlobalMarketplaceParameters) => Promise<boolean> | boolean | void;
}

export function CoreRulesModal(props: CoreRulesModalProps) {
  const key = props.open ? "core-rules-open" : "closed";
  return <CoreRulesModalInner key={key} {...props} />;
}

function CoreRulesModalInner({
  open,
  onOpenChange,
  values,
  saving = false,
  onSave,
}: CoreRulesModalProps) {
  const [form, setForm] = React.useState<GlobalMarketplaceParameters>(values);

  return (
    <AdminFormModal
      open={open}
      onOpenChange={onOpenChange}
      eyebrow="Platform Defaults"
      title="Edit Core Marketplace Rules"
      description="Configure the platform commission split, dispatch radius, dispute window, and support contact details."
      icon={<SlidersHorizontal className="h-5 w-5" />}
      submitLabel="Save Core Rules"
      saving={saving}
      size="lg"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await onSave(form);
        if (ok !== false) {
          onOpenChange(false);
        }
      }}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <AdminTextField
          label="Artisan Earnings Share (%)"
          type="number"
          min={1}
          max={99}
          value={form.artisanSharePercent}
          onChange={(e) =>
            setForm((prev) => ({ ...prev, artisanSharePercent: e.target.value }))
          }
          required
        />
        <AdminTextField
          label="Platform Service Fee (%)"
          type="number"
          min={1}
          max={99}
          value={form.platformFeePercent}
          onChange={(e) =>
            setForm((prev) => ({ ...prev, platformFeePercent: e.target.value }))
          }
          required
        />
        <AdminTextField
          label="Max Dispatch Radius (km)"
          type="number"
          min={1}
          value={form.dispatchRadiusKm}
          onChange={(e) =>
            setForm((prev) => ({ ...prev, dispatchRadiusKm: e.target.value }))
          }
          required
        />
        <AdminTextField
          label="Dispute Claim Window (Hours)"
          type="number"
          min={1}
          value={form.disputeWindowHours}
          onChange={(e) =>
            setForm((prev) => ({ ...prev, disputeWindowHours: e.target.value }))
          }
          required
        />
        <AdminTextField
          label="Support Email"
          type="email"
          value={form.supportEmail}
          onChange={(e) =>
            setForm((prev) => ({ ...prev, supportEmail: e.target.value }))
          }
          required
        />
        <AdminTextField
          label="Support Hotline"
          value={form.supportPhone}
          onChange={(e) =>
            setForm((prev) => ({ ...prev, supportPhone: e.target.value }))
          }
          required
        />
      </div>
    </AdminFormModal>
  );
}

/* -------------------- 2. Single-Action Governance Policy Modal -------------------- */
export interface PolicyFormModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing: PolicySettingItem | null;
  saving?: boolean;
  onSave: (
    data: {
      title: string;
      keyCode: string;
      value: string;
      description: string;
      category: PolicyGroup;
      status: PolicyStatus;
    },
    editingId: string | null
  ) => Promise<boolean> | boolean | void;
}

export function PolicyFormModal(props: PolicyFormModalProps) {
  const key = props.open ? `pol-${props.editing?.id ?? "new"}` : "closed";
  return <PolicyFormModalInner key={key} {...props} />;
}

function PolicyFormModalInner({
  open,
  onOpenChange,
  editing,
  saving = false,
  onSave,
}: PolicyFormModalProps) {
  const [title, setTitle] = React.useState(editing?.title ?? "");
  const [keyCode, setKeyCode] = React.useState(editing?.keyCode ?? "");
  const [value, setValue] = React.useState(editing?.value ?? "");
  const [description, setDescription] = React.useState(
    editing?.description ?? ""
  );
  const [category, setCategory] = React.useState<PolicyGroup>(
    editing?.category ?? "financials"
  );
  const [status, setStatus] = React.useState<PolicyStatus>(
    editing?.status ?? "active"
  );

  return (
    <AdminFormModal
      open={open}
      onOpenChange={onOpenChange}
      eyebrow="Governance Policies"
      title={editing ? "Edit Policy Rule" : "Add Policy Rule"}
      description="Define a single marketplace rule enforced across bookings, payouts, or KYC."
      icon={<ShieldCheck className="h-5 w-5" />}
      submitLabel={editing ? "Save Policy" : "Add Policy"}
      saving={saving}
      size="lg"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await onSave(
          {
            title: title.trim(),
            keyCode:
              keyCode.trim() ||
              title
                .trim()
                .toUpperCase()
                .replace(/[^A-Z0-9]+/g, "_"),
            value: value.trim(),
            description: description.trim(),
            category,
            status,
          },
          editing?.id ?? null
        );
        if (ok !== false) {
          onOpenChange(false);
        }
      }}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <AdminTextField
          label="Policy Title"
          placeholder="e.g. Express Dispatch Cap"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          required
        />
        <AdminTextField
          label="Config Key"
          placeholder="e.g. EXPRESS_DISPATCH_CAP"
          value={keyCode}
          onChange={(e) => setKeyCode(e.target.value)}
        />
        <AdminTextField
          label="Configured Value"
          placeholder="e.g. 15% Max"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          required
        />
        <AdminSelectField<PolicyGroup>
          label="Policy Category"
          options={POLICY_CATEGORY_OPTIONS}
          value={category}
          onChange={setCategory}
        />
      </div>

      <AdminSelectField<PolicyStatus>
        label="Enforcement Status"
        options={POLICY_STATUS_OPTIONS}
        value={status}
        onChange={setStatus}
      />

      <AdminTextareaField
        label="Description"
        placeholder="Explain how this rule applies to marketplace operations..."
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        rows={2}
      />
    </AdminFormModal>
  );
}
