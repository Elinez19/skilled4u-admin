"use client";

import * as React from "react";
import { motion } from "framer-motion";
import { motionTokens } from "@/lib/motion";
import { cn } from "@/lib/utils";

export interface AdminTabOption<T extends string = string> {
  readonly id: T;
  readonly label: string;
  readonly count?: number;
}

export interface AdminSegmentedTabsProps<T extends string = string> {
  options: ReadonlyArray<AdminTabOption<T>>;
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  layoutId: string;
  className?: string;
}

/**
 * Glossy Porcelain Segmented Tab Switcher
 * Crisp cobalt active indicator with clean count chips and smooth spring motion.
 */
export function AdminSegmentedTabs<T extends string = string>({
  options,
  value,
  onChange,
  ariaLabel,
  layoutId,
  className,
}: AdminSegmentedTabsProps<T>) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex min-h-10 flex-wrap items-center gap-1 rounded-2xl border border-brand-200/90 bg-gradient-to-b from-white to-surface-pearl p-[3px] shadow-[inset_0_1px_0_rgba(255,255,255,1),0_2px_8px_rgba(5,17,61,0.07)]",
        className
      )}
    >
      {options.map((option) => {
        const isActive = option.id === value;
        return (
          <button
            key={option.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(option.id)}
            className={cn(
              "relative isolate inline-flex h-8 items-center gap-1.5 rounded-xl px-3 font-display text-xs font-extrabold whitespace-nowrap transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent-sky",
              isActive
                ? "text-ink-on-blue"
                : "text-brand-800 hover:bg-brand-50/90 hover:text-brand-950"
            )}
          >
            {isActive && (
              <motion.span
                layoutId={layoutId}
                transition={motionTokens.spring.snappy}
                className="absolute inset-0 -z-10 rounded-xl bg-gradient-to-b from-brand-500 via-brand-600 to-brand-700 border border-brand-500/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_2px_6px_rgba(14,70,245,0.28)]"
                aria-hidden="true"
              />
            )}
            <span className="relative z-10 capitalize">{option.label}</span>
            {typeof option.count === "number" && (
              <span
                className={cn(
                  "relative z-10 inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full px-1.5 font-display text-[10px] font-extrabold transition-colors",
                  isActive
                    ? "bg-white/20 text-white"
                    : "bg-brand-50 text-brand-700 border border-brand-100"
                )}
              >
                {option.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
