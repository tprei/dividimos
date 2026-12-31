"use client";

import { motion } from "framer-motion";
import { CloudOff, RefreshCw } from "lucide-react";
import { LOCKED_GROUP_TITLE, LockedGroupNotice } from "@/keys/ui/locked-group-notice";
import { Skeleton } from "@/shared/ui/skeleton";
import { Button } from "@/shared/ui/button";
import { SectionCard } from "@/shared/ui/section-card";
import { haptics } from "@/shared/device/haptics";
import { springs } from "@/shared/ui/animations";
import type { MoneyRead } from "@/groups/application/money-read";

export type PendingMoneyRead = Exclude<MoneyRead, "ready">;

export const MONEY_READ_LABEL: Record<PendingMoneyRead, string> = {
  loading: "Carregando saldos…",
  locked: LOCKED_GROUP_TITLE,
  error: "Não deu para abrir os saldos agora.",
};

export interface MoneyReadStateProps {
  status: PendingMoneyRead;
  /**
   * Shows "Tentar de novo" on the error state. Leave it out inside a link row:
   * the inline error then collapses to a short label that fits the amount slot.
   */
  onRetry?: () => void;
  retrying?: boolean;
  message?: string;
  /** `inline` takes an amount's slot in a row or strip; `card` takes a whole tab's content. */
  variant: "inline" | "card";
}

/** Stands in for money that isn't known yet, so it never reads as zero or settled. */
export function MoneyReadState({
  status,
  onRetry,
  retrying,
  message = MONEY_READ_LABEL.error,
  variant,
}: MoneyReadStateProps): React.JSX.Element {
  if (status === "locked") return <LockedGroupNotice variant={variant === "card" ? "full" : "row"} />;
  if (status === "loading") return variant === "card" ? <CardLoading /> : <InlineLoading />;
  return variant === "card" ? (
    <CardError message={message} onRetry={onRetry} retrying={retrying} />
  ) : (
    <InlineError message={message} onRetry={onRetry} retrying={retrying} />
  );
}

interface MoneyErrorProps {
  message: string;
  onRetry?: () => void;
  retrying?: boolean;
}

function retry(onRetry: () => void): void {
  haptics.tap();
  onRetry();
}

/** `bg-muted` nearly vanishes on cards and strips in dark mode; a foreground tint holds on any surface. */
const ON_SURFACE = "bg-foreground/10";

function InlineLoading() {
  return (
    <span role="status" className="flex h-5 items-center justify-end">
      <Skeleton className={`h-3.5 w-16 ${ON_SURFACE}`} />
      <span className="sr-only">{MONEY_READ_LABEL.loading}</span>
    </span>
  );
}

function InlineError({ message, onRetry, retrying }: MoneyErrorProps) {
  if (onRetry === undefined) {
    return (
      <span className="flex h-5 items-center gap-0.5 text-xs font-semibold tracking-tight whitespace-nowrap text-muted-foreground">
        <CloudOff aria-hidden="true" className="size-3 shrink-0" />
        <span aria-hidden="true">Não abriu</span>
        <span className="sr-only">{message}</span>
      </span>
    );
  }

  return (
    <span className="flex min-w-0 flex-wrap items-center justify-center gap-x-2 gap-y-1">
      <span role="alert" className="flex min-w-0 items-center gap-1 text-xs font-semibold text-muted-foreground">
        <CloudOff aria-hidden="true" className="size-3 shrink-0" />
        {message}
      </span>
      <Button
        variant="outline"
        size="sm"
        className="gap-1 rounded-md px-2 text-xs"
        pending={retrying}
        pendingLabel="Tentando…"
        onClick={() => retry(onRetry)}
      >
        <RefreshCw aria-hidden="true" className="size-3.5" />
        Tentar de novo
      </Button>
    </span>
  );
}

const CARD_ROWS = [
  { from: "w-20", to: "w-14", amount: "w-16" },
  { from: "w-16", to: "w-20", amount: "w-14" },
];

function CardLoading() {
  return (
    <div role="status" className="space-y-5">
      <span className="sr-only">{MONEY_READ_LABEL.loading}</span>
      <div aria-hidden="true" className="flex min-h-8 items-center justify-between gap-3">
        <Skeleton className="h-5 w-44 max-w-full" />
        <Skeleton className="h-8 w-16 shrink-0 rounded-control" />
      </div>
      <div aria-hidden="true">
        <div className="flex min-h-8 items-center pb-1">
          <Skeleton className="h-4 w-28" />
        </div>
        <SectionCard className="divide-y divide-border">
          {CARD_ROWS.map((row) => (
            <div key={row.from + row.to} className="flex min-h-11 items-center gap-2 px-3 py-2">
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                <Skeleton className={`size-6 shrink-0 rounded-full ${ON_SURFACE}`} />
                <Skeleton className={`h-3.5 ${row.from} ${ON_SURFACE}`} />
                <Skeleton className={`ml-5 h-3.5 ${row.to} ${ON_SURFACE}`} />
              </span>
              <Skeleton className={`h-3.5 shrink-0 ${row.amount} ${ON_SURFACE}`} />
              <Skeleton className={`h-8 w-16 shrink-0 rounded-control ${ON_SURFACE}`} />
            </div>
          ))}
        </SectionCard>
      </div>
    </div>
  );
}

function CardError({ message, onRetry, retrying }: MoneyErrorProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={springs.snappy}
      className="flex flex-col items-center px-6 py-10 text-center"
    >
      <div className="flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
        <CloudOff aria-hidden="true" className="size-6" />
      </div>
      <h3 role="alert" className="mt-3 max-w-72 text-base font-semibold text-balance">
        {message}
      </h3>
      {onRetry && (
        <Button
          variant="outline"
          className="mt-4 gap-2"
          pending={retrying}
          pendingLabel="Tentando…"
          onClick={() => retry(onRetry)}
        >
          <RefreshCw aria-hidden="true" />
          Tentar de novo
        </Button>
      )}
    </motion.div>
  );
}
