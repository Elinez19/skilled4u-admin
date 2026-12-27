"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";
import { AdminStatusPill } from "@/components/admin/ui/admin-status-pill";
import { PillBadge } from "@/components/landing/ui/pill-badge";
import { cn } from "@/lib/utils";

export interface AdminDetailModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  eyebrow?: string;
  title: string;
  subtitle?: string;
  status?: string;
  avatar?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

const emptySubscribe = () => () => {};

/**
 * Glossy Progressive Detail Modal (Layer 3 Inspection View)
 * Reveals full record information & connected records on demand so tables stay clean.
 */
export function AdminDetailModal({
  open,
  onOpenChange,
  eyebrow,
  title,
  subtitle,
  status,
  avatar,
  footer,
  children,
}: AdminDetailModalProps) {
  const mounted = React.useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  React.useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onOpenChange(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onOpenChange]);

  if (!mounted) return null;

  const content = (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={() => onOpenChange(false)}
            className="fixed inset-0 bg-brand-950/65 backdrop-blur-sm"
            aria-hidden="true"
          />

          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-detail-modal-title"
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ type: "spring", stiffness: 450, damping: 32 }}
            className="relative z-10 flex max-h-[70vh] w-full max-w-xl flex-col overflow-hidden rounded-3xl border-2 border-brand-200 bg-surface-porcelain shadow-gloss-elevated text-left"
          >
            <div className="relative shrink-0 border-b border-surface-frost bg-white/80 px-5 py-3.5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {avatar && <div className="shrink-0">{avatar}</div>}
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2
                        id="admin-detail-modal-title"
                        className="truncate font-display text-sm sm:text-base font-extrabold tracking-tight text-brand-950"
                      >
                        {title}
                      </h2>
                      {status && <AdminStatusPill status={status} />}
                      {eyebrow && (
                        <PillBadge
                          tone="sky"
                          icon="dot"
                          className="px-2 py-0.5 text-[10px]"
                        >
                          {eyebrow}
                        </PillBadge>
                      )}
                    </div>
                    {subtitle && (
                      <p className="truncate text-xs font-semibold text-ink-secondary">
                        {subtitle}
                      </p>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenChange(false)}
                  aria-label="Close details"
                  className="rounded-pill p-1.5 text-ink-muted hover:bg-surface-mist hover:text-brand-950 transition-colors cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 space-y-3 text-xs sm:text-sm">
              {children}
            </div>

            {footer && (
              <div className="flex shrink-0 flex-wrap items-center justify-end gap-2.5 border-t border-surface-frost bg-surface-mist/60 px-5 py-3">
                {footer}
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );

  return createPortal(content, document.body);
}

export function AdminDetailGrid({
  items,
  className,
}: {
  items: ReadonlyArray<{ label: string; value: React.ReactNode }>;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "grid grid-cols-1 sm:grid-cols-2 gap-2.5 rounded-2xl border-2 border-brand-100 bg-surface-pearl/70 p-3",
        className
      )}
    >
      {items.map((item) => (
        <div key={item.label} className="min-w-0">
          <span className="block font-display text-[10px] font-extrabold uppercase tracking-wider text-ink-muted">
            {item.label}
          </span>
          <div className="mt-0.5 text-xs sm:text-[13px] font-bold text-brand-950 break-words">
            {item.value || "—"}
          </div>
        </div>
      ))}
    </div>
  );
}
