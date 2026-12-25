"use client";

import dynamic from "next/dynamic";
import { useRef, type ComponentType } from "react";
import type { SoundName } from "@/shared/device/sounds";
import { cn } from "@/shared/ui/cn";
import { useOffscreenPause } from "@/shared/ui/scenery/use-offscreen-pause";
import { useImpactSound } from "@/shared/ui/use-impact-sound";
import styles from "./miniature.module.css";

export type MiniatureKind =
  | "bau"
  | "cadeado"
  | "cadeira"
  | "capivara"
  | "caramelo"
  | "celular"
  | "chave"
  | "chinelo"
  | "cofrinho"
  | "kombi"
  | "lupa"
  | "maquininha"
  | "notinha"
  | "orelhao"
  | "papo"
  | "pizza"
  | "tucano";

const LOADERS: Record<MiniatureKind, () => Promise<{ default: ComponentType }>> = {
  bau: () => import("@/shared/ui/miniatures/bau").then((m) => ({ default: m.Bau })),
  cadeado: () => import("@/shared/ui/miniatures/cadeado").then((m) => ({ default: m.Cadeado })),
  cadeira: () => import("@/shared/ui/miniatures/cadeira").then((m) => ({ default: m.Cadeira })),
  capivara: () => import("@/shared/ui/miniatures/capivara").then((m) => ({ default: m.Capivara })),
  caramelo: () => import("@/shared/ui/miniatures/caramelo").then((m) => ({ default: m.Caramelo })),
  celular: () => import("@/shared/ui/miniatures/celular").then((m) => ({ default: m.Celular })),
  chave: () => import("@/shared/ui/miniatures/chave").then((m) => ({ default: m.Chave })),
  chinelo: () => import("@/shared/ui/miniatures/chinelo").then((m) => ({ default: m.Chinelo })),
  cofrinho: () => import("@/shared/ui/miniatures/cofrinho").then((m) => ({ default: m.Cofrinho })),
  kombi: () => import("@/shared/ui/miniatures/kombi").then((m) => ({ default: m.Kombi })),
  lupa: () => import("@/shared/ui/miniatures/lupa").then((m) => ({ default: m.Lupa })),
  maquininha: () => import("@/shared/ui/miniatures/maquininha").then((m) => ({ default: m.Maquininha })),
  notinha: () => import("@/shared/ui/miniatures/notinha").then((m) => ({ default: m.Notinha })),
  orelhao: () => import("@/shared/ui/miniatures/orelhao").then((m) => ({ default: m.Orelhao })),
  papo: () => import("@/shared/ui/miniatures/papo").then((m) => ({ default: m.Papo })),
  pizza: () => import("@/shared/ui/miniatures/pizza").then((m) => ({ default: m.Pizza })),
  tucano: () => import("@/shared/ui/miniatures/tucano").then((m) => ({ default: m.Tucano })),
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
  bau: lazyPiece("bau"),
  cadeado: lazyPiece("cadeado"),
  cadeira: lazyPiece("cadeira"),
  capivara: lazyPiece("capivara"),
  caramelo: lazyPiece("caramelo"),
  celular: lazyPiece("celular"),
  chave: lazyPiece("chave"),
  chinelo: lazyPiece("chinelo"),
  cofrinho: lazyPiece("cofrinho"),
  kombi: lazyPiece("kombi"),
  lupa: lazyPiece("lupa"),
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
  sound?: SoundName;
  className?: string;
}

export function Miniature({ kind, sound, className }: MiniatureProps) {
  const ref = useRef<HTMLSpanElement>(null);
  useOffscreenPause(ref);
  const soundOnImpact = useImpactSound(sound);
  const Piece = PIECES[kind];
  return (
    <span
      ref={ref}
      aria-hidden="true"
      onAnimationStart={soundOnImpact}
      className={cn(styles.miniature, className)}
    >
      <Piece />
    </span>
  );
}
