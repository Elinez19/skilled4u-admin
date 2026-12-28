"use client";

import * as React from "react";
import { ArrowRight, Check, Plus } from "lucide-react";
import { OffsetRing } from "@/components/brand/offset-ring";
import { PillBadge } from "@/components/landing/ui/pill-badge";
import { CountUp } from "@/components/motion/count-up";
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
 * Displays a clear, plain-English overview of one group and reveals its table
 * or single-action create modal on demand with crisp, balanced button hierarchy.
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
    <article
      className={cn(
        "surface-gloss-card relative flex h-full flex-col justify-between overflow-hidden p-5 transition-all duration-200 hover:-translate-y-0.5",
        isActive && "border-brand-500 ring-4 ring-brand-500/15",
        className
      )}
    >
      <div className="space-y-3.5">
        <div className="flex items-start gap-3 min-w-0">
          <OffsetRing size="sm" faceTone={ringTone} className="shrink-0">
            {icon}
          </OffsetRing>
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-base sm:text-lg font-extrabold tracking-tight text-brand-950 truncate">
              {title}
            </h2>
            <p className="text-xs font-medium text-ink-secondary line-clamp-2">
              {description}
            </p>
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
            <PillBadge
              tone={alertTone}
              icon="dot"
              className="px-2.5 py-0.5 text-[11px]"
            >
              {alertBadge}
            </PillBadge>
          )}
        </div>
      </div>

      <div className="mt-auto pt-4 space-y-2">
        <div className="border-t border-surface-frost pt-3.5 flex items-center gap-2">
          <button
            type="button"
            onClick={onView}
            className={cn(
              "inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl px-3 font-display text-xs font-extrabold whitespace-nowrap transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent-sky",
              isActive
                ? "bg-gradient-to-b from-brand-500 via-brand-600 to-brand-700 text-ink-on-blue border border-brand-500/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_2px_6px_rgba(14,70,245,0.28)]"
                : "bg-gradient-to-b from-white to-brand-50/80 text-brand-800 border border-brand-200 shadow-[inset_0_1px_0_rgba(255,255,255,1),0_1px_3px_rgba(5,17,61,0.07)] hover:border-brand-400 hover:bg-brand-50 hover:text-brand-950"
            )}
          >
            {isActive ? (
              <>
                <Check className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Viewing {title}</span>
              </>
            ) : (
              <>
                <span className="truncate">{viewLabel}</span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0" />
              </>
            )}
          </button>

          {addLabel && onAdd && (
            <button
              type="button"
              onClick={onAdd}
              className={cn(
                "inline-flex h-9 shrink-0 items-center justify-center gap-1 rounded-xl px-3 font-display text-xs font-extrabold whitespace-nowrap transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent-sky",
                isActive
                  ? "bg-gradient-to-b from-white to-brand-50/80 text-brand-700 border border-brand-200 shadow-[inset_0_1px_0_rgba(255,255,255,1),0_1px_3px_rgba(5,17,61,0.07)] hover:border-brand-400 hover:bg-brand-50"
                  : "bg-gradient-to-b from-brand-500 via-brand-600 to-brand-700 text-ink-on-blue border border-brand-500/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_2px_6px_rgba(14,70,245,0.25)] hover:from-brand-400 hover:to-brand-600"
              )}
            >
              <Plus className="h-3.5 w-3.5 shrink-0" />
              <span>{addLabel}</span>
            </button>
          )}
        </div>

        {quickAlertAction && (
          <button
            type="button"
            onClick={quickAlertAction.onClick}
            className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-xl border border-amber-300/90 bg-gradient-to-b from-amber-50 to-amber-100/80 px-3 font-display text-[11px] font-extrabold text-amber-950 shadow-xs transition-all hover:border-amber-400 hover:from-amber-100 hover:to-amber-100 cursor-pointer"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500 shrink-0" />
            <span className="truncate">{quickAlertAction.label}</span>
            <ArrowRight className="h-3 w-3 shrink-0" />
          </button>
        )}
      </div>
    </article>
  );
}
