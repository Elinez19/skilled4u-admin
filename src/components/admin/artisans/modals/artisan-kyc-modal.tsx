"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { AdminFormModal } from "@/components/admin/ui/admin-form-modal";
import {
  AdminCreatableSelectField,
  AdminSelectField,
  AdminTextareaField,
  AdminTextField,
} from "@/components/admin/ui/admin-form-controls";
import type { ArtisanRow } from "@/db/schema";
import {
  KYC_REJECTABLE_FIELDS,
  MAX_KYC_ATTEMPTS,
  evaluateBankNameMatch,
  resolveCanonicalKycStatus,
} from "@/lib/kyc-lifecycle";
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
  const canonical = artisan
    ? resolveCanonicalKycStatus(artisan)
    : "pending_review";
  const defaultOption: ArtisanKycStatus =
    canonical === "verified" ||
    canonical === "resubmission_required" ||
    canonical === "pending_review" ||
    canonical === "reverification_required" ||
    canonical === "permanently_rejected"
      ? canonical
      : "pending_review";

  return {
    kycStatus: defaultOption,
    ninNumber: artisan?.ninNumber || "",
    bankName: artisan?.bankName || "",
    bankAccountNumber: artisan?.bankAccountNumber || "",
    kycRejectionReason: artisan?.kycRejectionReason || "",
    kycRejectedFields: Array.isArray(artisan?.kycRejectedFields)
      ? artisan.kycRejectedFields
      : [],
    internalNotes: "",
  };
}

/**
 * Uber-grade Admin KYC Review Dossier Modal:
 * Inspects Live Selfie vs Government ID, NIN, NUBAN name-match, Guarantor, Trade Cert,
 * and allows approving, requesting itemized fixes, or declining.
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

  const bankMatch = evaluateBankNameMatch(
    artisan.name,
    artisan.bankAccountName || artisan.name
  );
  const needsReason =
    values.kycStatus === "resubmission_required" ||
    values.kycStatus === "reverification_required" ||
    values.kycStatus === "permanently_rejected" ||
    values.kycStatus === "rejected";

  const toggleRejectedField = (fieldKey: string) => {
    setValues((prev) => ({
      ...prev,
      kycRejectedFields: prev.kycRejectedFields.includes(fieldKey)
        ? prev.kycRejectedFields.filter((f) => f !== fieldKey)
        : [...prev.kycRejectedFields, fieldKey],
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await onSubmit(artisan.id, values);
    if (ok) {
      onOpenChange(false);
    }
  };

  const docs = [
    {
      label: `Live Selfie${artisan.kycSelfieSource ? ` (${artisan.kycSelfieSource})` : ""}`,
      url: artisan.kycSelfieUrl,
      warning: artisan.kycSelfieSource === "gallery" ? "Uploaded from gallery" : null,
    },
    {
      label: `Gov ID (${(artisan.kycIdType || "nin_slip").replaceAll("_", " ")})`,
      url: artisan.kycIdDocumentUrl,
      warning: null,
    },
    ...(artisan.kycIdBackUrl
      ? [{ label: "Gov ID (Back)", url: artisan.kycIdBackUrl, warning: null }]
      : []),
    ...(artisan.tradeCertificateUrl
      ? [
          {
            label: "Trade Certificate",
            url: artisan.tradeCertificateUrl,
            warning: null,
          },
        ]
      : []),
    ...(artisan.kycProofOfAddressUrl
      ? [
          {
            label: "Proof of Address",
            url: artisan.kycProofOfAddressUrl,
            warning: null,
          },
        ]
      : []),
  ];

  return (
    <AdminFormModal
      open={open}
      onOpenChange={onOpenChange}
      eyebrow={`Partner Verification Dossier · Attempt ${artisan.kycSubmissionCount || 1}/${MAX_KYC_ATTEMPTS}`}
      title={`Review KYC: ${artisan.name}`}
      description={`${artisan.trade || "Trade not set"} · ${artisan.city} · ${artisan.phone || "No phone"}`}
      icon={<ShieldCheck className="h-5 w-5" />}
      submitLabel={
        values.kycStatus === "verified"
          ? "Approve & Activate Artisan"
          : values.kycStatus === "resubmission_required" ||
              values.kycStatus === "rejected"
            ? "Request Fixes & Notify Artisan"
            : values.kycStatus === "permanently_rejected"
              ? "Permanently Decline"
              : values.kycStatus === "reverification_required"
                ? "Require Re-Verification"
                : "Save Review Status"
      }
      saving={saving}
      onSubmit={handleSubmit}
    >
      <div className="space-y-4">
        {/* 1. Uploaded Verification Documents Grid */}
        <div className="rounded-2xl border border-brand-100 bg-surface-pearl/70 p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wider text-brand-900">
              Submitted Identity Documents
            </span>
            <span className="text-[11px] font-semibold text-ink-secondary">
              {artisan.kycSubmittedAt
                ? `Submitted ${new Date(artisan.kycSubmittedAt).toLocaleDateString()}`
                : "Draft / Legacy"}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {docs.map((doc) => (
              <div
                key={doc.label}
                className="rounded-xl border border-brand-100 bg-white p-2 flex flex-col gap-1.5"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-bold text-brand-950 truncate">
                    {doc.label}
                  </span>
                  {doc.url ? (
                    <a
                      href={doc.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-brand-600 hover:text-brand-800 shrink-0"
                      title="Open full image"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  ) : null}
                </div>
                {doc.url ? (
                  <a
                    href={doc.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block overflow-hidden rounded-lg border border-surface-frost bg-slate-50 h-24"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={doc.url}
                      alt={doc.label}
                      className="h-full w-full object-cover"
                    />
                  </a>
                ) : (
                  <div className="h-24 rounded-lg border border-dashed border-amber-300 bg-amber-50/70 grid place-items-center text-[11px] font-semibold text-amber-800">
                    Not Uploaded
                  </div>
                )}
                {doc.warning ? (
                  <span className="text-[10px] font-bold text-amber-700">
                    ⚠ {doc.warning}
                  </span>
                ) : null}
              </div>
            ))}
          </div>
        </div>

        {/* 2. Guarantor & Safety Summary */}
        <div className="rounded-2xl border border-brand-100 bg-white p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <UserCheck className="h-4 w-4 text-brand-600 shrink-0" />
            <div>
              <span className="font-bold text-brand-950">Guarantor: </span>
              <span className="text-ink-secondary">
                {artisan.guarantorName
                  ? `${artisan.guarantorName} (${artisan.guarantorRelationship || "Contact"}) · ${artisan.guarantorPhone || "—"}`
                  : "Not provided"}
              </span>
            </div>
          </div>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
              bankMatch.status === "match"
                ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                : bankMatch.status === "mismatch"
                  ? "bg-rose-50 text-rose-700 border border-rose-200"
                  : "bg-amber-50 text-amber-700 border border-amber-200"
            }`}
          >
            {bankMatch.status === "match" ? (
              <CheckCircle2 className="h-3 w-3" />
            ) : (
              <AlertTriangle className="h-3 w-3" />
            )}
            {bankMatch.status === "match"
              ? "Bank Name Matches Legal Name"
              : bankMatch.status === "mismatch"
                ? "Bank Name Mismatch Warning"
                : "Verify Bank Account Name"}
          </span>
        </div>

        {/* 3. NIN & Bank Payout Fields */}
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
          label={`Bank Account Number (NUBAN) · Holder: ${artisan.bankAccountName || artisan.name}`}
          placeholder="10-digit account number"
          value={values.bankAccountNumber}
          onChange={(e) =>
            setValues((prev) => ({
              ...prev,
              bankAccountNumber: e.target.value,
            }))
          }
        />

        {/* 4. Moderation Decision & Itemized Rejection Feedback */}
        <div className="pt-3 border-t border-surface-frost space-y-4">
          <AdminSelectField<ArtisanKycStatus>
            label="Verification Decision"
            options={ARTISAN_KYC_OPTIONS}
            value={values.kycStatus}
            onChange={(st) =>
              setValues((prev) => ({ ...prev, kycStatus: st }))
            }
            hint="Approving immediately unlocks Go Online, customer discovery, bookings, and 90% escrow payouts — and notifies the artisan."
          />

          {needsReason && (
            <div className="space-y-3">
              <div>
                <p className="text-xs font-bold text-brand-950 mb-2">
                  Select Flagged Items (Artisan Will Be Guided to Fix Only These)
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {KYC_REJECTABLE_FIELDS.map((field) => {
                    const selected = values.kycRejectedFields.includes(
                      field.key
                    );
                    return (
                      <button
                        key={field.key}
                        type="button"
                        onClick={() => toggleRejectedField(field.key)}
                        className={`rounded-full px-3 py-1 text-[11px] font-bold border transition-colors cursor-pointer ${
                          selected
                            ? "bg-amber-100 border-amber-400 text-amber-950"
                            : "bg-white border-brand-100 text-ink-secondary hover:bg-brand-50"
                        }`}
                      >
                        {selected ? "✓ " : "+ "}
                        {field.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <AdminTextareaField
                label="Feedback Message (Sent to Artisan via Email & App)"
                placeholder="Explain clearly what needs to be fixed (e.g. Selfie is blurry — please take a well-lit live selfie matching your NIN photo)..."
                value={values.kycRejectionReason}
                onChange={(e) =>
                  setValues((prev) => ({
                    ...prev,
                    kycRejectionReason: e.target.value,
                  }))
                }
                rows={3}
              />
            </div>
          )}
        </div>
      </div>
    </AdminFormModal>
  );
}
