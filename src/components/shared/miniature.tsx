"use client";

import dynamic from "next/dynamic";
import { useRef, type ComponentType } from "react";
import { useOffscreenPause } from "@/components/scenery/use-offscreen-pause";
import { cn } from "@/lib/utils";
import styles from "./miniature.module.css";

export type MiniatureKind =
  | "cadeado"
  | "capivara"
  | "caramelo"
  | "kombi"
  | "maquininha"
  | "notinha"
  | "orelhao"
  | "papo"
  | "pizza"
  | "tucano";

const LOADERS: Record<MiniatureKind, () => Promise<{ default: ComponentType }>> = {
  cadeado: () => import("@/components/miniatures/cadeado").then((m) => ({ default: m.Cadeado })),
  capivara: () => import("@/components/miniatures/capivara").then((m) => ({ default: m.Capivara })),
  caramelo: () => import("@/components/miniatures/caramelo").then((m) => ({ default: m.Caramelo })),
  kombi: () => import("@/components/miniatures/kombi").then((m) => ({ default: m.Kombi })),
  maquininha: () => import("@/components/miniatures/maquininha").then((m) => ({ default: m.Maquininha })),
  notinha: () => import("@/components/miniatures/notinha").then((m) => ({ default: m.Notinha })),
  orelhao: () => import("@/components/miniatures/orelhao").then((m) => ({ default: m.Orelhao })),
  papo: () => import("@/components/miniatures/papo").then((m) => ({ default: m.Papo })),
  pizza: () => import("@/components/miniatures/pizza").then((m) => ({ default: m.Pizza })),
  tucano: () => import("@/components/miniatures/tucano").then((m) => ({ default: m.Tucano })),
};

const Blank = () => null;
const Loading = () => <i data-loading="" />;

function loadPiece(kind: MiniatureKind): Promise<{ default: ComponentType }> {
  return LOADERS[kind]().catch(() => ({ default: Blank }));
}

function lazyPiece(kind: MiniatureKind): ComponentType {
  return dynamic(() => loadPiece(kind), { ssr: false, loading: Loading });
}

const PIECES: Record<MiniatureKind, ComponentType> = {
  cadeado: lazyPiece("cadeado"),
  capivara: lazyPiece("capivara"),
  caramelo: lazyPiece("caramelo"),
  kombi: lazyPiece("kombi"),
  maquininha: lazyPiece("maquininha"),
  notinha: lazyPiece("notinha"),
  orelhao: lazyPiece("orelhao"),
  papo: lazyPiece("papo"),
  pizza: lazyPiece("pizza"),
  tucano: lazyPiece("tucano"),
};

export function preloadMiniature(kind: MiniatureKind): void {
  void loadPiece(kind);
}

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
