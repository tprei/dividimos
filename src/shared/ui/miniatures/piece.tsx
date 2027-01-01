import Image from "next/image";
import type { ReactNode } from "react";
import { cn } from "@/shared/ui/cn";
import frame from "./piece.module.css";

export function Piece({ ground, children }: { ground: string; children: ReactNode }) {
  return (
    <span className={frame.piece}>
      <i className={cn(frame.ground, ground)} />
      {children}
    </span>
  );
}

interface LayerProps {
  className: string;
  src: string;
  width: number;
  height: number;
  children?: ReactNode;
}

export function Layer({ className, src, width, height, children }: LayerProps) {
  return (
    <span className={cn(frame.layer, className)}>
      <Image src={src} alt="" width={width} height={height} decoding="sync" />
      {children}
    </span>
  );
}
