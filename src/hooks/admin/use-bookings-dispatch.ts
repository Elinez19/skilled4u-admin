"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import type { BookingRow } from "@/db/schema";
import type {
  BookingFormData,
  BookingModalValues,
} from "@/components/admin/bookings/types";

export interface BookingActionResult {
  ok: boolean;
  message: string;
}

export interface UseBookingsDispatchReturn {
  items: BookingRow[];
  setItems: React.Dispatch<React.SetStateAction<BookingRow[]>>;
  busyId: string | null;
  savedBanner: string | null;
  saving: boolean;
  notifySaved: (msg: string) => void;
  updateBookingFields: (
    id: string,
    patch: { status?: string; paymentStatus?: string }
  ) => Promise<BookingActionResult>;
  deleteBooking: (
    id: string,
    onDeleted?: () => void
  ) => Promise<BookingActionResult>;
  saveBookingRecord: (values: BookingModalValues) => Promise<BookingActionResult>;
  saveBooking: (
    formData: BookingFormData,
    editingId: string | null,
    editingCode: string | null
  ) => Promise<boolean>;
  batchComplete: (selectedIds: string[]) => Promise<BookingActionResult>;
  batchDelete: (selectedIds: string[]) => Promise<BookingActionResult>;
}

export function useBookingsDispatch(
  initialBookings: BookingRow[]
): UseBookingsDispatchReturn {
  const router = useRouter();
  const [items, setItems] = useState<BookingRow[]>(initialBookings);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  const notifySaved = useCallback((msg: string) => {
    setSavedBanner(msg);
    setTimeout(() => setSavedBanner(null), 3500);
  }, []);

  const updateBookingFields = useCallback(
    async (
      id: string,
      patch: { status?: string; paymentStatus?: string }
    ): Promise<BookingActionResult> => {
      setBusyId(id);
      try {
        const res = await fetch("/api/v1/bookings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, ...patch }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          const msg = json?.error || "Failed to update booking";
          notifySaved(`Error: ${msg}`);
          return { ok: false, message: msg };
        }
        setItems((prev) => prev.map((b) => (b.id === id ? json.data : b)));
        router.refresh();
        const msg = patch.status
          ? `Booking marked ${patch.status.replace(/_/g, " ")}`
          : "Booking updated";
        notifySaved(msg);
        return { ok: true, message: msg };
      } catch {
        notifySaved("Error: Network error while updating booking");
        return { ok: false, message: "Network error while updating booking" };
      } finally {
        setBusyId(null);
      }
    },
    [notifySaved, router]
  );

  const deleteBooking = useCallback(
    async (
      id: string,
      onDeleted?: () => void
    ): Promise<BookingActionResult> => {
      setBusyId(id);
      try {
        const res = await fetch(
          `/api/v1/bookings?id=${encodeURIComponent(id)}`,
          { method: "DELETE" }
        );
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          const msg = json?.error || "Failed to delete booking";
          notifySaved(`Error: ${msg}`);
          return { ok: false, message: msg };
        }
        setItems((prev) => prev.filter((b) => b.id !== id));
        onDeleted?.();
        router.refresh();
        notifySaved("Booking removed");
        return { ok: true, message: "Booking removed" };
      } catch {
        notifySaved("Error: Network error while deleting booking");
        return { ok: false, message: "Network error while deleting booking" };
      } finally {
        setBusyId(null);
      }
    },
    [notifySaved, router]
  );

  const saveBookingRecord = useCallback(
    async (values: BookingModalValues): Promise<BookingActionResult> => {
      setSaving(true);
      try {
        const isEdit = Boolean(values.editingId);
        const payload = {
          ...(isEdit ? { id: values.editingId, status: values.status } : {}),
          clientId: values.clientId || null,
          clientName: values.clientName.trim(),
          clientEmail: values.clientEmail.trim(),
          clientPhone: values.clientPhone.trim(),
          categoryId: values.categoryId || null,
          serviceTitle: values.serviceTitle.trim(),
          artisanId: values.artisanId,
          artisanName: values.artisanName.trim(),
          address: values.address.trim(),
          scheduledDate: values.scheduledDate,
          scheduledTime: values.scheduledTime.trim(),
          agreedAmount: Number(values.agreedAmount),
        };

        const res = await fetch("/api/v1/bookings", {
          method: isEdit ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          return {
            ok: false,
            message: json?.error || "Failed to save booking",
          };
        }

        if (isEdit) {
          setItems((prev) =>
            prev.map((b) => (b.id === values.editingId ? json.data : b))
          );
          router.refresh();
          return {
            ok: true,
            message: `Updated booking ${json.data.bookingCode}`,
          };
        }

        setItems((prev) => [json.data, ...prev]);
        router.refresh();
        return {
          ok: true,
          message: `Created booking ${json.data.bookingCode} for ${values.clientName}`,
        };
      } catch {
        return { ok: false, message: "Network error while saving booking" };
      } finally {
        setSaving(false);
      }
    },
    [router]
  );

  const saveBooking = useCallback(
    async (
      formData: BookingFormData,
      editingId: string | null,
      editingCode: string | null
    ): Promise<boolean> => {
      setSaving(true);
      try {
        if (editingId) {
          const payload = {
            id: editingId,
            clientName: formData.clientName,
            clientEmail: formData.clientEmail,
            clientPhone: formData.clientPhone,
            address: formData.address,
            serviceTitle: formData.serviceTitle,
            artisanName: formData.artisanName,
            scheduledDate: formData.scheduledDate,
            scheduledTime: formData.scheduledTime,
            agreedAmount: Number(formData.agreedAmount),
            status: formData.bookingStatus,
            paymentStatus: formData.paymentStatus,
          };
          const res = await fetch("/api/v1/bookings", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          const json = await res.json().catch(() => ({}));
          if (!res.ok) {
            notifySaved(
              `Error: ${json?.error || "Failed to update booking"}`
            );
            return false;
          }
          setItems((prev) =>
            prev.map((b) => (b.id === editingId ? json.data : b))
          );
          router.refresh();
          notifySaved(`Updated booking ${editingCode || editingId}`);
          return true;
        } else {
          const res = await fetch("/api/v1/bookings", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              clientName: formData.clientName,
              clientEmail: formData.clientEmail,
              clientPhone: formData.clientPhone,
              address: formData.address,
              serviceTitle: formData.serviceTitle,
              artisanId:
                (formData as BookingFormData & { artisanId?: string })
                  .artisanId || "",
              artisanName: formData.artisanName,
              scheduledDate: formData.scheduledDate,
              scheduledTime: formData.scheduledTime,
              agreedAmount: Number(formData.agreedAmount),
            }),
          });
          const json = await res.json().catch(() => ({}));
          if (!res.ok) {
            notifySaved(
              `Error: ${json?.error || "Failed to create booking"}`
            );
            return false;
          }
          setItems((prev) => [json.data, ...prev]);
          router.refresh();
          notifySaved(`Dispatched new booking for ${formData.clientName}`);
          return true;
        }
      } catch {
        notifySaved("Error: Network error while saving booking");
        return false;
      } finally {
        setSaving(false);
      }
    },
    [notifySaved, router]
  );

  const batchComplete = useCallback(
    async (selectedIds: string[]): Promise<BookingActionResult> => {
      if (selectedIds.length === 0) {
        return { ok: false, message: "No bookings selected" };
      }
      let succeeded = 0;
      const updatedMap = new Map<string, BookingRow>();

      for (const id of selectedIds) {
        try {
          const res = await fetch("/api/v1/bookings", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id, status: "completed" }),
          });
          if (res.ok) {
            const { data } = await res.json();
            updatedMap.set(id, data);
            succeeded++;
          }
        } catch {
          // Continue processing remaining items
        }
      }

      if (updatedMap.size > 0) {
        setItems((prev) => prev.map((b) => updatedMap.get(b.id) ?? b));
        router.refresh();
      }
      const msg =
        succeeded === selectedIds.length
          ? `Marked ${succeeded} booking(s) as completed`
          : `Completed ${succeeded}/${selectedIds.length} booking(s)`;
      notifySaved(msg);
      return { ok: succeeded > 0, message: msg };
    },
    [notifySaved, router]
  );

  const batchDelete = useCallback(
    async (selectedIds: string[]): Promise<BookingActionResult> => {
      if (selectedIds.length === 0) {
        return { ok: false, message: "No bookings selected" };
      }
      try {
        const res = await fetch(
          `/api/v1/bookings?ids=${encodeURIComponent(selectedIds.join(","))}`,
          { method: "DELETE" }
        );
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          const msg = json?.error || "Failed to delete selected bookings";
          notifySaved(`Error: ${msg}`);
          return { ok: false, message: msg };
        }
        const deletedIds: string[] = Array.isArray(json?.deletedIds)
          ? json.deletedIds
          : selectedIds;
        setItems((prev) => prev.filter((b) => !deletedIds.includes(b.id)));
        router.refresh();
        const msg = `Removed ${deletedIds.length} booking record(s)`;
        notifySaved(msg);
        return { ok: true, message: msg };
      } catch {
        notifySaved("Error: Network error while deleting bookings");
        return { ok: false, message: "Network error while deleting bookings" };
      }
    },
    [notifySaved, router]
  );

  return {
    items,
    setItems,
    busyId,
    savedBanner,
    saving,
    notifySaved,
    updateBookingFields,
    deleteBooking,
    saveBookingRecord,
    saveBooking,
    batchComplete,
    batchDelete,
  };
}

