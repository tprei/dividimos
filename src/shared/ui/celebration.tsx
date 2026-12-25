"use client";

import Image from "next/image";
import type { CSSProperties } from "react";
import { preload } from "react-dom";
import { cn } from "@/shared/ui/cn";
import { useImpactSound } from "@/shared/ui/use-impact-sound";
import styles from "./celebration.module.css";

export type CelebrationKind = "moeda" | "brinde";

type SparkShape = "star" | "dot" | "ring" | "glint" | "bubble";
type SparkColor = "primary" | "success" | "food-gold";
type Spark = readonly [
  shape: SparkShape,
  leftPercent: number,
  topPercent: number,
  sizeEm: number,
  color: SparkColor,
  startMs: number,
  xEm: number,
  yEm: number,
  turnDegrees: number,
  fallEm: number,
];

const COIN_FRONT = "/images/celebrate/cara.webp";
const COIN_BACK = "/images/celebrate/coroa.webp";
const MUG = "/images/celebrate/caneca.webp";

const LAYERS: Record<CelebrationKind, readonly string[]> = {
  moeda: [COIN_FRONT, COIN_BACK],
  brinde: [MUG],
};

const COIN_SPARKS: readonly Spark[] = [
  ["ring", 50, 56.5, 6.9, "primary", 560, 0, 0, 0, 0],
  ["star", 50, 56.5, 1.5, "primary", 545, 2.49, -3.99, 90, 0.8],
  ["star", 50, 56.5, 1.1, "food-gold", 575, -2.77, -3.55, -70, 0.8],
  ["star", 50, 56.5, 1, "success", 595, 4.85, 0.68, 60, 0.8],
  ["star", 50, 56.5, 1.2, "success", 565, -4.75, 0.67, -90, 0.8],
  ["dot", 50, 56.5, 0.42, "success", 545, -0.17, -4.9, 0, 0.8],
  ["dot", 50, 56.5, 0.36, "primary", 585, 4.64, -1.87, 0, 0.8],
  ["dot", 50, 56.5, 0.34, "primary", 605, -4.7, -1.71, 0, 0.8],
  ["dot", 50, 56.5, 0.4, "food-gold", 555, 3.77, 2.64, 0, 0.8],
  ["dot", 50, 56.5, 0.3, "food-gold", 575, -3.73, 2.33, 0, 0.8],
  ["glint", 82, 28, 1.5, "primary", 930, 0, 0, 0, 0],
  ["glint", 16, 42, 1, "success", 1080, 0, 0, 0, 0],
];

const TOAST_SPARKS: readonly Spark[] = [
  ["star", 50, 31, 1.2, "primary", 370, -2.86, -1.65, -90, 0.5],
  ["star", 50, 31, 1.2, "primary", 370, 2.86, -1.65, 90, 0.5],
  ["star", 50, 31, 0.8, "success", 410, -1.69, -3.63, 60, 0.5],
  ["star", 50, 31, 0.8, "success", 410, 1.69, -3.63, -60, 0.5],
  ["dot", 50, 31, 0.36, "food-gold", 350, -2.97, -0.42, 0, 0.5],
  ["dot", 50, 31, 0.36, "food-gold", 350, 2.97, -0.42, 0, 0.5],
  ["bubble", 20, 24, 0.7, "primary", 520, 0.5, 0, 0, 0],
  ["bubble", 33, 22, 0.45, "primary", 640, -0.4, 0, 0, 0],
  ["bubble", 68, 22, 0.55, "primary", 580, 0.4, 0, 0, 0],
  ["bubble", 81, 24, 0.75, "primary", 700, -0.5, 0, 0, 0],
  ["bubble", 50, 18, 0.5, "primary", 820, 0.3, 0, 0, 0],
];

function sparkStyle([, left, top, size, color, start, x, y, turn, fall]: Spark): CSSProperties {
  return {
    "--l": `${left}%`,
    "--t": `${top}%`,
    "--s": `${size}em`,
    "--c": `var(--${color})`,
    "--at": `${start}ms`,
    "--x": `${x}em`,
    "--y": `${y}em`,
    "--r": `${turn}deg`,
    "--g": `${fall}em`,
  } as CSSProperties;
}

function Sparks({ sparks }: { sparks: readonly Spark[] }) {
  return (
    <span className={styles.sparks}>
      {sparks.map((spark, index) => (
        <b
          key={spark.join(":")}
          data-impact={index === 0 ? "" : undefined}
          className={cn(styles.spark, styles[spark[0]])}
          style={sparkStyle(spark)}
        />
      ))}
    </span>
  );
}

function Coin() {
  return (
    <>
      <Sparks sparks={COIN_SPARKS} />
      <span className={styles.piece}>
        <Image src={COIN_FRONT} alt="" width={288} height={288} unoptimized className={styles.brand} />
        <Image src={COIN_BACK} alt="" width={288} height={288} unoptimized className={styles.paid} />
      </span>
    </>
  );
}

function Toast() {
  return (
    <>
      <span className={cn(styles.mug, styles.left)}>
        <Image src={MUG} alt="" width={288} height={288} unoptimized />
      </span>
      <span className={cn(styles.mug, styles.right)}>
        <Image src={MUG} alt="" width={288} height={288} unoptimized />
      </span>
      <i className={cn(styles.drop, styles.dropLeft)} />
      <i className={styles.drop} />
      <i className={cn(styles.drop, styles.dropRight)} />
      <Sparks sparks={TOAST_SPARKS} />
    </>
  );
}

export function preloadCelebration(kind: CelebrationKind): void {
  for (const layer of LAYERS[kind]) preload(layer, { as: "image" });
}

interface CelebrationProps {
  kind: CelebrationKind;
  still?: boolean;
  className?: string;
}

export function Celebration({ kind, still = false, className }: CelebrationProps) {
  const soundOnImpact = useImpactSound(still ? undefined : kind);
  return (
    <span
      aria-hidden="true"
      onAnimationStart={soundOnImpact}
      className={cn(styles.art, kind === "brinde" && styles.toast, !still && styles.play, className)}
    >
      {kind === "moeda" ? <Coin /> : <Toast />}
    </span>
  );
}
