import type { ReactNode } from "react";
import { cn } from "@/shared/ui/cn";
import { Kite, Palm, Umbrella } from "./beach-props";
import { SceneryFrame } from "./scenery-frame";
import { Glint, SceneryDefs, SeaMotion, VaralBulbs, VaralLine } from "./scenery-parts";
import { Clouds, SunRays, type Cloud } from "./sunday-beach";
import styles from "./face-scenery.module.css";
import nightBar from "./night-bar.module.css";
import parts from "./scenery.module.css";
import sundayBeach from "./sunday-beach.module.css";

const CLOUDS: ReadonlyArray<Cloud> = [
  { x: "61%", width: "104px", k: 1, o: 0.2, duration: 110, wide: false },
  { x: "33%", width: "70px", k: 0.7, o: 0.9, duration: 140, wide: false },
];

function Day({ disc }: { disc: boolean }) {
  return (
    <div className={sundayBeach.day}>
      <div className={parts.ground} />
      <div className={cn(parts.skyBody, styles.disc)}>
        {disc && (
          <svg viewBox="-70 -70 140 140">
            <circle r="31" fill="var(--sun-edge)" />
          </svg>
        )}
        <SunRays longWidth={3.4} shortWidth={2.4} />
      </div>
      <Clouds clouds={CLOUDS} />
      <Palm className={styles.palm} />
      <SeaMotion>
        <Glint />
      </SeaMotion>
      <Kite className={styles.kite} tether="short" />
      <Umbrella className={styles.umbrella} />
    </div>
  );
}

function Night({ disc }: { disc: boolean }) {
  return (
    <div className={nightBar.night}>
      <div className={parts.ground} />
      {disc && (
        <div className={cn(parts.skyBody, styles.disc)}>
          <svg viewBox="-70 -70 140 140">
            <circle r="37.6" fill="var(--moon-edge)" />
          </svg>
        </div>
      )}
      <VaralLine className={parts.varal} />
      <VaralBulbs className={parts.varal} />
      <SeaMotion>
        <Glint />
      </SeaMotion>
    </div>
  );
}

export interface FaceSceneryProps {
  children?: ReactNode;
  className?: string;
  /** The face brings its own circle, like a guest's, so it is the sun and only the rays are drawn. */
  ownCircle?: boolean;
}

export function FaceScenery({ children, className, ownCircle = false }: FaceSceneryProps) {
  return (
    <div className={cn(styles.scene, className)}>
      <SceneryFrame className={parts.frame}>
        <div className={styles.vista}>
          <SceneryDefs />
          <Night disc={!ownCircle} />
          <Day disc={!ownCircle} />
        </div>
      </SceneryFrame>
      <div className={styles.face}>{children}</div>
    </div>
  );
}
