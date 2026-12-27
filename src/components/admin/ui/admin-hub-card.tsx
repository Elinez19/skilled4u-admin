"use client";

import * as React from "react";
import { motion } from "framer-motion";
import { ArrowRight, Plus } from "lucide-react";
import { OffsetRing } from "@/components/brand/offset-ring";
import { CtaButton } from "@/components/landing/ui/cta-button";
import { PillBadge } from "@/components/landing/ui/pill-badge";
import { CountUp } from "@/components/motion/count-up";
import { cardHoverMotion } from "@/lib/motion";
import { cn } from "@/lib/utils";

export interface AdminHubCardProps {
  title: string;
  description: string;
  count: number;
  countLabel: string;
  icon: React.ReactNode;
  ringTone?: "ink" | "blue" | "porcelain";
  alertBadge?: string;
  alertTone?: "sky" | "porcelain" | "blue";
  isActive?: boolean;
  viewLabel: string;
  onView: () => void;
  addLabel?: string;
  onAdd?: () => void;
  quickAlertAction?: {
    label: string;
    onClick: () => void;
  };
  className?: string;
}

/**
 * Glossy Progressive Disclosure Hub Card
 * Displays a clear, plain-English overview of one group (e.g. Customers, Artisans, Admins)
 * and reveals the full table or single-action create modal only when the admin chooses to act.
 */
export function AdminHubCard({
  title,
  description,
  count,
  countLabel,
  icon,
  ringTone = "blue",
  alertBadge,
  alertTone = "sky",
  isActive = false,
  viewLabel,
  onView,
  addLabel,
  onAdd,
  quickAlertAction,
  className,
}: AdminHubCardProps) {
  return (
    <motion.article
      variants={cardHoverMotion}
      initial="rest"
      whileHover="hover"
      className={cn(
        "surface-gloss-card relative flex h-full flex-col justify-between overflow-hidden p-5 transition-all",
        isActive && "border-brand-500 ring-4 ring-brand-500/15",
        className
      )}
    >
      <div className="space-y-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <OffsetRing size="sm" faceTone={ringTone} className="shrink-0">
              {icon}
            </OffsetRing>
            <div className="min-w-0">
              <h2 className="font-display text-base sm:text-lg font-extrabold tracking-tight text-brand-950 truncate">
                {title}
              </h2>
              <p className="text-xs font-medium text-ink-secondary line-clamp-2">
                {description}
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-2xl border border-brand-100 bg-surface-pearl/90 px-3.5 py-2.5">
          <div className="flex items-baseline gap-2">
            <span className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-brand-950">
              <CountUp to={count} />
            </span>
            <span className="text-xs font-bold text-ink-secondary">
              {countLabel}
            </span>
          </div>

          {alertBadge && (
            <PillBadge tone={alertTone} icon="dot" className="px-2.5 py-0.5 text-[11px]">
              {alertBadge}
            </PillBadge>
          )}
        </div>
      </div>

      <div className="mt-4 pt-3.5 border-t border-surface-frost flex flex-wrap items-center gap-2">
        <CtaButton
          type="button"
          variant={isActive ? "primary" : "secondary"}
          size="xs"
          onClick={onView}
          className="flex-1 justify-center"
        >
          <span>{isActive ? `Viewing ${title}` : viewLabel}</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </CtaButton>

        {addLabel && onAdd && (
          <CtaButton
            type="button"
            variant="primary"
            size="xs"
            onClick={onAdd}
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{addLabel}</span>
          </CtaButton>
        )}

        {quickAlertAction && (
          <button
            type="button"
            onClick={quickAlertAction.onClick}
            className="w-full rounded-xl border border-accent-gold/60 bg-amber-50/90 px-3 py-1.5 text-center font-display text-[11px] font-extrabold text-brand-950 transition-colors hover:bg-amber-100 cursor-pointer"
          >
            {quickAlertAction.label}
          </button>
        )}
      </div>
    </motion.article>
  );
}
