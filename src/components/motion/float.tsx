"use client";

import * as React from "react";
import { motion, useReducedMotion } from "framer-motion";

export interface FloatProps {
  children: React.ReactNode;
  amplitude?: number;
  duration?: number;
  delay?: number;
  rotateDeg?: number;
  className?: string;
}

export function Float({
  children,
  amplitude = 7,
  duration = 5,
  delay = 0,
  rotateDeg = 0,
  className,
}: FloatProps) {
  const prefersReducedMotion = useReducedMotion();

  return (
    <motion.div
      style={{ rotate: rotateDeg }}
      animate={
        prefersReducedMotion
          ? undefined
          : {
              y: [0, -amplitude, 0],
            }
      }
      transition={{
        duration,
        delay,
        ease: "easeInOut",
        repeat: Infinity,
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

