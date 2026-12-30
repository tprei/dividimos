import type { BalanceRow } from "@/ledger/domain/balances";
import { displayNames } from "@/people/domain/display-name";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { UserAvatar } from "@/people/ui/user-avatar";
import { departedStatus, type SettlementPerson } from "@/settlements/domain/settlement-people";
import { formatBRL } from "@/shared/kernel/cents";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";
import { SectionCard } from "@/shared/ui/section-card";
import { SectionHeading } from "@/shared/ui/section-heading";

// Keeps a bar visible for someone who owes cents in a group that owes thousands.
const MIN_BAR_PERCENT = 3;

interface BalanceBarsProps {
  balances: BalanceRow[];
  people: SettlementPerson[];
  viewerId: string;
}

/** One bar per person around a middle line: debts grow to the left, credits to the right. */
export function BalanceBars({ balances, people, viewerId }: BalanceBarsProps) {
  const peopleById = new Map(people.map((person) => [person.id, person]));
  const labels = displayNames(people, { style: "short", viewerId });
  const open = balances.filter((balance) => balance.netCents !== 0).sort((a, b) => b.netCents - a.netCents);
  const largest = Math.max(...open.map((balance) => Math.abs(balance.netCents)));

  return (
    <section aria-label="Saldo de cada um">
      <SectionHeading title="Saldo de cada um" />
      <SectionCard className="px-3 pb-1">
        <div aria-hidden="true" className="flex justify-between pt-2.5 text-xs font-semibold">
          <span className="text-destructive-text">Paga</span>
          <span className="text-success-text">Recebe</span>
        </div>
        <ul>
          {open.map((balance) => {
            const person = peopleById.get(balance.participantId);
            if (!person) return null;
            return (
              <BalanceBar
                key={person.id}
                person={person}
                label={labels.get(person.id) ?? person.name}
                netCents={balance.netCents}
                percent={(Math.abs(balance.netCents) / largest) * 100}
              />
            );
          })}
        </ul>
      </SectionCard>
    </section>
  );
}

function BalanceBar({
  person,
  label,
  netCents,
  percent,
}: {
  person: SettlementPerson;
  label: string;
  netCents: number;
  percent: number;
}) {
  const receives = netCents > 0;
  const status = departedStatus(person);
  const name = (
    <span className="flex max-w-full min-w-0 items-center gap-2">
      {person.isGuest ? (
        <GuestAvatar id={person.id} name={person.name} size="xs" />
      ) : (
        <UserAvatar id={person.id} name={person.name} avatarUrl={person.avatarUrl} size="xs" />
      )}
      <span className="min-w-0">
        <span title={person.name} className="block truncate text-sm font-semibold">
          {label}
        </span>
        {status && <span className="block text-xs text-muted-foreground">{status}</span>}
      </span>
    </span>
  );
  const amount = (
    <>
      <Money cents={netCents} signed size="sm" />
      <span
        aria-hidden="true"
        className={cn("h-1.5 rounded-full", receives ? "bg-success" : "bg-destructive/75")}
        style={{ width: `${Math.max(MIN_BAR_PERCENT, percent)}%` }}
      />
    </>
  );
  const side = "my-1.5 flex min-w-0 flex-col justify-center gap-1";
  return (
    <li className="border-t border-border first:border-t-0">
      <span className="sr-only">
        {`${label} ${receives ? "recebe" : "paga"} ${formatBRL(Math.abs(netCents))}${status ? `, ${status}` : ""}`}
      </span>
      <div aria-hidden="true" className="grid min-h-12 grid-cols-2">
        <div className={cn(side, "items-end border-r border-border pr-2.5")}>{receives ? name : amount}</div>
        <div className={cn(side, "items-start pl-2.5")}>{receives ? amount : name}</div>
      </div>
    </li>
  );
}
