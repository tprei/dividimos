import { Receipt, Users } from "lucide-react";
import type { Person } from "@/people/domain/person";
import { UserAvatar } from "@/people/ui/user-avatar";
import { ListRow } from "@/shared/ui/list-row";
import { ContactRowSkeleton } from "@/shared/ui/skeleton";
import { Money } from "@/shared/ui/money";
import type { matchExpenses, matchGroups } from "@/shell/domain/search";

type SearchResultsProps = {
  /** Before anything is typed the list shows the latest groups. */
  hasQuery: boolean;
  groups: ReturnType<typeof matchGroups>;
  people: Person[];
  expenses: ReturnType<typeof matchExpenses>;
  searchingPerson: boolean;
};

export function PersonLookupSkeleton() {
  return (
    <div role="status" aria-label="Buscando…" className="overflow-hidden rounded-2xl border border-border bg-card">
      <ContactRowSkeleton />
    </div>
  );
}

export function SearchResults({ hasQuery, groups, people, expenses, searchingPerson }: SearchResultsProps) {
  return (
    <div className="mt-6 space-y-6">
      {groups.length > 0 && (
        <div>
          <h2 className="text-lg font-bold">
            {hasQuery ? "Grupos" : "Grupos recentes"}
          </h2>
          <div className="mt-3 overflow-hidden rounded-2xl border border-border bg-card divide-y">
            {groups.slice(0, hasQuery ? undefined : 5).map((group) => (
              <ListRow key={group.id} href={`/app/groups/${group.id}`} title={group.name} subtitle={`${group.memberCount} ${group.memberCount === 1 ? "membro" : "membros"}`} leading={<Users className="size-5 text-primary" />} />
            ))}
          </div>
        </div>
      )}

      {people.length > 0 && (
        <div>
          <h2 className="text-lg font-bold">
            Pessoas
          </h2>
          <div className="mt-3 overflow-hidden rounded-2xl border border-border bg-card divide-y">
            {people.map((person) => (
              <ListRow key={person.id} href={`/app/conversations/${person.id}`} title={person.name} subtitle={`@${person.handle}`} leading={<UserAvatar id={person.id} name={person.name} avatarUrl={person.avatarUrl} size="sm" isBot={person.isBot} />} />
            ))}
          </div>
        </div>
      )}

      {expenses.length > 0 && (
        <div>
          <h2 className="text-lg font-bold">
            Contas
          </h2>
          <div className="mt-3 overflow-hidden rounded-2xl border border-border bg-card divide-y">
            {expenses.map((exp) => (
              <ListRow key={exp.id} href={`/app/bill/${exp.id}`} title={exp.title} subtitle={exp.merchantName ? `${exp.merchantName} · ${exp.groupName}` : exp.groupName} leading={<Receipt className="size-5 text-muted-foreground" />} trailing={<Money cents={exp.totalCents} className="text-sm font-semibold" />} />
            ))}
          </div>
        </div>
      )}
      {searchingPerson && <PersonLookupSkeleton />}
    </div>
  );
}
