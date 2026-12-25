import type { CSSProperties } from "react";
import { cn } from "@/shared/ui/cn";
import { NeonSign } from "./neon-sign";
import { Glint, SeaMotion, VaralBulbs, VaralLine } from "./scenery-parts";
import parts from "./scenery.module.css";
import styles from "./night-bar.module.css";

const GUTTER_VARAL = [cn(parts.varal, parts.gutterLeft), cn(parts.varal, parts.gutterRight)];

interface Star {
  gx: number;
  gy: number;
  size: number;
  big: boolean;
}

interface Firefly {
  x: string;
  dy: number;
  wide: boolean;
}

const STARS: ReadonlyArray<Star> = [
  { gx: -0.9, gy: -0.35, size: 2, big: false },
  { gx: -0.85, gy: -0.42, size: 9, big: true },
  { gx: -0.55, gy: 0.62, size: 1.5, big: false },
  { gx: 0.45, gy: 0.5, size: 1.5, big: false },
  { gx: -0.25, gy: -0.48, size: 1.5, big: false },
];

const FIREFLIES: ReadonlyArray<Firefly> = [
  { x: "5%", dy: 40, wide: false },
  { x: "62%", dy: 80, wide: false },
  { x: "78%", dy: 150, wide: true },
];

function twinkleTiming(index: number) {
  return { "--t": `${3 + (index % 4) * 0.7}s`, "--d": `${-index * 0.83}s` };
}

function fireflyStyle(fly: Firefly, index: number): CSSProperties {
  return {
    "--x": fly.x,
    "--dy": `${fly.dy}px`,
    "--t": `${8 + index * 1.3}s`,
    "--d": `${-index * 2.1}s`,
  } as CSSProperties;
}

function Moon() {
  return (
    <div className={cn(parts.skyBody, styles.moon)}>
      <svg viewBox="0 0 100 100">
        <defs>
          <radialGradient id="sn-moon" cx=".4" cy=".36" r=".68">
            <stop offset=".2" stopColor="var(--moon-light)" />
            <stop offset="1" stopColor="var(--moon-edge)" />
          </radialGradient>
        </defs>
        <circle cx="50" cy="50" r="46" fill="url(#sn-moon)" />
        <g fill="var(--moon-mare)">
          <circle cx="35" cy="37" r="9" />
          <circle cx="58" cy="29" r="5.5" />
          <circle cx="62" cy="58" r="11" />
          <circle cx="40" cy="67" r="6.5" />
          <circle cx="75" cy="41" r="3.5" />
          <circle cx="24" cy="55" r="3" />
        </g>
      </svg>
    </div>
  );
}

function Stars() {
  return (
    <div className={styles.stars}>
      {STARS.map((star, index) => (
        <i
          key={`${star.gx}:${star.gy}`}
          className={cn(styles.star, star.big && styles.big)}
          style={{ "--gx": star.gx, "--gy": star.gy, "--s": `${star.size}px`, ...twinkleTiming(index) } as CSSProperties}
        />
      ))}
    </div>
  );
}

export function NightBar() {
  return (
    <div className={styles.night}>
      <div className={parts.ground} />
      <Moon />
      {GUTTER_VARAL.map((box) => (
        <VaralLine key={box} className={box} />
      ))}
      <NeonSign className={parts.gutter} />
      {GUTTER_VARAL.map((box) => (
        <VaralBulbs key={box} className={box} />
      ))}
      <Stars />
      <SeaMotion>
        <Glint />
      </SeaMotion>
      {FIREFLIES.map((fly, index) => (
        <i
          key={fly.x}
          className={cn(styles.firefly, fly.wide && parts.wide)}
          style={fireflyStyle(fly, index)}
        />
      ))}
    </div>
  );
}
