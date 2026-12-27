"use client";

import * as React from "react";
import { CalendarCheck } from "lucide-react";
import { AdminFormModal } from "@/components/admin/ui/admin-form-modal";
import {
  AdminCreatableSelectField,
  AdminSelectField,
  AdminTextField,
} from "@/components/admin/ui/admin-form-controls";
import type { BookingRow } from "@/db/schema";
import { BOOKING_STATUS_OPTIONS } from "../constants";
import type {
  BookingArtisanOption,
  BookingCategoryOption,
  BookingCustomerOption,
  BookingModalValues,
  BookingStatus,
} from "../types";

export interface BookingFormModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingBooking: BookingRow | null;
  customers: BookingCustomerOption[];
  artisans: BookingArtisanOption[];
  categories: BookingCategoryOption[];
  timeOptions: string[];
  saving: boolean;
  onSubmit: (values: BookingModalValues) => Promise<boolean>;
}

function buildInitialBooking(
  editingBooking: BookingRow | null,
  customers: BookingCustomerOption[],
  artisans: BookingArtisanOption[],
  categories: BookingCategoryOption[],
  timeOptions: string[]
): BookingModalValues {
  if (editingBooking) {
    const matchedCustomer =
      customers.find((c) => c.id === editingBooking.clientId) ||
      customers.find(
        (c) =>
          c.email.toLowerCase() ===
          (editingBooking.clientEmail || "").toLowerCase()
      );
    const matchedArtisan =
      artisans.find((a) => a.id === editingBooking.artisanId) ||
      artisans.find(
        (a) =>
          a.name.toLowerCase() ===
          (editingBooking.artisanName || "").toLowerCase()
      );
    const matchedCategory =
      categories.find((c) => c.id === editingBooking.categoryId) ||
      categories.find(
        (c) =>
          c.title.toLowerCase() ===
            editingBooking.serviceTitle.toLowerCase() ||
          c.subServices.some(
            (s) =>
              s.toLowerCase() === editingBooking.serviceTitle.toLowerCase()
          )
      );

    return {
      editingId: editingBooking.id,
      clientId: matchedCustomer?.id || editingBooking.clientId || "",
      clientName: editingBooking.clientName,
      clientEmail: editingBooking.clientEmail,
      clientPhone: editingBooking.clientPhone,
      categoryId: matchedCategory?.id || editingBooking.categoryId || "",
      serviceTitle: editingBooking.serviceTitle,
      artisanId: matchedArtisan?.id || editingBooking.artisanId,
      artisanName: editingBooking.artisanName,
      address: editingBooking.address,
      scheduledDate: editingBooking.scheduledDate,
      scheduledTime: editingBooking.scheduledTime,
      agreedAmount: String(editingBooking.agreedAmount),
      status: (editingBooking.status as BookingStatus) || "pending",
    };
  }

  const firstCustomer = customers[0];
  const firstCategory = categories[0];
  const preferredArtisan =
    artisans.find(
      (a) =>
        a.kycStatus === "verified" &&
        firstCategory &&
        a.categoryId === firstCategory.id
    ) ||
    artisans.find((a) => a.kycStatus === "verified") ||
    artisans[0];

  return {
    editingId: null,
    clientId: firstCustomer?.id || "",
    clientName: firstCustomer?.name || "",
    clientEmail: firstCustomer?.email || "",
    clientPhone: firstCustomer?.phone || "",
    categoryId: firstCategory?.id || "",
    serviceTitle:
      firstCategory?.subServices[0] || firstCategory?.title || "",
    artisanId: preferredArtisan?.id || "",
    artisanName: preferredArtisan?.name || "",
    address: firstCustomer?.address || firstCustomer?.city || "",
    scheduledDate: new Date().toISOString().split("T")[0],
    scheduledTime: timeOptions[0] || "",
    agreedAmount: firstCategory
      ? String(firstCategory.basePrice)
      : preferredArtisan
        ? String(preferredArtisan.hourlyRateNumeric)
        : "",
    status: "pending",
  };
}

/**
 * Single-Action Modal: Create or Edit a Service Booking
 * Connects directly to real Customers, Service Categories, Sub-Services, and Artisans in PostgreSQL.
 */
export function BookingFormModal(props: BookingFormModalProps) {
  const formKey = props.open
    ? `bk-${props.editingBooking?.id ?? "new"}`
    : "closed";
  return <BookingFormModalInner key={formKey} {...props} />;
}

function BookingFormModalInner({
  open,
  onOpenChange,
  editingBooking,
  customers,
  artisans,
  categories,
  timeOptions,
  saving,
  onSubmit,
}: BookingFormModalProps) {
  const [values, setValues] = React.useState<BookingModalValues>(() =>
    buildInitialBooking(
      editingBooking,
      customers,
      artisans,
      categories,
      timeOptions
    )
  );

  const isEditing = Boolean(editingBooking);

  const customerSelectOptions = React.useMemo(
    () =>
      customers.map((c) => ({
        id: c.id,
        label: `${c.name}${c.city ? ` (${c.city})` : ""}`,
      })),
    [customers]
  );

  const categorySelectOptions = React.useMemo(
    () => categories.map((c) => ({ id: c.id, label: c.title })),
    [categories]
  );

  const subServiceOptions = React.useMemo(() => {
    const selectedCategory = categories.find((c) => c.id === values.categoryId);
    const ordered = new Set<string>();
    if (selectedCategory) {
      for (const s of selectedCategory.subServices) {
        if (s.trim()) ordered.add(s.trim());
      }
      if (selectedCategory.title.trim()) {
        ordered.add(selectedCategory.title.trim());
      }
    }
    return Array.from(ordered).map((label) => ({ id: label, label }));
  }, [categories, values.categoryId]);

  // Sort artisans: verified in matching category first, then other verified, then remaining
  const artisanSelectOptions = React.useMemo(() => {
    const sorted = [...artisans].sort((a, b) => {
      const aMatch = a.categoryId === values.categoryId ? 1 : 0;
      const bMatch = b.categoryId === values.categoryId ? 1 : 0;
      if (aMatch !== bMatch) return bMatch - aMatch;
      const aVer = a.kycStatus === "verified" ? 1 : 0;
      const bVer = b.kycStatus === "verified" ? 1 : 0;
      if (aVer !== bVer) return bVer - aVer;
      return a.name.localeCompare(b.name);
    });
    return sorted.map((a) => ({
      id: a.id,
      label: `${a.name} — ${a.trade}${a.kycStatus === "verified" ? " (Verified)" : " (Pending KYC)"}`,
    }));
  }, [artisans, values.categoryId]);

  const timeSelectOptions = React.useMemo(
    () => timeOptions.map((t) => ({ id: t, label: t })),
    [timeOptions]
  );

  const handleCustomerChange = (nextClientId: string) => {
    const found = customers.find((c) => c.id === nextClientId);
    if (!found) return;
    setValues((prev) => ({
      ...prev,
      clientId: found.id,
      clientName: found.name,
      clientEmail: found.email,
      clientPhone: found.phone,
      address: prev.address || found.address || found.city,
    }));
  };

  const handleCategoryChange = (nextCategoryId: string) => {
    const matchedCat = categories.find((c) => c.id === nextCategoryId);
    const matchingArtisan = artisans.find(
      (a) => a.categoryId === nextCategoryId && a.kycStatus === "verified"
    );
    setValues((prev) => ({
      ...prev,
      categoryId: nextCategoryId,
      serviceTitle: matchedCat
        ? matchedCat.subServices[0] || matchedCat.title
        : prev.serviceTitle,
      agreedAmount:
        matchedCat && !isEditing
          ? String(matchedCat.basePrice)
          : prev.agreedAmount,
      artisanId:
        matchingArtisan && !isEditing ? matchingArtisan.id : prev.artisanId,
      artisanName:
        matchingArtisan && !isEditing ? matchingArtisan.name : prev.artisanName,
    }));
  };

  const handleArtisanChange = (nextArtisanId: string) => {
    const found = artisans.find((a) => a.id === nextArtisanId);
    if (!found) return;
    setValues((prev) => ({
      ...prev,
      artisanId: found.id,
      artisanName: found.name,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await onSubmit(values);
    if (ok) {
      onOpenChange(false);
    }
  };

  return (
    <AdminFormModal
      open={open}
      onOpenChange={onOpenChange}
      eyebrow="Bookings & Dispatch"
      title={
        isEditing
          ? `Edit Booking ${editingBooking?.bookingCode || ""}`
          : "Create New Booking"
      }
      description={
        isEditing
          ? "Update the assigned artisan, schedule, address, or job status."
          : "Pair a registered customer with a service and verified artisan."
      }
      icon={<CalendarCheck className="h-5 w-5" />}
      submitLabel={isEditing ? "Save Changes" : "Create Booking"}
      saving={saving}
      submitDisabled={!values.artisanId || !values.clientName.trim()}
      size="lg"
      onSubmit={handleSubmit}
    >
      <div className="space-y-4">
        {/* Customer & Artisan Pairing */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {customerSelectOptions.length > 0 ? (
            <AdminSelectField
              label="Customer"
              options={customerSelectOptions}
              value={values.clientId}
              onChange={handleCustomerChange}
              hint={
                values.clientEmail
                  ? `${values.clientEmail} · ${values.clientPhone}`
                  : "Loaded from Customers directory"
              }
            />
          ) : (
            <AdminTextField
              label="Customer Full Name"
              placeholder="Register a customer in Users first"
              value={values.clientName}
              onChange={(e) =>
                setValues((prev) => ({ ...prev, clientName: e.target.value }))
              }
              required
            />
          )}

          {artisanSelectOptions.length > 0 ? (
            <AdminSelectField
              label="Assigned Artisan"
              options={artisanSelectOptions}
              value={values.artisanId}
              onChange={handleArtisanChange}
              hint="Verified artisans matching the selected service appear first."
            />
          ) : (
            <AdminTextField
              label="Assigned Artisan"
              placeholder="No artisans registered yet"
              value={values.artisanName}
              disabled
            />
          )}
        </div>

        {/* Service & Price */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3 border-t border-surface-frost">
          {categorySelectOptions.length > 0 && (
            <AdminSelectField
              label="Service Category"
              options={categorySelectOptions}
              value={values.categoryId}
              onChange={handleCategoryChange}
            />
          )}

          <AdminCreatableSelectField
            label="Requested Service"
            options={subServiceOptions}
            value={values.serviceTitle}
            onChange={(serviceTitle) =>
              setValues((prev) => ({ ...prev, serviceTitle }))
            }
            placeholder="Select service..."
            customOptionLabel="+ Enter custom service..."
            customInputPlaceholder="Describe requested service"
            required
          />

          <AdminTextField
            label="Agreed Amount (NGN)"
            type="number"
            min={1000}
            placeholder="e.g. 15000"
            value={values.agreedAmount}
            onChange={(e) =>
              setValues((prev) => ({ ...prev, agreedAmount: e.target.value }))
            }
            required
          />
        </div>

        {/* Schedule & Address */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3 border-t border-surface-frost">
          <AdminTextField
            label="Service Address"
            placeholder="Street address & area"
            value={values.address}
            onChange={(e) =>
              setValues((prev) => ({ ...prev, address: e.target.value }))
            }
            required
          />
          <AdminTextField
            label="Scheduled Date"
            type="date"
            value={values.scheduledDate}
            onChange={(e) =>
              setValues((prev) => ({ ...prev, scheduledDate: e.target.value }))
            }
            required
          />
          <AdminCreatableSelectField
            label="Time Window"
            options={timeSelectOptions}
            value={values.scheduledTime}
            onChange={(scheduledTime) =>
              setValues((prev) => ({ ...prev, scheduledTime }))
            }
            placeholder="Select time window..."
            customOptionLabel="+ Enter custom time..."
            customInputPlaceholder="e.g. 10:00 AM"
            required
          />
        </div>

        {isEditing && (
          <div className="pt-3 border-t border-surface-frost">
            <AdminSelectField<BookingStatus>
              label="Booking Status"
              options={BOOKING_STATUS_OPTIONS}
              value={values.status}
              onChange={(status) => setValues((prev) => ({ ...prev, status }))}
              hint="Update the live dispatch progress of this booking."
            />
          </div>
        )}
      </div>
    </AdminFormModal>
  );
}
