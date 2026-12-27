"use client";

import * as React from "react";
import { Headset, Scale, Star } from "lucide-react";
import { AdminFormModal } from "@/components/admin/ui/admin-form-modal";
import {
  AdminCreatableSelectField,
  AdminSelectField,
  AdminTextareaField,
  AdminTextField,
} from "@/components/admin/ui/admin-form-controls";
import type { DisputeItem, DisputeStatus } from "@/components/admin/disputes/types";
import type {
  RatingString,
  ReviewModerationStatus,
  ReviewRecord,
} from "@/components/admin/reviews/types";
import type {
  RequesterRole,
  SupportTicket,
  TicketPriority,
  TicketStatus,
} from "./types";

export interface SupportBookingRef {
  id: string;
  bookingCode: string;
  clientName: string;
  artisanName: string;
  serviceTitle: string;
  agreedAmount: number;
}

const ROLE_OPTIONS = [
  { id: "Client" as RequesterRole, label: "Customer" },
  { id: "Artisan Pro" as RequesterRole, label: "Artisan" },
] as const;

const PRIORITY_OPTIONS = [
  { id: "Normal" as TicketPriority, label: "Normal Priority" },
  { id: "High" as TicketPriority, label: "High Priority" },
] as const;

const TICKET_STATUS_OPTIONS = [
  { id: "pending" as TicketStatus, label: "Open / Pending" },
  { id: "in_progress" as TicketStatus, label: "In Progress" },
  { id: "completed" as TicketStatus, label: "Resolved" },
] as const;

const DISPUTE_STATUS_OPTIONS = [
  { id: "disputed" as DisputeStatus, label: "Disputed (Under Review)" },
  { id: "held" as DisputeStatus, label: "Escrow Frozen" },
  { id: "resolved" as DisputeStatus, label: "Resolved" },
] as const;

const RATING_OPTIONS = [
  { id: "5" as RatingString, label: "5 Stars — Excellent" },
  { id: "4" as RatingString, label: "4 Stars — Good" },
  { id: "3" as RatingString, label: "3 Stars — Fair" },
  { id: "2" as RatingString, label: "2 Stars — Poor" },
  { id: "1" as RatingString, label: "1 Star — Unsatisfactory" },
] as const;

const REVIEW_STATUS_OPTIONS = [
  { id: "verified" as ReviewModerationStatus, label: "Verified & Published" },
  { id: "pending" as ReviewModerationStatus, label: "Pending Moderation" },
  { id: "rejected" as ReviewModerationStatus, label: "Hidden / Flagged" },
] as const;

/* -------------------- 1. Ticket Single-Action Modal -------------------- */
export interface TicketModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing: SupportTicket | null;
  cityOptions: string[];
  saving?: boolean;
  onSave: (
    data: Omit<SupportTicket, "id" | "ticketCode" | "updatedAt">,
    editingId: string | null
  ) => Promise<boolean> | boolean | void;
}

export function TicketFormModal(props: TicketModalProps) {
  const key = props.open ? `tk-${props.editing?.id ?? "new"}` : "closed";
  return <TicketFormModalInner key={key} {...props} />;
}

function TicketFormModalInner({
  open,
  onOpenChange,
  editing,
  cityOptions,
  saving = false,
  onSave,
}: TicketModalProps) {
  const [requesterName, setRequesterName] = React.useState(
    editing?.requesterName ?? ""
  );
  const [requesterRole, setRequesterRole] = React.useState<RequesterRole>(
    editing?.requesterRole ?? "Client"
  );
  const [city, setCity] = React.useState(
    editing?.city ?? cityOptions[0] ?? "Abuja"
  );
  const [priority, setPriority] = React.useState<TicketPriority>(
    editing?.priority ?? "Normal"
  );
  const [status, setStatus] = React.useState<TicketStatus>(
    editing?.status ?? "pending"
  );
  const [subject, setSubject] = React.useState(editing?.subject ?? "");

  const citySelectOptions = React.useMemo(
    () => cityOptions.map((c) => ({ id: c, label: c })),
    [cityOptions]
  );

  return (
    <AdminFormModal
      open={open}
      onOpenChange={onOpenChange}
      eyebrow="Helpdesk"
      title={editing ? `Edit Ticket ${editing.ticketCode}` : "Log Support Ticket"}
      description="Record or update a customer or artisan helpdesk inquiry."
      icon={<Headset className="h-5 w-5" />}
      submitLabel={editing ? "Save Changes" : "Log Ticket"}
      saving={saving}
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await onSave(
          { requesterName, requesterRole, city, priority, status, subject },
          editing?.id ?? null
        );
        if (ok !== false) {
          onOpenChange(false);
        }
      }}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <AdminTextField
          label="Requester Name"
          placeholder="Customer or artisan name"
          value={requesterName}
          onChange={(e) => setRequesterName(e.target.value)}
          required
        />
        <AdminSelectField<RequesterRole>
          label="Requester Type"
          options={ROLE_OPTIONS}
          value={requesterRole}
          onChange={setRequesterRole}
        />
        <AdminCreatableSelectField
          label="City / Area"
          options={citySelectOptions}
          value={city}
          onChange={setCity}
          placeholder="Select city..."
          customOptionLabel="+ Add new city..."
          customInputPlaceholder="Enter city or area"
          required
        />
        <AdminSelectField<TicketPriority>
          label="Priority"
          options={PRIORITY_OPTIONS}
          value={priority}
          onChange={setPriority}
        />
      </div>

      {editing && (
        <AdminSelectField<TicketStatus>
          label="Ticket Status"
          options={TICKET_STATUS_OPTIONS}
          value={status}
          onChange={setStatus}
        />
      )}

      <AdminTextareaField
        label="Inquiry Subject / Details"
        placeholder="Describe what the customer or artisan needs help with..."
        value={subject}
        onChange={(e) => setSubject(e.target.value)}
        rows={3}
        required
      />
    </AdminFormModal>
  );
}

/* -------------------- 2. Dispute Single-Action Modal -------------------- */
export interface DisputeModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing: DisputeItem | null;
  bookings: SupportBookingRef[];
  saving?: boolean;
  onSave: (
    data: Omit<DisputeItem, "id" | "caseCode" | "createdAt">,
    editingId: string | null
  ) => Promise<boolean> | boolean | void;
}

export function DisputeFormModal(props: DisputeModalProps) {
  const key = props.open ? `dsp-${props.editing?.id ?? "new"}` : "closed";
  return <DisputeFormModalInner key={key} {...props} />;
}

function DisputeFormModalInner({
  open,
  onOpenChange,
  editing,
  bookings,
  saving = false,
  onSave,
}: DisputeModalProps) {
  const defaultBooking = bookings[0];
  const [bookingCode, setBookingCode] = React.useState(
    editing?.bookingCode ?? defaultBooking?.bookingCode ?? ""
  );
  const [clientName, setClientName] = React.useState(
    editing?.clientName ?? defaultBooking?.clientName ?? ""
  );
  const [artisanName, setArtisanName] = React.useState(
    editing?.artisanName ?? defaultBooking?.artisanName ?? ""
  );
  const [serviceTitle, setServiceTitle] = React.useState(
    editing?.serviceTitle ?? defaultBooking?.serviceTitle ?? ""
  );
  const [escrowAmount, setEscrowAmount] = React.useState(
    editing
      ? String(editing.escrowAmount)
      : defaultBooking
        ? String(defaultBooking.agreedAmount)
        : ""
  );
  const [status, setStatus] = React.useState<DisputeStatus>(
    editing?.status ?? "disputed"
  );
  const [reason, setReason] = React.useState(editing?.reason ?? "");

  const bookingOptions = React.useMemo(
    () =>
      bookings.map((b) => ({
        id: b.bookingCode,
        label: `${b.bookingCode} — ${b.clientName} → ${b.artisanName}`,
      })),
    [bookings]
  );

  const handleBookingPick = (code: string) => {
    setBookingCode(code);
    const matched = bookings.find((b) => b.bookingCode === code);
    if (matched) {
      setClientName(matched.clientName);
      setArtisanName(matched.artisanName);
      setServiceTitle(matched.serviceTitle);
      setEscrowAmount(String(matched.agreedAmount));
    }
  };

  return (
    <AdminFormModal
      open={open}
      onOpenChange={onOpenChange}
      eyebrow="Job Disputes"
      title={editing ? `Edit Dispute ${editing.caseCode}` : "Open Dispute Case"}
      description="Link a booking and record the claim details for escrow arbitration."
      icon={<Scale className="h-5 w-5" />}
      submitLabel={editing ? "Save Changes" : "Open Dispute Case"}
      saving={saving}
      size="lg"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await onSave(
          {
            bookingCode,
            clientName,
            artisanName,
            serviceTitle,
            escrowAmount: Number(escrowAmount) || 0,
            status,
            reason,
          },
          editing?.id ?? null
        );
        if (ok !== false) {
          onOpenChange(false);
        }
      }}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <AdminCreatableSelectField
          label="Booking Reference"
          options={bookingOptions}
          value={bookingCode}
          onChange={handleBookingPick}
          placeholder="Select booking..."
          customOptionLabel="+ Enter booking code..."
          customInputPlaceholder="e.g. S4U-2026-..."
          required
        />
        <AdminTextField
          label="Escrow Amount (NGN)"
          type="number"
          min={0}
          value={escrowAmount}
          onChange={(e) => setEscrowAmount(e.target.value)}
          required
        />
        <AdminTextField
          label="Customer Name"
          value={clientName}
          onChange={(e) => setClientName(e.target.value)}
          required
        />
        <AdminTextField
          label="Artisan Name"
          value={artisanName}
          onChange={(e) => setArtisanName(e.target.value)}
          required
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <AdminTextField
          label="Service"
          value={serviceTitle}
          onChange={(e) => setServiceTitle(e.target.value)}
          required
        />
        <AdminSelectField<DisputeStatus>
          label="Dispute Status"
          options={DISPUTE_STATUS_OPTIONS}
          value={status}
          onChange={setStatus}
        />
      </div>

      <AdminTextareaField
        label="Claim Details"
        placeholder="Summarize the issue reported by the customer or artisan..."
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        rows={3}
        required
      />
    </AdminFormModal>
  );
}

/* -------------------- 3. Review Single-Action Modal -------------------- */
export interface ReviewModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing: ReviewRecord | null;
  artisanNames: string[];
  serviceTitles: string[];
  saving?: boolean;
  onSave: (
    data: Omit<ReviewRecord, "id" | "createdAt">,
    editingId: string | null
  ) => Promise<boolean> | boolean | void;
}

export function ReviewFormModal(props: ReviewModalProps) {
  const key = props.open ? `rev-${props.editing?.id ?? "new"}` : "closed";
  return <ReviewFormModalInner key={key} {...props} />;
}

function ReviewFormModalInner({
  open,
  onOpenChange,
  editing,
  artisanNames,
  serviceTitles,
  saving = false,
  onSave,
}: ReviewModalProps) {
  const [clientName, setClientName] = React.useState(
    editing?.clientName ?? ""
  );
  const [artisanName, setArtisanName] = React.useState(
    editing?.artisanName ?? artisanNames[0] ?? ""
  );
  const [serviceTitle, setServiceTitle] = React.useState(
    editing?.serviceTitle ?? serviceTitles[0] ?? ""
  );
  const [rating, setRating] = React.useState<RatingString>(
    editing ? (String(editing.rating) as RatingString) : "5"
  );
  const [status, setStatus] = React.useState<ReviewModerationStatus>(
    editing?.status ?? "verified"
  );
  const [comment, setComment] = React.useState(editing?.comment ?? "");

  const artisanOptions = React.useMemo(
    () => artisanNames.map((n) => ({ id: n, label: n })),
    [artisanNames]
  );
  const serviceOptions = React.useMemo(
    () => serviceTitles.map((s) => ({ id: s, label: s })),
    [serviceTitles]
  );

  return (
    <AdminFormModal
      open={open}
      onOpenChange={onOpenChange}
      eyebrow="Reviews Moderation"
      title={editing ? "Edit Customer Review" : "Add Customer Review"}
      description="Moderate or record feedback left for an artisan."
      icon={<Star className="h-5 w-5" />}
      submitLabel={editing ? "Save Changes" : "Add Review"}
      saving={saving}
      size="lg"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await onSave(
          {
            clientName,
            artisanName,
            serviceTitle,
            rating: Number(rating) || 5,
            status,
            comment,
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
          label="Customer Name"
          placeholder="e.g. Amina Bello"
          value={clientName}
          onChange={(e) => setClientName(e.target.value)}
          required
        />
        <AdminSelectField<string>
          label="Artisan Reviewed"
          options={artisanOptions}
          value={artisanName}
          onChange={setArtisanName}
        />
        <AdminCreatableSelectField
          label="Service Completed"
          options={serviceOptions}
          value={serviceTitle}
          onChange={setServiceTitle}
          placeholder="Select service..."
          customOptionLabel="+ Enter service..."
          customInputPlaceholder="Enter service title"
          required
        />
        <AdminSelectField<RatingString>
          label="Star Rating"
          options={RATING_OPTIONS}
          value={rating}
          onChange={setRating}
        />
      </div>

      <AdminSelectField<ReviewModerationStatus>
        label="Moderation Status"
        options={REVIEW_STATUS_OPTIONS}
        value={status}
        onChange={setStatus}
      />

      <AdminTextareaField
        label="Customer Feedback"
        placeholder="Write or edit the customer's review comment..."
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        rows={3}
        required
      />
    </AdminFormModal>
  );
}
