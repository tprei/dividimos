"use client";

import type { ReactNode } from "react";
import { cn } from "@/shared/ui/cn";
import type { DemoStep } from "./demo-play";
import { Finger, ReplayButton } from "./demo-stage";
import styles from "./demo-phone.module.css";
import { useDemo, type DemoState } from "./use-demo";

interface DemoPhoneProps {
  label: string;
  clock: string;
  steps: readonly DemoStep[];
  tucked?: boolean;
  children: (state: DemoState) => ReactNode;
}

const STATUS_ICONS =
  "M0 9h3v4H0zM4.5 6.5h3V13h-3zM9 3.5h3V13H9zM13.5 1h3v12h-3zM29 13l-2.5-3a4 4 0 0 1 5 0zM24.7 7.8 23 5.8a9.5 9.5 0 0 1 12 0l-1.7 2a7 7 0 0 0-8.6 0zM43 2h11a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 54 12H43a1.5 1.5 0 0 1-1.5-1.5v-7A1.5 1.5 0 0 1 43 2zM56.2 5.3H57a1 1 0 0 1 1 1v1.4a1 1 0 0 1-1 1h-.8z";

export function DemoPhone({ label, clock, steps, tucked = false, children }: DemoPhoneProps) {
  const { stageRef, fingerRef, run, state, yours, takeOver, takeOverInside, replay } = useDemo(steps);
  return (
    <div className={cn(styles.demo, tucked && styles.tucked)}>
      <div className={styles.phone}>
        <div
          ref={stageRef}
          role="group"
          aria-label={label}
          tabIndex={-1}
          data-playing={state.playing ? "" : undefined}
          className={styles.screen}
          onClickCapture={takeOver}
          onKeyDownCapture={takeOverInside}
          onFocusCapture={takeOverInside}
        >
          <div aria-hidden="true" className={styles.status}>
            {clock}
            <i className={styles.camera} />
            <svg viewBox="0 0 58 14">
              <path d={STATUS_ICONS} />
            </svg>
          </div>
          <div key={run} className={styles.app}>
            {children(state)}
          </div>
          <Finger ref={fingerRef} />
        </div>
      </div>
      <ReplayButton shown={yours} onReplay={replay} className={styles.again} />
    </div>
  );
}
