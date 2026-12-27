"use client";

import { Search, X } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { foldForSearch } from "@/people/domain/person-search";
import { Button } from "@/shared/ui/button";
import { IconButton } from "@/shared/ui/icon-button";
import { Input } from "@/shared/ui/input";
import { matchExpenses, matchGroups, matchPeople } from "@/shell/domain/search";
import { selectAggregateMoneyRead } from "@/groups/application/money-read";
import { useAppStore } from "@/store/app-store";
import { PersonLookupSkeleton, SearchResults } from "./search-results";
import { usePersonByHandle } from "./use-person-by-handle";

export function SearchContent() {
  const [query, setQuery] = useState("");
  const allGroups = useAppStore((state) => state.groups);
  const groupOrder = useAppStore((state) => state.groupOrder);
  const allExpenses = useAppStore((state) => state.expenses);
  const meId = useAppStore((state) => state.me?.id ?? null);

  const trimmed = useDeferredValue(query).trim();
  const q = foldForSearch(trimmed);
  const lookup = usePersonByHandle(query.trim().toLowerCase());
  const expensesPending = useAppStore(
    (state) =>
      state.bootstrapStatus === "idle" ||
      state.bootstrapStatus === "loading" ||
      selectAggregateMoneyRead(state) === "loading",
  );

  const groups = useMemo(() => matchGroups(allGroups, groupOrder, q), [allGroups, groupOrder, q]);
  const people = useMemo(() => matchPeople(allGroups, meId, q, lookup.person), [allGroups, meId, q, lookup.person]);
  const expenses = useMemo(() => matchExpenses(allExpenses, q), [allExpenses, q]);

  return (
    <div className="mx-auto max-w-lg px-4 py-6 md:max-w-2xl">
      <div className="relative">
        <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          aria-label="Buscar grupos, contas ou pessoas"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar grupos, contas, pessoas..."
          autoFocus
          className="h-12 rounded-2xl bg-card pl-10 pr-12 [&::-webkit-search-cancel-button]:appearance-none"
        />
        {query && (
          <IconButton
            onClick={() => setQuery("")}
            className="absolute right-1 top-1/2 -translate-y-1/2"
            aria-label="Limpar busca"
          >
            <X className="h-4 w-4" />
          </IconButton>
        )}
      </div>

      {!trimmed && groups.length === 0 ? (
        <p className="mt-12 text-center text-sm text-muted-foreground">Grupos, contas ou @usuário</p>
      ) : groups.length + people.length + expenses.length === 0 ? (
        <div className="mt-12 text-center">
          {lookup.failed && (
            <>
              <p role="status" className="sr-only">Busca indisponível</p>
              <p className="text-sm font-semibold text-foreground">
                Não foi possível buscar esse @handle
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Verifique sua conexão e tente de novo.
              </p>
              <Button variant="outline" size="sm" className="mt-3" onClick={lookup.retry}>
                Tentar de novo
              </Button>
            </>
          )}
          {(lookup.searching || expensesPending) && <PersonLookupSkeleton />}
          {!lookup.failed && !lookup.searching && !expensesPending && (
            <>
              <p className="text-sm font-semibold text-foreground">
                Nada encontrado
              </p>
              <p className="mx-auto mt-1 max-w-xs text-sm text-muted-foreground">
                Pra achar alguém que ainda não divide nada com você, digite o @ completo da pessoa.
              </p>
            </>
          )}
        </div>
      ) : (
        <SearchResults
          hasQuery={trimmed !== ""}
          groups={groups}
          people={people}
          expenses={expenses}
          allGroups={allGroups}
          meId={meId}
          searchingPerson={lookup.searching}
        />
      )}
    </div>
  );
}
