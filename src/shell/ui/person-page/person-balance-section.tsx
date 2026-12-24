"use client";

import { MessageSquare } from "lucide-react";
import { GroupAvatar } from "@/groups/ui/profile/group-avatar";
import { MoneyReadState } from "@/groups/ui/money-read-state";
import type { MoneyRead } from "@/groups/application/money-read";
import type { DebtRow } from "@/groups/domain/debts";
import type { GroupSnapshot } from "@/groups/domain/group";
import { AmountHeroCard } from "@/shared/ui/amount-hero-card";
import { ListRow } from "@/shared/ui/list-row";
import { Money } from "@/shared/ui/money";
import { SectionCard } from "@/shared/ui/section-card";
import { BrandMark } from "@/shared/ui/brand-mark";

function BalanceSummary({
  firstName,
  read,
  netCents,
  retrying,
  onRetry,
}: {
  firstName: string;
  read: MoneyRead;
  netCents: number;
  retrying: boolean;
  onRetry: () => void;
}) {
  if (read === "error") {
    return (
      <SectionCard className="flex min-h-14 items-center justify-center px-4 py-3">
        <MoneyReadState status="error" variant="inline" retrying={retrying} onRetry={onRetry} />
      </SectionCard>
    );
  }
  if (read !== "ready") {
    const title = `Saldo com ${firstName}`;
    return (
      <SectionCard className="flex min-h-14 items-center justify-between gap-3 px-4 py-3">
        <p title={title} className="min-w-0 truncate text-base font-semibold">{title}</p>
        <span className="shrink-0">
          <MoneyReadState status={read} variant="inline" />
        </span>
      </SectionCard>
    );
  }
  if (netCents === 0) {
    return (
      <SectionCard className="flex min-h-14 flex-col items-center gap-3 px-4 py-4">
        <BrandMark from="logo" state="even" className="size-12" />
        <p className="text-base font-semibold">Vocês estão quites</p>
      </SectionCard>
    );
  }
  return (
    <AmountHeroCard
      label={netCents > 0 ? `${firstName} te deve` : `Você deve pra ${firstName}`}
      cents={Math.abs(netCents)}
      tone={netCents > 0 ? "positive" : "negative"}
    />
  );
}

export function BalanceSection({
  firstName,
  read,
  balance,
  sharedGroups,
  retrying,
  onRetry,
}: {
  firstName: string;
  read: MoneyRead;
  balance: { netCents: number; rows: DebtRow[] };
  sharedGroups: GroupSnapshot[];
  retrying: boolean;
  onRetry: () => void;
}) {
  const { netCents, rows } = balance;
  return (
    <section aria-label="Saldo" aria-busy={read === "loading" || undefined} className="space-y-2">
      <BalanceSummary firstName={firstName} read={read} netCents={netCents} retrying={retrying} onRetry={onRetry} />
      {read === "ready" && rows.length > 0 && (
        <SectionCard>
          {rows.map((row) => {
            const subtitle = row.direction === "owed" ? `${firstName} te deve` : "Você deve";
            const trailing = (
              <Money cents={row.amountCents} size="sm" tone={row.direction === "owed" ? "positive" : "negative"} />
            );
            const key = `${row.groupId}:${row.direction}`;
            if (row.isDm) {
              return (
                <ListRow
                  key={key}
                  title="Conversa direta"
                  subtitle={subtitle}
                  trailingAlign="center"
                  leading={
                    <span aria-hidden="true" className="flex size-8 items-center justify-center rounded-full bg-muted text-muted-foreground">
                      <MessageSquare className="size-4" />
                    </span>
                  }
                  trailing={trailing}
                />
              );
            }
            return (
              <ListRow
                key={key}
                href={`/app/groups/${row.groupId}`}
                title={row.groupName}
                subtitle={subtitle}
                trailingAlign="center"
                leading={
                  <GroupAvatar
                    name={row.groupName}
                    groupId={row.groupId}
                    avatar={sharedGroups.find((snapshot) => snapshot.group.id === row.groupId)?.overview?.avatar}
                    size="sm"
                  />
                }
                trailing={trailing}
              />
            );
          })}
        </SectionCard>
      )}
    </section>
  );
}
