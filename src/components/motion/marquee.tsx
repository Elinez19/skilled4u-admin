"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

export interface MarqueeProps {
  children: React.ReactNode;
  durationSeconds?: number;
  className?: string;
  pauseOnHover?: boolean;
}

export function Marquee({
  children,
  durationSeconds = 36,
  className,
  pauseOnHover = true,
}: MarqueeProps) {
  return (
    <div
      className={cn(
        "relative w-full overflow-hidden",
        pauseOnHover && "s4u-marquee-pause",
        className
      )}
    >
      <div
        className="s4u-marquee-track flex w-max items-stretch gap-7 py-6"
        style={{ animationDuration: `${durationSeconds}s` }}
      >
        <div className="flex items-stretch gap-7">{children}</div>
        <div className="flex items-stretch gap-7" aria-hidden="true">
          {children}
        </div>
      </div>
    </div>
  );
}

