import type { ReactNode } from "react";
import { getGroupName, groupSizeLabel } from "@/groups/domain/event-names";
import type { GroupSnapshot } from "@/groups/domain/group";
import { GroupAvatar } from "@/groups/ui/profile/group-avatar";
import type { Person } from "@/people/domain/person";
import { UserAvatar } from "@/people/ui/user-avatar";
import { DateTile } from "@/shared/ui/date-tile";
import { ListRow } from "@/shared/ui/list-row";
import { SectionCard } from "@/shared/ui/section-card";
import { SectionHeading } from "@/shared/ui/section-heading";
import { ContactRowSkeleton } from "@/shared/ui/skeleton";
import { Money } from "@/shared/ui/money";
import type { matchExpenses, matchGroups } from "@/shell/domain/search";

type SearchResultsProps = {
  /** Before anything is typed the list shows the latest groups. */
  hasQuery: boolean;
  groups: ReturnType<typeof matchGroups>;
  people: Person[];
  expenses: ReturnType<typeof matchExpenses>;
  allGroups: Record<string, GroupSnapshot>;
  meId: string | null;
  searchingPerson: boolean;
};

function Results({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <SectionHeading title={title} />
      <SectionCard className="mt-1">{children}</SectionCard>
    </section>
  );
}

export function PersonLookupSkeleton() {
  return (
    <div role="status" aria-label="Buscando…" className="overflow-hidden rounded-2xl border border-border bg-card">
      <ContactRowSkeleton />
    </div>
  );
}

export function SearchResults({
  hasQuery,
  groups,
  people,
  expenses,
  allGroups,
  meId,
  searchingPerson,
}: SearchResultsProps) {
  return (
    <div className="mt-6 space-y-6">
      {groups.length > 0 && (
        <Results title={hasQuery ? "Grupos" : "Grupos recentes"}>
          {groups.map((snapshot) => (
            <ListRow
              key={snapshot.group.id}
              href={`/app/groups/${snapshot.group.id}`}
              title={snapshot.group.name}
              subtitle={groupSizeLabel(snapshot)}
              leading={
                <GroupAvatar
                  name={snapshot.group.name}
                  groupId={snapshot.group.id}
                  avatar={snapshot.overview?.avatar}
                />
              }
            />
          ))}
        </Results>
      )}

      {people.length > 0 && (
        <Results title="Pessoas">
          {people.map((person) => (
            <ListRow
              key={person.id}
              href={`/app/conversations/${person.id}`}
              title={person.name}
              subtitle={`@${person.handle}`}
              leading={
                <UserAvatar id={person.id} name={person.name} avatarUrl={person.avatarUrl} isBot={person.isBot} />
              }
            />
          ))}
        </Results>
      )}

      {expenses.length > 0 && (
        <Results title="Contas">
          {expenses.map((bill) => (
            <ListRow
              key={bill.id}
              href={`/app/bill/${bill.id}`}
              title={bill.title}
              subtitle={getGroupName(bill.groupId, allGroups, meId ?? undefined)}
              leading={<DateTile date={bill.occurredOn} />}
              amount={<Money cents={bill.totalCents} size="sm" />}
              note={bill.merchantName ?? undefined}
            />
          ))}
        </Results>
      )}
      {searchingPerson && <PersonLookupSkeleton />}
    </div>
  );
}
