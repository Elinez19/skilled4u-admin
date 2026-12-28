"use client";

import * as React from "react";
import { motion } from "framer-motion";
import { ArrowRight, Sparkles } from "lucide-react";
import { motionTokens } from "@/lib/motion";
import { tokens, type CtaVariant } from "@/lib/tokens";
import { cn } from "@/lib/utils";

export type CtaIconType = "apple" | "play" | "sparkle" | "none";

export interface CtaButtonProps {
  /**
   * Strictly 2 CTA variants across the entire landing page & admin portal:
   * - "primary": Big Glossy Electric Blue with pure white text
   * - "secondary": Big Glossy Porcelain White with vibrant electric blue text
   */
  variant?: CtaVariant | "danger" | "warning";
  size?: "xs" | "sm" | "lg" | "md";
  leadingIcon?: CtaIconType;
  trailingArrow?: boolean;
  href?: string;
  onClick?: () => void;
  children: React.ReactNode;
  className?: string;
  type?: "button" | "submit";
  disabled?: boolean;
}

function AppleStoreIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      className={cn("h-5 w-5 shrink-0", className)}
      aria-hidden="true"
    >
      <path d="M16.365 12.633c.015-2.464 2.013-3.653 2.104-3.71-1.148-1.678-2.932-1.908-3.564-1.932-1.508-.154-2.968.899-3.738.899-.77 0-1.946-.879-3.204-.854-1.644.025-3.164.962-4.01 2.437-1.717 2.98-.439 7.386 1.227 9.797.817 1.18 1.787 2.504 3.063 2.457 1.233-.05 1.698-.794 3.188-.794 1.489 0 1.908.794 3.204.769 1.326-.024 2.162-1.201 2.972-2.386.942-1.372 1.328-2.705 1.35-2.773-.03-.013-2.577-.988-2.592-3.91zM13.94 5.388c.676-.822 1.132-1.964 1.007-3.106-.974.04-2.156.65-2.855 1.469-.616.712-1.158 1.878-1.011 2.992 1.087.084 2.183-.534 2.859-1.355z" />
    </svg>
  );
}

function PlayStoreIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={cn("h-5 w-5 shrink-0", className)}
      aria-hidden="true"
    >
      <path d="M4 2.8V21.2L14.2 12L4 2.8Z" fill={tokens.colors.brand[400]} />
      <path d="M4 2.8L17.6 9.2L14.2 12L4 2.8Z" fill={tokens.colors.accent.success} />
      <path d="M4 21.2L17.6 14.8L14.2 12L4 21.2Z" fill={tokens.colors.accent.gold} />
      <path
        d="M17.6 9.2L20.6 10.7C21.5 11.2 21.5 12.8 20.6 13.3L17.6 14.8L14.2 12L17.6 9.2Z"
        fill={tokens.colors.accent.sky}
      />
    </svg>
  );
}

export function CtaButton({
  variant = "primary",
  size = "lg",
  leadingIcon = "none",
  trailingArrow = false,
  href,
  onClick,
  children,
  className,
  type = "button",
  disabled = false,
}: CtaButtonProps) {
  const isPrimary = variant === "primary";
  const isDanger = variant === "danger";
  const isWarning = variant === "warning";

  const content = (
    <>
      {/* Glossy Specular Sheen Sweep on Hover */}
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-0 -translate-x-[130%] transition-transform duration-700 ease-out group-hover:translate-x-[130%]",
          isPrimary || isDanger || isWarning
            ? "bg-[image:var(--gloss-sheen-white)]"
            : "bg-[image:var(--gloss-sheen-blue)]"
        )}
      />

      {leadingIcon === "apple" && <AppleStoreIcon className="relative z-10" />}
      {leadingIcon === "play" && <PlayStoreIcon className="relative z-10" />}
      {leadingIcon === "sparkle" && (
        <Sparkles className="relative z-10 h-5 w-5 shrink-0" />
      )}

      <span
        className={cn(
          "relative z-10 inline-flex items-center tracking-tight",
          size === "xs" ? "gap-1.5" : "gap-2"
        )}
      >
        {children}
      </span>

      {trailingArrow && (
        <ArrowRight
          className={cn(
            "relative z-10 shrink-0 transition-transform duration-300 group-hover:translate-x-1",
            size === "xs" || size === "sm" ? "h-3.5 w-3.5" : "h-5 w-5"
          )}
        />
      )}
    </>
  );

  const isCompact = size === "xs" || size === "sm";

  const sharedClasses = cn(
    "group relative isolate inline-flex items-center justify-center overflow-hidden font-display font-extrabold whitespace-nowrap select-none cursor-pointer transition-all focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent-sky disabled:pointer-events-none disabled:opacity-55",
    size === "lg"
      ? "h-14 px-8 text-base gap-3 rounded-pill sm:h-15 sm:px-9 sm:text-lg"
      : size === "md"
        ? "h-12 px-6 text-sm gap-2.5 rounded-pill sm:text-base"
        : size === "sm"
          ? "h-9 px-4 text-xs gap-2 rounded-xl"
          : "h-8 px-3 text-xs gap-1.5 rounded-xl",
    isDanger
      ? "bg-gradient-to-b from-red-500 via-red-600 to-red-700 text-white border border-red-500/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_2px_8px_rgba(220,38,38,0.32)] hover:from-red-400 hover:to-red-600 hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.45),0_4px_12px_rgba(220,38,38,0.4)]"
      : isWarning
        ? "bg-gradient-to-b from-amber-400 via-amber-500 to-amber-600 text-brand-950 border border-amber-500/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.45),0_2px_8px_rgba(217,119,6,0.28)] hover:from-amber-300 hover:to-amber-500"
        : isCompact
          ? isPrimary
            ? "bg-gradient-to-b from-brand-500 via-brand-600 to-brand-700 text-ink-on-blue border border-brand-500/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_2px_6px_rgba(14,70,245,0.28)] hover:from-brand-400 hover:to-brand-600 hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.45),0_4px_12px_rgba(14,70,245,0.34)]"
            : "bg-gradient-to-b from-white to-brand-50/80 text-brand-700 border border-brand-200 shadow-[inset_0_1px_0_rgba(255,255,255,1),0_1px_3px_rgba(5,17,61,0.08)] hover:border-brand-400 hover:bg-brand-50 hover:text-brand-900 hover:shadow-[inset_0_1px_0_rgba(255,255,255,1),0_3px_8px_rgba(14,70,245,0.14)]"
          : isPrimary
            ? "cta-surface-primary"
            : "cta-surface-secondary",
    className
  );

  const hoverMotion = isCompact
    ? { y: -1, scale: 1.01 }
    : { y: -3, scale: 1.02 };

  if (href) {
    const isExternal =
      href.startsWith("http://") || href.startsWith("https://");
    return (
      <motion.a
        href={href}
        target={isExternal ? "_blank" : undefined}
        rel={isExternal ? "noopener noreferrer" : undefined}
        onClick={onClick}
        whileHover={hoverMotion}
        whileTap={{ scale: 0.98 }}
        transition={motionTokens.spring.snappy}
        className={sharedClasses}
      >
        {content}
      </motion.a>
    );
  }

  return (
    <motion.button
      type={type}
      disabled={disabled}
      onClick={onClick}
      whileHover={disabled ? undefined : hoverMotion}
      whileTap={disabled ? undefined : { scale: 0.98 }}
      transition={motionTokens.spring.snappy}
      className={sharedClasses}
    >
      {content}
    </motion.button>
  );
}

