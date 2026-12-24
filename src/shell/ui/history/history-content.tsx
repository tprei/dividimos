"use client";

import { Receipt, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { selectMyExpenseRows } from "@/expenses/application/expense-rows";
import { loadMyExpenses } from "@/expenses/application/load-expenses";
import { useMe } from "@/people/ui/use-me";
import { ChargeHistoryList } from "@/settlements/ui/charge/charge-history-list";
import { IDLE_READ } from "@/shared/kernel/read-state";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { Button } from "@/shared/ui/button";
import { EmptyState } from "@/shared/ui/empty-state";
import { Input } from "@/shared/ui/input";
import { SegmentedControl } from "@/shared/ui/segmented-control";
import { BillCardSkeleton } from "@/shared/ui/skeleton";
import { SyncErrorState } from "@/shared/ui/sync-error-state";
import { useAppStore } from "@/store/app-store";
import { MY_EXPENSES_READ_KEY } from "@/store/read-keys";
import { DeleteExpenseDialog } from "./delete-expense-dialog";
import { HistoryBills } from "./history-bills";

export function HistoryContent() {
  const router = useRouter();
  const me = useMe();
  const hydrated = useAppStore((s) => s.hydrated);
  const bills = useAppStore(selectMyExpenseRows);
  const myExpenses = useAppStore((s) => s.myExpenses);
  const read = useAppStore((s) => s.reads[MY_EXPENSES_READ_KEY] ?? IDLE_READ);
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<"contas" | "cobrancas">("contas");
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(() => {
    void loadMyExpenses().catch(() => {
      // Recorded as a failed read; the retry control renders it.
    });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleLoadMore = useCallback(async () => {
    const cursor = useAppStore.getState().myExpenses.cursor;
    if (cursor === null || loadingMore) return;
    setLoadingMore(true);
    try {
      await loadMyExpenses(cursor);
    } catch (error) {
      toast.error(requestErrorMessage(error));
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore]);

  const query = search.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      query
        ? bills.filter(
            (bill) =>
              bill.title.toLowerCase().includes(query) ||
              (bill.merchantName?.toLowerCase().includes(query) ?? false),
          )
        : bills,
    [bills, query],
  );

  // Cursor/total/complete record that a page was already read, so a cached
  // empty history renders as the empty state instead of flashing skeletons.
  const historyNeverLoaded =
    myExpenses.cursor === null && !myExpenses.complete && myExpenses.total === null;
  const readPending = read.status === "idle" || read.status === "loading";

  if (!hydrated || !me || (bills.length === 0 && readPending && historyNeverLoaded)) {
    return (
      <div className="mx-auto max-w-lg space-y-6 px-4 py-6">
        {[1, 2, 3].map((i) => (
          <BillCardSkeleton key={i} />
        ))}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg px-4 pb-6 md:max-w-2xl">
      <SegmentedControl
        aria-label="Tipo de histórico"
        value={tab}
        onChange={(value) => setTab(value === "contas" ? "contas" : "cobrancas")}
        options={[{ value: "contas", label: "Contas" }, { value: "cobrancas", label: "Cobranças" }]}
      />
      {tab === "contas" && myExpenses.total !== null && <p className="mt-3 text-sm text-muted-foreground">{myExpenses.total} conta{myExpenses.total === 1 ? "" : "s"} no total</p>}

      <div
        aria-label="Contas"
        hidden={tab !== "contas"}
      >
        {tab === "contas" && (
          <>
            <div className="mt-6">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  aria-label="Buscar contas"
                  placeholder="Buscar contas"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-9 pr-12"
                />
                {search && <Button variant="ghost" size="icon" aria-label="Limpar busca" className="absolute right-0 top-0" onClick={() => setSearch("")}><X className="size-4" /></Button>}
              </div>
            </div>

            {filtered.length === 0 && read.status === "error" && bills.length === 0 ? (
              <SyncErrorState
                message={requestErrorMessage(new RequestError(read.code))}
                onRetry={load}
              />
            ) : filtered.length === 0 ? (
              <EmptyState
                icon={Receipt}
                title={query ? "Nenhum resultado" : "Nenhuma conta por aqui"}
                description={
                  query
                    ? myExpenses.complete
                      ? `Sem resultados para "${search}".`
                      : `Sem resultados para "${search}" nas contas carregadas.`
                    : "As contas divididas ficam aqui."
                }
                actionLabel={query ? undefined : "Nova conta"}
                onAction={query ? undefined : () => router.push("/app/bill/new")}
              />
            ) : (
              <HistoryBills
                bills={filtered}
                hasMore={!myExpenses.complete && myExpenses.cursor !== null}
                loadingMore={loadingMore}
                onLoadMore={handleLoadMore}
                onDelete={setDeleteTarget}
              />
            )}
          </>
        )}
      </div>

      <div
        aria-label="Cobranças"
        hidden={tab !== "cobrancas"}
      >
        {tab === "cobrancas" && <ChargeHistoryList embedded />}
      </div>

      <DeleteExpenseDialog expenseId={deleteTarget} onClose={() => setDeleteTarget(null)} />
    </div>
  );
}
