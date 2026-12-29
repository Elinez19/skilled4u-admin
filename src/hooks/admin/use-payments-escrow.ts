"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { PaymentRow } from "@/db/schema";
import type {
  EscrowStateOption,
  PaymentFormData,
  RecordDepositValues,
} from "@/components/admin/payments/types";

export interface PaymentActionResult {
  ok: boolean;
  message: string;
}

export interface UsePaymentsEscrowReturn {
  items: PaymentRow[];
  setItems: React.Dispatch<React.SetStateAction<PaymentRow[]>>;
  releasingId: string | null;
  verifyingId: string | null;
  reconciling: boolean;
  saving: boolean;
  savedBanner: string | null;
  notifySaved: (msg: string) => void;
  handleReleaseEscrow: (paymentId: string) => Promise<PaymentActionResult>;
  verifyPayment: (paymentId: string) => Promise<PaymentActionResult>;
  runReconciliation: () => Promise<PaymentActionResult>;
  updateEscrowState: (
    paymentId: string,
    nextEscrow: Exclude<EscrowStateOption, "released">
  ) => Promise<PaymentActionResult>;
  deletePayment: (
    paymentId: string,
    onDeleted?: () => void
  ) => Promise<PaymentActionResult>;
  recordBookingDeposit: (
    values: RecordDepositValues
  ) => Promise<PaymentActionResult>;
  savePayment: (formData: PaymentFormData) => Promise<boolean>;
  batchRelease: (selectedIds: string[]) => Promise<PaymentActionResult>;
  batchDelete: (selectedIds: string[]) => Promise<PaymentActionResult>;
  totalVolume: number;
  heldVolume: number;
  releasedVolume: number;
  totalFee: number;
}

export function usePaymentsEscrow(
  initialPayments: PaymentRow[]
): UsePaymentsEscrowReturn {
  const router = useRouter();
  const [items, setItems] = useState<PaymentRow[]>(initialPayments);
  const [releasingId, setReleasingId] = useState<string | null>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [reconciling, setReconciling] = useState(false);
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
  const releasedVolume = useMemo(
    () =>
      items
        .filter((p) => p.escrowStatus === "released")
        .reduce((sum, p) => sum + p.artisanPayout, 0),
    [items]
  );
  const totalFee = useMemo(
    () => items.reduce((sum, p) => sum + p.platformFee, 0),
    [items]
  );

  const handleReleaseEscrow = useCallback(
    async (paymentId: string): Promise<PaymentActionResult> => {
      setReleasingId(paymentId);
      try {
        const res = await fetch("/api/v1/payments/release", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ paymentId }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          const msg = json?.error || "Failed to release escrow payout";
          notifySaved(`Error: ${msg}`);
          return { ok: false, message: msg };
        }
        setItems((prev) => prev.map((p) => (p.id === paymentId ? json.data : p)));
        router.refresh();
        const isSettling = json?.data?.status === "settling";
        const msg = isSettling
          ? "Artisan 90% payout queued with Bachs.io (awaiting NIP settlement)"
          : "Artisan 90% payout released from escrow";
        notifySaved(msg);
        return { ok: true, message: msg };
      } catch {
        notifySaved("Error: Network error while releasing escrow payout");
        return {
          ok: false,
          message: "Network error while releasing escrow payout",
        };
      } finally {
        setReleasingId(null);
      }
    },
    [notifySaved, router]
  );

  const verifyPayment = useCallback(
    async (paymentId: string): Promise<PaymentActionResult> => {
      setVerifyingId(paymentId);
      try {
        const res = await fetch(
          `/api/v1/payments/${encodeURIComponent(paymentId)}/verify`,
          { method: "GET" }
        );
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          const msg = json?.error || "Failed to verify payment with Bachs.io";
          notifySaved(`Error: ${msg}`);
          return { ok: false, message: msg };
        }
        if (json.data) {
          setItems((prev) =>
            prev.map((p) => (p.id === paymentId ? json.data : p))
          );
        }
        router.refresh();
        const msg = json.synced
          ? `Synced with Bachs.io — status is now "${json.data?.status}"`
          : `Checked Bachs.io (${json.gatewayStatus || json.data?.status || "unchanged"})`;
        notifySaved(msg);
        return { ok: true, message: msg };
      } catch {
        return {
          ok: false,
          message: "Network error verifying payment with Bachs.io",
        };
      } finally {
        setVerifyingId(null);
      }
    },
    [notifySaved, router]
  );

  const runReconciliation = useCallback(async (): Promise<PaymentActionResult> => {
    setReconciling(true);
    try {
      const res = await fetch("/api/v1/payments/reconcile", {
        method: "POST",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = json?.error || "Failed to run Bachs.io reconciliation";
        notifySaved(`Error: ${msg}`);
        return { ok: false, message: msg };
      }
      router.refresh();
      const s = json.summary || {};
      const msg = `Synced ${s.syncedPaymentsCount ?? 0} payment(s), auto-released ${s.autoReleasedCount ?? 0}, expired ${s.expiredBookingsCount ?? 0} hold(s)`;
      notifySaved(msg);
      return { ok: true, message: msg };
    } catch {
      return {
        ok: false,
        message: "Network error while reconciling payments with Bachs.io",
      };
    } finally {
      setReconciling(false);
    }
  }, [notifySaved, router]);

  const recordBookingDeposit = useCallback(
    async (values: RecordDepositValues): Promise<PaymentActionResult> => {
      setSaving(true);
      try {
        const res = await fetch("/api/v1/payments/initialize", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            bookingId: values.bookingId,
            currency: "NGN",
            paymentMethod: values.paymentMethod,
            simulateEscrowed: values.simulateEscrowed,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          return {
            ok: false,
            message: json?.error || "Failed to record escrow deposit",
          };
        }
        setItems((prev) => [json.data, ...prev]);
        router.refresh();
        return {
          ok: true,
          message: `Recorded escrow transaction ${json.data.reference}`,
        };
      } catch {
        return {
          ok: false,
          message: "Network error while recording escrow deposit",
        };
      } finally {
        setSaving(false);
      }
    },
    [router]
  );

  const updateEscrowState = useCallback(
    async (
      paymentId: string,
      nextEscrow: Exclude<EscrowStateOption, "released">
    ): Promise<PaymentActionResult> => {
      try {
        const res = await fetch("/api/v1/payments", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: paymentId, escrowStatus: nextEscrow }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          const msg = json?.error || "Failed to update escrow state";
          notifySaved(`Error: ${msg}`);
          return { ok: false, message: msg };
        }
        setItems((prev) => prev.map((p) => (p.id === paymentId ? json.data : p)));
        router.refresh();
        const msg = `Escrow state updated to ${nextEscrow}`;
        notifySaved(msg);
        return { ok: true, message: msg };
      } catch {
        return { ok: false, message: "Network error updating escrow state" };
      }
    },
    [notifySaved, router]
  );

  const deletePayment = useCallback(
    async (
      paymentId: string,
      onDeleted?: () => void
    ): Promise<PaymentActionResult> => {
      try {
        const res = await fetch(
          `/api/v1/payments?id=${encodeURIComponent(paymentId)}`,
          { method: "DELETE" }
        );
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          const msg = json?.error || "Failed to delete payment record";
          notifySaved(`Error: ${msg}`);
          return { ok: false, message: msg };
        }
        setItems((prev) => prev.filter((p) => p.id !== paymentId));
        onDeleted?.();
        router.refresh();
        const msg = "Transaction record removed";
        notifySaved(msg);
        return { ok: true, message: msg };
      } catch {
        return { ok: false, message: "Network error removing transaction" };
      }
    },
    [notifySaved, router]
  );

  const savePayment = useCallback(
    async (formData: PaymentFormData): Promise<boolean> => {
      setSaving(true);
      try {
        const gross = Number(formData.amount) || 0;

        if (formData.editingId) {
          const res = await fetch("/api/v1/payments", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: formData.editingId,
              clientName: formData.clientName,
              clientEmail: formData.clientEmail,
              artisanName: formData.artisanName,
              amount: gross,
              paymentMethod: formData.paymentMethod,
              ...(formData.escrowStatus !== "released"
                ? { escrowStatus: formData.escrowStatus }
                : {}),
            }),
          });
          const json = await res.json().catch(() => ({}));
          if (!res.ok) {
            notifySaved(`Error: ${json?.error || "Failed to update payment"}`);
            return false;
          }
          setItems((prev) =>
            prev.map((p) => (p.id === formData.editingId ? json.data : p))
          );
          router.refresh();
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
        notifySaved("Error: Network error while saving payment");
        return false;
      } finally {
        setSaving(false);
      }
    },
    [notifySaved, router]
  );

  const batchRelease = useCallback(
    async (selectedIds: string[]): Promise<PaymentActionResult> => {
      if (selectedIds.length === 0) {
        return { ok: false, message: "No payments selected" };
      }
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
      const msg =
        succeeded === selectedIds.length
          ? `Released ${succeeded} escrow payout(s)`
          : `Released ${succeeded}/${selectedIds.length} escrow payout(s)`;
      notifySaved(msg);
      return { ok: succeeded > 0, message: msg };
    },
    [notifySaved, router]
  );

  const batchDelete = useCallback(
    async (selectedIds: string[]): Promise<PaymentActionResult> => {
      if (selectedIds.length === 0) {
        return { ok: false, message: "No payments selected" };
      }
      try {
        const res = await fetch(
          `/api/v1/payments?ids=${encodeURIComponent(selectedIds.join(","))}`,
          { method: "DELETE" }
        );
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          const msg = json?.error || "Failed to delete selected records";
          notifySaved(`Error: ${msg}`);
          return { ok: false, message: msg };
        }
        const removed = new Set<string>(json.deletedIds || selectedIds);
        setItems((prev) => prev.filter((p) => !removed.has(p.id)));
        router.refresh();
        const msg = `Removed ${removed.size} payment record(s)`;
        notifySaved(msg);
        return { ok: true, message: msg };
      } catch {
        return { ok: false, message: "Network error deleting selected records" };
      }
    },
    [notifySaved, router]
  );

  return {
    items,
    setItems,
    releasingId,
    verifyingId,
    reconciling,
    saving,
    savedBanner,
    notifySaved,
    handleReleaseEscrow,
    verifyPayment,
    runReconciliation,
    updateEscrowState,
    deletePayment,
    recordBookingDeposit,
    savePayment,
    batchRelease,
    batchDelete,
    totalVolume,
    heldVolume,
    releasedVolume,
    totalFee,
  };
}
