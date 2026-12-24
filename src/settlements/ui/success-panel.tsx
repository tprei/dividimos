"use client";

import { motion, type Variants } from "framer-motion";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";

const SUCCESS_SHOWN_MS = 2500;

interface SuccessPanelProps {
  variants: Variants;
  className: string;
  onClose: () => void;
  children: ReactNode;
}

export function SuccessPanel({ variants, className, onClose, children }: SuccessPanelProps) {
  const [appeared, setAppeared] = useState(false);
  const close = useEffectEvent(onClose);

  useEffect(() => {
    if (!appeared) return;
    const timer = window.setTimeout(() => close(), SUCCESS_SHOWN_MS);
    return () => window.clearTimeout(timer);
  }, [appeared]);

  return (
    <motion.div
      variants={variants}
      initial="hidden"
      animate="visible"
      exit="exit"
      onAnimationComplete={(state) => {
        if (state === "visible") setAppeared(true);
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}
