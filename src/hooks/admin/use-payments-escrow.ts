"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { PaymentRow } from "@/db/schema";
import type {
  EscrowStateOption,
  PaymentFormData,
} from "@/components/admin/payments/types";

export interface UsePaymentsEscrowReturn {
  items: PaymentRow[];
  setItems: React.Dispatch<React.SetStateAction<PaymentRow[]>>;
  releasingId: string | null;
  saving: boolean;
  savedBanner: string | null;
  notifySaved: (msg: string) => void;
  handleReleaseEscrow: (paymentId: string) => Promise<void>;
  updateEscrowStateLocal: (
    paymentId: string,
    nextEscrow: EscrowStateOption
  ) => void;
  deletePayment: (paymentId: string, onDeleted?: () => void) => void;
  savePayment: (formData: PaymentFormData) => Promise<boolean>;
  batchRelease: (selectedIds: string[]) => void;
  batchDelete: (selectedIds: string[]) => void;
  totalVolume: number;
  heldVolume: number;
  totalFee: number;
}

export function usePaymentsEscrow(
  initialPayments: PaymentRow[]
): UsePaymentsEscrowReturn {
  const router = useRouter();
  const [items, setItems] = useState<PaymentRow[]>(initialPayments);
  const [releasingId, setReleasingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  const notifySaved = useCallback((msg: string) => {
    setSavedBanner(msg);
    setTimeout(() => setSavedBanner(null), 3500);
  }, []);

  const totalVolume = useMemo(
    () => items.reduce((sum, p) => sum + p.amount, 0),
    [items]
  );
  const heldVolume = useMemo(
    () =>
      items
        .filter((p) => p.escrowStatus === "held")
        .reduce((sum, p) => sum + p.amount, 0),
    [items]
  );
  const totalFee = useMemo(
    () => items.reduce((sum, p) => sum + p.platformFee, 0),
    [items]
  );

  const handleReleaseEscrow = useCallback(
    async (paymentId: string) => {
      setReleasingId(paymentId);
      try {
        const res = await fetch("/api/v1/payments/release", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ paymentId }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          notifySaved(
            `Error: ${json?.error || "Failed to release escrow payout"}`
          );
          return;
        }
        setItems((prev) => prev.map((p) => (p.id === paymentId ? json.data : p)));
        router.refresh();
        notifySaved("Artisan 90% payout released from escrow");
      } catch {
        notifySaved("Error: Network error while releasing escrow payout");
      } finally {
        setReleasingId(null);
      }
    },
    [notifySaved, router]
  );

  const updateEscrowStateLocal = useCallback(
    (paymentId: string, nextEscrow: EscrowStateOption) => {
      setItems((prev) =>
        prev.map((p) =>
          p.id === paymentId
            ? {
                ...p,
                escrowStatus: nextEscrow,
                status:
                  nextEscrow === "released"
                    ? "settled"
                    : nextEscrow === "held"
                      ? "escrowed"
                      : nextEscrow === "refunded"
                        ? "refunded"
                        : "initialized",
              }
            : p
        )
      );
      notifySaved(`Escrow state updated to ${nextEscrow}`);
    },
    [notifySaved]
  );

  const deletePayment = useCallback(
    (paymentId: string, onDeleted?: () => void) => {
      setItems((prev) => prev.filter((p) => p.id !== paymentId));
      onDeleted?.();
      notifySaved("Transaction record removed");
    },
    [notifySaved]
  );

  const savePayment = useCallback(
    async (formData: PaymentFormData): Promise<boolean> => {
      setSaving(true);
      try {
        const gross = Number(formData.amount) || 0;
        const platformFee = Math.round(gross * 0.1);
        const artisanPayout = gross - platformFee;

        if (formData.editingId) {
          setItems((prev) =>
            prev.map((p) =>
              p.id === formData.editingId
                ? {
                    ...p,
                    clientName: formData.clientName,
                    clientEmail: formData.clientEmail,
                    artisanName: formData.artisanName,
                    amount: gross,
                    artisanPayout,
                    platformFee,
                    paymentMethod: formData.paymentMethod,
                    escrowStatus: formData.escrowStatus,
                    status:
                      formData.escrowStatus === "released"
                        ? "settled"
                        : formData.escrowStatus === "held"
                          ? "escrowed"
                          : formData.escrowStatus === "refunded"
                            ? "refunded"
                            : "initialized",
                  }
                : p
            )
          );
          notifySaved(
            `Updated transaction ${formData.editingRef || formData.editingId}`
          );
          return true;
        } else {
          const res = await fetch("/api/v1/payments/initialize", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              clientName: formData.clientName,
              clientEmail: formData.clientEmail,
              artisanId: "emeka-okafor",
              artisanName: formData.artisanName,
              amount: gross,
              currency: "NGN",
              paymentMethod: formData.paymentMethod,
              simulateEscrowed: formData.escrowStatus === "held",
            }),
          });
          const json = await res.json().catch(() => ({}));
          if (!res.ok) {
            notifySaved(
              `Error: ${json?.error || "Failed to initialize payment"}`
            );
            return false;
          }
          setItems((prev) => [json.data, ...prev]);
          router.refresh();
          notifySaved(
            `Recorded escrow transaction for ${formData.clientName}`
          );
          return true;
        }
      } catch {
        notifySaved("Error: Network error while initializing payment");
        return false;
      } finally {
        setSaving(false);
      }
    },
    [notifySaved, router]
  );

  const batchRelease = useCallback(
    async (selectedIds: string[]) => {
      if (selectedIds.length === 0) return;
      let succeeded = 0;
      const updatedMap = new Map<string, PaymentRow>();

      for (const paymentId of selectedIds) {
        try {
          const res = await fetch("/api/v1/payments/release", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ paymentId }),
          });
          if (res.ok) {
            const { data } = await res.json();
            updatedMap.set(paymentId, data);
            succeeded++;
          }
        } catch {
          // Continue releasing remaining items
        }
      }

      if (updatedMap.size > 0) {
        setItems((prev) => prev.map((p) => updatedMap.get(p.id) ?? p));
        router.refresh();
      }
      notifySaved(
        succeeded === selectedIds.length
          ? `Released ${succeeded} escrow payout(s)`
          : `Released ${succeeded}/${selectedIds.length} escrow payout(s)`
      );
    },
    [notifySaved, router]
  );

  const batchDelete = useCallback(
    (selectedIds: string[]) => {
      const count = selectedIds.length;
      setItems((prev) => prev.filter((p) => !selectedIds.includes(p.id)));
      notifySaved(`Removed ${count} payment record(s)`);
    },
    [notifySaved]
  );

  return {
    items,
    setItems,
    releasingId,
    saving,
    savedBanner,
    notifySaved,
    handleReleaseEscrow,
    updateEscrowStateLocal,
    deletePayment,
    savePayment,
    batchRelease,
    batchDelete,
    totalVolume,
    heldVolume,
    totalFee,
  };
}

