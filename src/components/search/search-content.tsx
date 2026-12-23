"use client";

import { useEffect, useMemo, useState, useDeferredValue, type ReactNode } from "react";
import { ListRow } from "@/components/ui/list-row";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { Money } from "@/components/shared/money";
import { Search, X } from "lucide-react";
import { DateTile } from "@/components/shared/date-tile";
import { GroupAvatar } from "@/components/shared/group-avatar";
import { SectionHeading } from "@/components/shared/section-heading";
import { UserAvatar } from "@/components/shared/user-avatar";
import { SectionCard } from "@/components/ui/section-card";
import { getGroupName, groupSizeLabel } from "@/lib/ledger/group-names";
import { lookupUserByHandle } from "@/lib/sync/mutations-group";
import { useAppStore } from "@/stores/app-store";
import type { GroupSnapshot, UserProfile } from "@/types/ledger";

const RECENT_GROUPS = 5;

function Results({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <SectionHeading title={title} />
      <SectionCard className="mt-3 divide-y divide-border">{children}</SectionCard>
    </section>
  );
}

export function SearchContent() {
  const [query, setQuery] = useState("");
  const [remoteResult, setRemoteResult] = useState<{
    query: string;
    user: UserProfile | null;
    failed: boolean;
  } | null>(null);

  const groups = useAppStore((state) => state.groups);
  const groupOrder = useAppStore((state) => state.groupOrder);
  const expenses = useAppStore((state) => state.expenses);
  const meId = useAppStore((state) => state.me?.id ?? null);

  const deferredQuery = useDeferredValue(query);
  const trimmed = deferredQuery.trim();
  const q = trimmed.toLowerCase();

  const typedTrimmed = query.trim();
  const typedQ = typedTrimmed.toLowerCase();
  const handleQuery = typedQ.startsWith("@") ? typedQ.slice(1) : typedQ;
  const isHandleQuery =
    (typedQ.startsWith("@") && handleQuery.length >= 3) ||
    /^[a-z0-9_]{3,30}$/.test(typedQ);
  const current = isHandleQuery && remoteResult?.query === typedQ ? remoteResult : null;
  const remoteUser = current && !current.failed ? current.user : null;
  const remoteFailed = current?.failed ?? false;

  useEffect(() => {
    if (!isHandleQuery) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const user = await lookupUserByHandle(handleQuery);
        if (!controller.signal.aborted) setRemoteResult({ query: typedQ, user, failed: false });
      } catch {
        if (!controller.signal.aborted) setRemoteResult({ query: typedQ, user: null, failed: true });
      }
    }, 500);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [typedQ, handleQuery, isHandleQuery]);

  const matchedGroups = useMemo(() => {
    return groupOrder
      .map((id) => groups[id])
      .filter((s): s is GroupSnapshot => Boolean(s))
      .filter(
        (s) =>
          s.group.kind === "group" &&
          s.group.name.toLowerCase().includes(q),
      )
      .slice(0, q ? undefined : RECENT_GROUPS);
  }, [groups, groupOrder, q]);

  const localMembers = useMemo(() => {
    if (!q) return [];
    const seen = new Set<string>();
    const list: UserProfile[] = [];
    for (const snapshot of Object.values(groups)) {
      for (const m of snapshot.members) {
        if (m.userId === meId || seen.has(m.userId)) continue;
        seen.add(m.userId);
        const nameMatch = m.user.name.toLowerCase().includes(q);
        const handleMatch = m.user.handle.toLowerCase().includes(q);
        if (nameMatch || handleMatch) {
          list.push(m.user);
        }
      }
    }
    return list;
  }, [groups, meId, q]);

  const matchedPeople = useMemo(() => {
    if (!q) return [];
    const result = [...localMembers];
    if (remoteUser && remoteUser.id !== meId && !result.some((u) => u.id === remoteUser.id)) {
      result.push(remoteUser);
    }
    return result;
  }, [localMembers, remoteUser, meId, q]);

  const matchedExpenses = useMemo(() => {
    if (!q) return [];
    return Object.values(expenses)
      .filter((exp) => {
        const titleMatch = exp.title.toLowerCase().includes(q);
        const merchantMatch =
          exp.merchantName?.toLowerCase().includes(q) ?? false;
        return titleMatch || merchantMatch;
      })
      .sort((a, b) => b.occurredOn.localeCompare(a.occurredOn));
  }, [expenses, q]);

  const hasResults =
    matchedGroups.length > 0 ||
    matchedPeople.length > 0 ||
    matchedExpenses.length > 0;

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

      {!trimmed && matchedGroups.length === 0 ? (
        <p className="mt-12 text-center text-sm text-muted-foreground">Grupos, contas ou @usuário</p>
      ) : !hasResults ? (
        <div className="mt-12 text-center">
          {remoteFailed ? (
            <>
              <p role="status" className="sr-only">Busca indisponível</p>
              <p className="text-sm font-semibold text-foreground">
                Não foi possível buscar esse @handle
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Verifique sua conexão e tente de novo.
              </p>
            </>
          ) : (
            isHandleQuery && !current ? <p role="status" className="text-sm text-muted-foreground">Buscando pessoa...</p> : <>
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
        <div className="mt-6 space-y-6">
          {matchedGroups.length > 0 && (
            <Results title={trimmed ? "Grupos" : "Grupos recentes"}>
              {matchedGroups.map((snapshot) => (
                <ListRow
                  key={snapshot.group.id}
                  href={`/app/groups/${snapshot.group.id}`}
                  title={snapshot.group.name}
                  subtitle={groupSizeLabel(snapshot)}
                  leading={<GroupAvatar name={snapshot.group.name} groupId={snapshot.group.id} avatar={snapshot.overview?.avatar} />}
                />
              ))}
            </Results>
          )}

          {matchedPeople.length > 0 && (
            <Results title="Pessoas">
              {matchedPeople.map((person) => (
                <ListRow
                  key={person.id}
                  href={`/app/conversations/${person.id}`}
                  title={person.name}
                  subtitle={`@${person.handle}`}
                  leading={<UserAvatar id={person.id} name={person.name} avatarUrl={person.avatarUrl} isBot={person.isBot} />}
                />
              ))}
            </Results>
          )}

          {matchedExpenses.length > 0 && (
            <Results title="Contas">
              {matchedExpenses.map((bill) => (
                <ListRow
                  key={bill.id}
                  href={`/app/bill/${bill.id}`}
                  title={bill.title}
                  subtitle={getGroupName(bill.groupId, groups, meId ?? undefined)}
                  leading={<DateTile date={bill.occurredOn} />}
                  amount={<Money cents={bill.totalCents} size="sm" />}
                  note={bill.merchantName ?? undefined}
                />
              ))}
            </Results>
          )}
        </div>
      )}
    </div>
  );
}
