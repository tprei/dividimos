import type { ReactNode } from "react";
import { cn } from "@/shared/ui/cn";
import styles from "./identity-watermark.module.css";

export function IdentityWatermark({ children }: { children: ReactNode }) {
  return (
    <span
      className={cn(
        "pointer-events-none absolute -top-6 right-10 leading-none font-black tracking-tighter text-primary-text opacity-10 select-none",
        styles.watermark,
      )}
    >
      {children}
    </span>
  );
}
