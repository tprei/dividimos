import type { ReactNode } from "react";
import { cn } from "@/shared/ui/cn";
import { NearSection } from "./near-section";
import styles from "./stretch.module.css";

interface StretchProps {
  ground: "sand" | "sea" | "brazil" | "plain";
  joined?: boolean;
  id?: string;
  className?: string;
  children: ReactNode;
}

export function Stretch({ ground, joined = false, id, className, children }: StretchProps) {
  return (
    <NearSection id={id} className={cn(styles.stretch, styles[ground])}>
      {!joined && (
        <div aria-hidden="true" className={styles.edge}>
          <i />
          <i />
        </div>
      )}
      <div aria-hidden="true" className={styles.ripples}>
        <i />
        <i />
        <i />
      </div>
      <div className={cn(styles.inside, className)}>{children}</div>
    </NearSection>
  );
}

interface SignProps {
  className?: string;
  children: ReactNode;
}

export function Sign({ className, children }: SignProps) {
  return <h2 className={cn(styles.sign, className)}>{children}</h2>;
}

interface PopProps {
  tone: "success" | "info" | "primary" | "destructive";
  children: ReactNode;
}

export function Pop({ tone, children }: PopProps) {
  return <em className={cn(styles.pop, styles[tone])}>{children}</em>;
}
