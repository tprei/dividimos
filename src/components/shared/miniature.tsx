"use client";

import dynamic from "next/dynamic";
import { useRef, type ComponentType } from "react";
import { useOffscreenPause } from "@/components/scenery/use-offscreen-pause";
import { cn } from "@/lib/utils";
import styles from "./miniature.module.css";

export type MiniatureKind = "capivara" | "caramelo" | "kombi" | "papo" | "pizza" | "tucano";

const Blank = () => null;
const Loading = () => <i data-loading="" />;
const leaveBlank = () => ({ default: Blank });

const PIECES: Record<MiniatureKind, ComponentType> = {
  capivara: dynamic(
    () => import("@/components/miniatures/capivara").then((m) => ({ default: m.Capivara })).catch(leaveBlank),
    { ssr: false, loading: Loading },
  ),
  caramelo: dynamic(
    () => import("@/components/miniatures/caramelo").then((m) => ({ default: m.Caramelo })).catch(leaveBlank),
    { ssr: false, loading: Loading },
  ),
  kombi: dynamic(
    () => import("@/components/miniatures/kombi").then((m) => ({ default: m.Kombi })).catch(leaveBlank),
    { ssr: false, loading: Loading },
  ),
  papo: dynamic(
    () => import("@/components/miniatures/papo").then((m) => ({ default: m.Papo })).catch(leaveBlank),
    { ssr: false, loading: Loading },
  ),
  pizza: dynamic(
    () => import("@/components/miniatures/pizza").then((m) => ({ default: m.Pizza })).catch(leaveBlank),
    { ssr: false, loading: Loading },
  ),
  tucano: dynamic(
    () => import("@/components/miniatures/tucano").then((m) => ({ default: m.Tucano })).catch(leaveBlank),
    { ssr: false, loading: Loading },
  ),
};

interface MiniatureProps {
  kind: MiniatureKind;
  className?: string;
}

export function Miniature({ kind, className }: MiniatureProps) {
  const ref = useRef<HTMLSpanElement>(null);
  useOffscreenPause(ref);
  const Piece = PIECES[kind];
  return (
    <span ref={ref} aria-hidden="true" className={cn(styles.miniature, className)}>
      <Piece />
    </span>
  );
}
