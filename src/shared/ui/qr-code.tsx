"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { BrandMark } from "@/shared/ui/brand-mark";
import { Button } from "@/shared/ui/button";
import { QR_INK, QR_QUIET_ZONE, qrShape, type QrShape } from "@/shared/ui/qr-shape";
import { cn } from "@/shared/ui/cn";

const PENDING_MODULES = 45;
const LAST_FINDER = PENDING_MODULES - 7;
const FINDER_CORNERS = [
  [0, 0],
  [LAST_FINDER, 0],
  [0, LAST_FINDER],
] as const;
const PENDING_FINDERS = FINDER_CORNERS.map(
  ([x, y]) => `M${x} ${y}h7v7h-7zM${x + 1} ${y + 1}v5h5v-5zM${x + 2} ${y + 2}h3v3h-3z`,
).join("");
const PENDING_FIELD = `M8 0H${LAST_FINDER - 1}V8H${PENDING_MODULES}V${PENDING_MODULES}H8V${LAST_FINDER - 1}H0V8H8z`;

function viewBoxFor(modules: number): string {
  const side = modules + QR_QUIET_ZONE * 2;
  return `${-QR_QUIET_ZONE} ${-QR_QUIET_ZONE} ${side} ${side}`;
}

function PendingQrCode({ className }: { className?: string }) {
  const dots = useId();
  return (
    <div role="status" aria-label="Gerando QR code" className={cn("relative aspect-square max-w-full", className)}>
      <svg viewBox={viewBoxFor(PENDING_MODULES)} aria-hidden="true" className="block size-full" fill={QR_INK}>
        <pattern id={dots} width="2" height="2" patternUnits="userSpaceOnUse">
          <circle cx="0.5" cy="0.5" r="0.4" />
          <circle cx="1.5" cy="1.5" r="0.4" />
        </pattern>
        <path d={PENDING_FIELD} fill={`url(#${dots})`} fillOpacity="0.16" />
        <path d={PENDING_FINDERS} fillRule="evenodd" />
      </svg>
      <BrandMark state="looking" className="absolute top-1/2 left-1/2 size-1/4 -translate-1/2" />
    </div>
  );
}

export function QrCodeBlank({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex aspect-square w-full items-center justify-center px-3">
      <svg
        viewBox={viewBoxFor(PENDING_MODULES)}
        aria-hidden="true"
        className="absolute inset-0 size-full"
        fill={QR_INK}
        fillOpacity="0.12"
      >
        <path d={PENDING_FINDERS} fillRule="evenodd" />
      </svg>
      {children && <p className="relative text-center text-sm text-balance text-muted-foreground">{children}</p>}
    </div>
  );
}

export interface QrCodeProps {
  value: string | null;
  label: string;
  className?: string;
}

export function QrCode({ value, label, className }: QrCodeProps) {
  const [drawn, setDrawn] = useState<{ value: string; shape: QrShape | null } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (value === null) return;
    let current = true;
    qrShape(value).then(
      (shape) => {
        if (current) setDrawn({ value, shape });
      },
      () => {
        if (current) setDrawn({ value, shape: null });
      },
    );
    return () => {
      current = false;
    };
  }, [value, attempt]);

  if (value === null || drawn?.value !== value) return <PendingQrCode className={className} />;

  if (drawn.shape === null) {
    return (
      <div role="alert" className="flex flex-col items-center gap-2 p-2 text-center text-sm text-muted-foreground">
        <p>O QR code não carregou.</p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setDrawn(null);
            setAttempt((previous) => previous + 1);
          }}
        >
          Tentar de novo
        </Button>
      </div>
    );
  }

  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={viewBoxFor(drawn.shape.size)}
      shapeRendering="crispEdges"
      className={cn(
        "block aspect-square max-w-full motion-safe:animate-in motion-safe:duration-300 motion-safe:fade-in-0",
        className,
      )}
    >
      <path d={drawn.shape.path} fill={QR_INK} />
    </svg>
  );
}
