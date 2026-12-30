"use client";

import { Plus, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { loadAllGroups } from "@/conversations/application/load-all-groups";
import { selectMyExpenseRows } from "@/expenses/application/expense-rows";
import { loadMyExpenses } from "@/expenses/application/load-expenses";
import { selectLedgerPositions } from "@/groups/application/money-read";
import { foldForSearch } from "@/people/domain/person-search";
import { useMe } from "@/people/ui/use-me";
import { ChargeHistoryList } from "@/settlements/ui/charge/charge-history-list";
import { useDeleteBill } from "@/settlements/ui/pay/use-delete-bill";
import { IDLE_READ } from "@/shared/kernel/read-state";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { Button } from "@/shared/ui/button";
import { EmptyState } from "@/shared/ui/empty-state";
import { Input } from "@/shared/ui/input";
import { BillCardSkeleton } from "@/shared/ui/skeleton";
import { SwipeTabs } from "@/shared/ui/swipe-tabs";
import { SyncErrorState } from "@/shared/ui/sync-error-state";
import { expenseMatches } from "@/shell/domain/search";
import { useAppStore } from "@/store/app-store";
import { MY_EXPENSES_READ_KEY } from "@/store/read-keys";
import { HistoryBills } from "./history-bills";

export type HistoryTab = "contas" | "cobrancas";

const TABS = [
  { value: "contas", label: "Contas" },
  { value: "cobrancas", label: "Cobranças" },
];

export function HistoryContent({ initialTab = "contas" }: { initialTab?: HistoryTab }) {
  const router = useRouter();
  const me = useMe();
  const hydrated = useAppStore((s) => s.hydrated);
  const bills = useAppStore(selectMyExpenseRows);
  const myExpenses = useAppStore((s) => s.myExpenses);
  const read = useAppStore((s) => s.reads[MY_EXPENSES_READ_KEY] ?? IDLE_READ);
  const ledgers = useAppStore((s) => selectLedgerPositions(s, s.groupOrder));
  const startedUpAt = useAppStore((s) => s.lastBootstrapAt);
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<HistoryTab>(initialTab);
  const { askToDelete, deleteBillDialog } = useDeleteBill();
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(() => {
    void loadMyExpenses().catch(() => {
      // Recorded as a failed read; the retry control renders it.
    });
  }, []);

  useEffect(() => {
    load();
    // One request for every group; the list below follows the ledgers it moves.
    void loadAllGroups().catch(() => undefined);
  }, [load]);

  const listed = useRef({ ledgers, startedUpAt });
  useEffect(() => {
    if (listed.current.ledgers === ledgers && listed.current.startedUpAt === startedUpAt) return;
    listed.current = { ledgers, startedUpAt };
    void loadMyExpenses().catch(() => {
      // Recorded as a failed read; the bills already listed stay.
    });
  }, [ledgers, startedUpAt]);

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

  const query = foldForSearch(search);
  const filtered = useMemo(() => (query ? bills.filter((bill) => expenseMatches(bill, query)) : bills), [bills, query]);

  // Cursor/total/complete record that a page was already read, so a cached
  // empty history renders as the empty state instead of flashing skeletons.
  const historyNeverLoaded = myExpenses.cursor === null && !myExpenses.complete && myExpenses.total === null;
  const readPending = read.status === "idle" || read.status === "loading";

  if (!hydrated || !me || (tab === "contas" && bills.length === 0 && readPending && historyNeverLoaded)) {
    return (
      <div className="mx-auto w-full max-w-lg space-y-6 px-4 py-6">
        {[1, 2, 3].map((i) => (
          <BillCardSkeleton key={i} />
        ))}
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-lg flex-1 flex-col px-4 pb-6 md:max-w-2xl">
      <SwipeTabs
        aria-label="Tipo de histórico"
        className="flex-1"
        value={tab}
        onChange={(value) => setTab(value === "contas" ? "contas" : "cobrancas")}
        options={TABS}
      >
        {tab === "contas" && bills.length > 0 && (
          <p className="mt-3 text-sm text-muted-foreground">
            {myExpenses.total === null
              ? "Alguns grupos não abriram"
              : `${myExpenses.total} conta${myExpenses.total === 1 ? "" : "s"} no total`}
          </p>
        )}

        <div aria-label="Contas" hidden={tab !== "contas"}>
          {tab === "contas" &&
            bills.length === 0 &&
            (read.status === "error" ? (
              <SyncErrorState message={requestErrorMessage(new RequestError(read.code))} onRetry={load} />
            ) : (
              <EmptyState
                miniature="pizza"
                title="Nenhuma conta por aqui"
                actionLabel="Nova conta"
                actionIcon={Plus}
                onAction={() => router.push("/app/bill/new")}
              />
            ))}
          {tab === "contas" && bills.length > 0 && (
            <>
              <div className="mt-3">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    aria-label="Buscar contas"
                    placeholder="Buscar contas"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="pl-9 pr-12"
                  />
                  {search && (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Limpar busca"
                      className="absolute right-0 top-0"
                      onClick={() => setSearch("")}
                    >
                      <X className="size-4" />
                    </Button>
                  )}
                </div>
              </div>

              {filtered.length === 0 ? (
                <EmptyState
                  miniature="lupa"
                  title="Nenhum resultado"
                  description={
                    myExpenses.complete && myExpenses.total !== null
                      ? `Nada com “${search.trim()}”.`
                      : `Nada com “${search.trim()}” nas contas carregadas.`
                  }
                  actionLabel="Limpar busca"
                  onAction={() => setSearch("")}
                />
              ) : (
                <HistoryBills
                  bills={filtered}
                  hasMore={!myExpenses.complete && myExpenses.cursor !== null}
                  loadingMore={loadingMore}
                  onLoadMore={handleLoadMore}
                  onDelete={askToDelete}
                />
              )}
            </>
          )}
        </div>

        <div aria-label="Cobranças" hidden={tab !== "cobrancas"}>
          {tab === "cobrancas" && <ChargeHistoryList />}
        </div>
      </SwipeTabs>

      {deleteBillDialog}
    </div>
  );
}
