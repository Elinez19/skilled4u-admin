"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import type { BookingRow } from "@/db/schema";
import type { BookingFormData } from "@/components/admin/bookings/types";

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
  ) => Promise<void>;
  deleteBooking: (id: string, onDeleted?: () => void) => Promise<void>;
  saveBooking: (
    formData: BookingFormData,
    editingId: string | null,
    editingCode: string | null
  ) => Promise<boolean>;
  batchComplete: (selectedIds: string[]) => void;
  batchDelete: (selectedIds: string[]) => void;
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
    ) => {
      setBusyId(id);
      try {
        const res = await fetch("/api/v1/bookings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, ...patch }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          notifySaved(
            `Error: ${json?.error || "Failed to update booking dispatch"}`
          );
          return;
        }
        setItems((prev) => prev.map((b) => (b.id === id ? json.data : b)));
        router.refresh();
        notifySaved("Booking dispatch updated");
      } catch {
        notifySaved("Error: Network error while updating booking");
      } finally {
        setBusyId(null);
      }
    },
    [notifySaved, router]
  );

  const deleteBooking = useCallback(
    async (id: string, onDeleted?: () => void) => {
      setBusyId(id);
      try {
        const res = await fetch(`/api/v1/bookings?id=${encodeURIComponent(id)}`, {
          method: "DELETE",
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          notifySaved(
            `Error: ${json?.error || "Failed to delete booking"}`
          );
          return;
        }
        setItems((prev) => prev.filter((b) => b.id !== id));
        onDeleted?.();
        router.refresh();
        notifySaved("Booking removed from queue");
      } catch {
        notifySaved("Error: Network error while deleting booking");
      } finally {
        setBusyId(null);
      }
    },
    [notifySaved, router]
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
              artisanId: "emeka-okafor",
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
    async (selectedIds: string[]) => {
      if (selectedIds.length === 0) return;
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
      notifySaved(
        succeeded === selectedIds.length
          ? `Marked ${succeeded} booking(s) as completed`
          : `Completed ${succeeded}/${selectedIds.length} booking(s)`
      );
    },
    [notifySaved, router]
  );

  const batchDelete = useCallback(
    async (selectedIds: string[]) => {
      if (selectedIds.length === 0) return;
      try {
        const res = await fetch(
          `/api/v1/bookings?ids=${encodeURIComponent(selectedIds.join(","))}`,
          { method: "DELETE" }
        );
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          notifySaved(
            `Error: ${json?.error || "Failed to delete selected bookings"}`
          );
          return;
        }
        const deletedIds: string[] = Array.isArray(json?.deletedIds)
          ? json.deletedIds
          : selectedIds;
        setItems((prev) => prev.filter((b) => !deletedIds.includes(b.id)));
        router.refresh();
        notifySaved(`Removed ${deletedIds.length} booking record(s)`);
      } catch {
        notifySaved("Error: Network error while deleting bookings");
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
    saveBooking,
    batchComplete,
    batchDelete,
  };
}

