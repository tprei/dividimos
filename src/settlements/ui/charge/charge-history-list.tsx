"use client";

import { motion } from "framer-motion";
import { QrCode } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { AmountHeroCard } from "@/shared/ui/amount-hero-card";
import { EmptyState } from "@/shared/ui/empty-state";
import { staggerContainer } from "@/shared/ui/animations";
import { loadCharges } from "@/settlements/application/load-charges";
import { retryPendingChargeCancellations } from "@/settlements/application/charge-someone";
import toast from "react-hot-toast";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { SyncErrorState } from "@/shared/ui/sync-error-state";
import { Button } from "@/shared/ui/button";
import { Skeleton } from "@/shared/ui/skeleton";
import { SectionCard } from "@/shared/ui/section-card";
import { useAppStore } from "@/store/app-store";
import { CHARGES_READ_KEY } from "@/store/read-keys";
import { IDLE_READ } from "@/shared/kernel/read-state";
import { ChargeHistoryRow } from "./charge-history-row";
import { useQuickChargeStarter } from "./use-quick-charge-starter";

function ChargeHistorySkeleton() {
  return (
    <div
      role="status"
      className="mt-8 divide-y divide-border rounded-2xl border bg-card"
      aria-label="Carregando cobranças"
    >
      {[1, 2, 3].map((item) => (
        <div key={item} className="p-3">
          <div className="flex items-center gap-3">
            <Skeleton className="h-9 w-9 rounded-full" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-20" />
            </div>
            <Skeleton className="h-4 w-16" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function ChargeHistoryList() {
  const quickCharge = useQuickChargeStarter();
  const charges = useAppStore((state) => state.vendorCharges);
  const summary = useAppStore((state) => state.chargeSummary);
  const read = useAppStore((state) => state.reads[CHARGES_READ_KEY] ?? IDLE_READ);
  const [loadingMore, setLoadingMore] = useState(false);
  const load = useCallback(async () => {
    await retryPendingChargeCancellations();
    await loadCharges();
  }, []);

  const [retrying, setRetrying] = useState(false);
  const retry = useCallback(() => {
    setRetrying(true);
    void load()
      .catch(() => {})
      .finally(() => setRetrying(false));
  }, [load]);

  useEffect(() => {
    void load().catch(() => {
      // The store records the failure; the retry control renders it.
    });
  }, [load]);
  const handleLoadMore = useCallback(async () => {
    const cursor = useAppStore.getState().chargeSummary.cursor;
    if (cursor === null || loadingMore) return;
    setLoadingMore(true);
    try {
      await loadCharges(cursor);
    } catch (error) {
      toast.error(requestErrorMessage(error));
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore]);

  // The total sums the whole Sao Paulo day on this device: summing the loaded page would
  // undercount, and a local midnight would use the device's timezone instead of Sao Paulo's.
  const receivedToday = summary.receivedTodayCents;
  const receivedCount = summary.receivedCount ?? charges.filter((charge) => charge.status === "received").length;
  const chargeCount = summary.total ?? charges.length;
  const isReading = read.status === "idle" || read.status === "loading";
  const isInitialLoad = charges.length === 0 && summary.total === null && !summary.complete && isReading;
  return (
    <div className="mt-5">
      {quickCharge.surfaces}
      <div role="status">
        {receivedToday === null && !isReading ? (
          <SectionCard className="mt-4 p-5">
            <p className="text-sm font-semibold text-muted-foreground">Recebido hoje</p>
            <p className="mt-2 text-lg font-bold leading-tight">Total indisponível</p>
          </SectionCard>
        ) : !isInitialLoad && (receivedToday === null || receivedToday > 0) ? (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mt-4">
            <AmountHeroCard label="Recebido hoje" cents={receivedToday} tone="positive" />
          </motion.div>
        ) : null}
      </div>

      {isInitialLoad ? (
        <ChargeHistorySkeleton />
      ) : charges.length === 0 && read.status === "error" ? (
        <SyncErrorState
          message={requestErrorMessage(new RequestError(read.code))}
          retrying={retrying}
          onRetry={retry}
        />
      ) : charges.length === 0 ? (
        <EmptyState
          miniature="caramelo"
          title="Nenhuma cobrança ainda"
          description="Mostre um QR de Pix com o valor pra alguém pagar na hora."
          actionLabel="Cobrar rápido"
          actionIcon={QrCode}
          onAction={quickCharge.start}
        />
      ) : (
        <>
          <p className="mt-4 text-sm text-muted-foreground">
            {receivedCount} recebida{receivedCount !== 1 ? "s" : ""} de {chargeCount} cobrança
            {chargeCount !== 1 ? "s" : ""}
          </p>
          <motion.div
            variants={staggerContainer}
            initial="hidden"
            animate="visible"
            className="mt-3 divide-y divide-border overflow-hidden rounded-2xl border bg-card"
          >
            {charges.map((charge, index) => (
              <ChargeHistoryRow key={charge.id} charge={charge} index={index} />
            ))}
          </motion.div>
          {!summary.complete && summary.cursor !== null && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleLoadMore}
              pending={loadingMore}
              pendingLabel="Carregando…"
              className="mt-3 w-full"
            >
              Carregar mais
            </Button>
          )}
        </>
      )}
    </div>
  );
}
