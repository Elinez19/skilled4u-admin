"use client";

import * as React from "react";
import { ShieldCheck } from "lucide-react";
import { AdminFormModal } from "@/components/admin/ui/admin-form-modal";
import {
  AdminCreatableSelectField,
  AdminSelectField,
  AdminTextareaField,
  AdminTextField,
} from "@/components/admin/ui/admin-form-controls";
import type { ArtisanRow } from "@/db/schema";
import { ARTISAN_KYC_OPTIONS } from "../constants";
import type { ArtisanKycReviewValues, ArtisanKycStatus } from "../types";

export interface ArtisanKycModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  artisan: ArtisanRow | null;
  bankOptions: string[];
  saving: boolean;
  onSubmit: (
    artisanId: string,
    values: ArtisanKycReviewValues
  ) => Promise<boolean>;
}

function buildInitialKyc(artisan: ArtisanRow | null): ArtisanKycReviewValues {
  return {
    kycStatus: (artisan?.kycStatus as ArtisanKycStatus) || "pending",
    ninNumber: artisan?.ninNumber || "",
    bankName: artisan?.bankName || "",
    bankAccountNumber: artisan?.bankAccountNumber || "",
    kycRejectionReason: artisan?.kycRejectionReason || "",
  };
}

/**
 * Single-Action Modal: Review & Verify Artisan KYC + Payout Bank Account
 */
export function ArtisanKycModal(props: ArtisanKycModalProps) {
  const formKey =
    props.open && props.artisan ? `kyc-${props.artisan.id}` : "closed";
  return <ArtisanKycModalInner key={formKey} {...props} />;
}

function ArtisanKycModalInner({
  open,
  onOpenChange,
  artisan,
  bankOptions,
  saving,
  onSubmit,
}: ArtisanKycModalProps) {
  const [values, setValues] = React.useState<ArtisanKycReviewValues>(() =>
    buildInitialKyc(artisan)
  );

  const bankSelectOptions = React.useMemo(
    () => bankOptions.map((b) => ({ id: b, label: b })),
    [bankOptions]
  );

  if (!artisan) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await onSubmit(artisan.id, values);
    if (ok) {
      onOpenChange(false);
    }
  };

  return (
    <AdminFormModal
      open={open}
      onOpenChange={onOpenChange}
      eyebrow="Identity & Payout Verification"
      title={`Review KYC: ${artisan.name}`}
      description="Inspect or update NIN and bank payout details, then select a verification status."
      icon={<ShieldCheck className="h-5 w-5" />}
      submitLabel={
        values.kycStatus === "verified"
          ? "Approve & Verify Artisan"
          : values.kycStatus === "rejected"
            ? "Reject KYC"
            : "Save as Pending"
      }
      saving={saving}
      onSubmit={handleSubmit}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <AdminTextField
            label="National ID (NIN)"
            placeholder="11-digit NIN"
            value={values.ninNumber}
            onChange={(e) =>
              setValues((prev) => ({ ...prev, ninNumber: e.target.value }))
            }
            hint="Masked automatically if your role has limited KYC visibility."
          />
          <AdminCreatableSelectField
            label="Payout Bank Name"
            options={bankSelectOptions}
            value={values.bankName}
            onChange={(bankName) =>
              setValues((prev) => ({ ...prev, bankName }))
            }
            placeholder="Select payout bank..."
            customOptionLabel="+ Enter another bank..."
            customInputPlaceholder="Enter bank name"
          />
        </div>

        <AdminTextField
          label="Bank Account Number (NUBAN)"
          placeholder="10-digit account number"
          value={values.bankAccountNumber}
          onChange={(e) =>
            setValues((prev) => ({
              ...prev,
              bankAccountNumber: e.target.value,
            }))
          }
        />

        <div className="pt-3 border-t border-surface-frost space-y-4">
          <AdminSelectField<ArtisanKycStatus>
            label="Verification Status"
            options={ARTISAN_KYC_OPTIONS}
            value={values.kycStatus}
            onChange={(st) =>
              setValues((prev) => ({ ...prev, kycStatus: st }))
            }
            hint="Only Verified artisans can receive bookings and escrow payouts."
          />

          {values.kycStatus === "rejected" && (
            <AdminTextareaField
              label="Rejection Reason (Sent to Artisan)"
              placeholder="Explain what needs to be re-submitted (e.g. blurry ID document or bank name mismatch)..."
              value={values.kycRejectionReason}
              onChange={(e) =>
                setValues((prev) => ({
                  ...prev,
                  kycRejectionReason: e.target.value,
                }))
              }
              rows={3}
            />
          )}
        </div>
      </div>
    </AdminFormModal>
  );
}
