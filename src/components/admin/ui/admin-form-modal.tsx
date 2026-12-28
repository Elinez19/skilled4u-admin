"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Loader2, X } from "lucide-react";
import { CtaButton } from "@/components/landing/ui/cta-button";
import { PillBadge } from "@/components/landing/ui/pill-badge";
import { cn } from "@/lib/utils";

export interface AdminFormModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  eyebrow?: string;
  title: string;
  description?: string;
  icon?: React.ReactNode;
  submitLabel: string;
  cancelLabel?: string;
  saving?: boolean;
  submitDisabled?: boolean;
  onSubmit: (e: React.FormEvent) => void;
  size?: "md" | "lg";
  children: React.ReactNode;
}

const emptySubscribe = () => () => {};

/**
 * Glossy Single-Action Form Modal
 * Keeps the Skilled4U glossy dialog aesthetic while focusing on one specific action.
 */
export function AdminFormModal({
  open,
  onOpenChange,
  eyebrow,
  title,
  description,
  icon,
  submitLabel,
  cancelLabel = "Cancel",
  saving = false,
  submitDisabled = false,
  onSubmit,
  size = "md",
  children,
}: AdminFormModalProps) {
  const mounted = React.useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  React.useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !saving) {
        onOpenChange(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, saving, onOpenChange]);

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
            onClick={() => {
              if (!saving) onOpenChange(false);
            }}
            className="fixed inset-0 bg-brand-950/65 backdrop-blur-sm"
            aria-hidden="true"
          />

          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-form-modal-title"
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ type: "spring", stiffness: 450, damping: 32 }}
            className={cn(
              "relative z-10 flex max-h-[70vh] w-full flex-col overflow-hidden rounded-3xl border-2 border-brand-200 bg-surface-porcelain shadow-gloss-elevated text-left",
              size === "lg" ? "max-w-2xl" : "max-w-lg"
            )}
          >
            <div className="relative shrink-0 border-b border-surface-frost bg-white/80 px-5 py-3.5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {icon && (
                    <div className="grid h-9 w-9 shrink-0 place-items-center rounded-2xl border-2 border-brand-200 bg-brand-50/80 text-brand-600">
                      {icon}
                    </div>
                  )}
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2
                        id="admin-form-modal-title"
                        className="font-display text-sm sm:text-base font-extrabold tracking-tight text-brand-950"
                      >
                        {title}
                      </h2>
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
                    {description && (
                      <p className="text-xs font-medium text-ink-secondary line-clamp-2">
                        {description}
                      </p>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (!saving) onOpenChange(false);
                  }}
                  disabled={saving}
                  aria-label="Close modal"
                  className="rounded-pill p-1.5 text-ink-muted hover:bg-surface-mist hover:text-brand-950 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <form
              onSubmit={onSubmit}
              className="flex min-h-0 flex-1 flex-col overflow-hidden"
            >
              <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 space-y-3">
                {children}
              </div>

              <div className="flex shrink-0 flex-wrap items-center justify-end gap-2.5 border-t border-surface-frost bg-surface-mist/60 px-5 py-3">
                <CtaButton
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => onOpenChange(false)}
                  disabled={saving}
                >
                  {cancelLabel}
                </CtaButton>
                <CtaButton
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={saving || submitDisabled}
                >
                  {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{saving ? "Saving..." : submitLabel}</span>
                </CtaButton>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );

  return createPortal(content, document.body);
}
