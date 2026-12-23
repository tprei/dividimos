"use client";

import { GuestAvatar } from "@/components/shared/guest-avatar";
import { Money } from "@/components/shared/money";
import { SectionHeading } from "@/components/shared/section-heading";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Chip } from "@/components/ui/chip";
import { PillButton } from "@/components/ui/pill-button";
import type { Participant } from "@/types/ledger";
import { displayNames } from "@/lib/people";
import { cn } from "@/lib/utils";

interface ExpenseParticipantListProps {
  participants: Participant[];
  meId: string | null;
  invitedUserIds: ReadonlySet<string>;
  onInviteGuest?: (participant: Participant, anchor: HTMLButtonElement) => void;
  showHeading?: boolean;
  historical?: boolean;
}

export function ExpenseParticipantList({
  participants,
  meId,
  invitedUserIds,
  onInviteGuest,
  showHeading = true,
  historical = false,
}: ExpenseParticipantListProps) {
  const names = displayNames(participants.map((p) => ({
    id: p.user?.id ?? p.guest?.id ?? String(p.participantIndex),
    name: p.user?.name ?? p.guest?.displayName ?? "Alguém",
    handle: p.user?.handle, isGuest: p.kind === "guest",
  })), { style: "full", viewerId: meId ?? undefined });
  return (
    <section className={showHeading ? "mt-6" : undefined}>
      {showHeading && <SectionHeading title="Parte de cada um" />}
      <ul
        aria-label="Participantes"
        className="divide-y divide-border overflow-hidden rounded-2xl border bg-card"
      >
        {participants.map((participant) => {
          const name = participant.user?.name ?? participant.guest?.displayName ?? "Alguém";
          const label = names.get(participant.user?.id ?? participant.guest?.id ?? String(participant.participantIndex)) ?? name;
          const balanceCents = participant.paidCents - participant.shareCents;
          const invited = participant.user !== null && invitedUserIds.has(participant.user.id);
          return (
            <li
              key={participant.participantIndex}
              className="flex items-center gap-3 px-3 py-2.5"
            >
              {participant.guest ? (
                <GuestAvatar id={participant.guest.id} name={name} size="sm" />
              ) : (
                <UserAvatar
                  id={participant.user?.id ?? name}
                  name={name}
                  avatarUrl={participant.user?.avatarUrl}
                  size="sm"
                  isBot={participant.user?.isBot}
                />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span title={label} className="truncate text-base font-semibold leading-5 text-foreground">
                      {label}
                    </span>
                    {invited && <Chip tone="warning">Convite pendente</Chip>}
                    {participant.guest && <Chip tone="guest">Convidado</Chip>}
                  </span>
                  <Money
                    cents={participant.shareCents}
                    size="sm"
                    tone={!historical && participant.paidCents === 0 && balanceCents < 0 ? "negative" : "neutral"}
                    label={historical ? `Consumo de ${name} nessa conta excluída` : `Parte de ${name} nessa conta`}
                    className={cn("shrink-0 font-semibold leading-5", historical && "text-muted-foreground")}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-2 text-xs leading-4 text-muted-foreground">
                  {participant.paidCents > 0 && (
                    <p>Pagou <Money cents={participant.paidCents} className="text-xs" /></p>
                  )}
                  {!historical && participant.paidCents > 0 && balanceCents !== 0 && (
                    <p className="ml-auto">
                      {balanceCents > 0 ? "recebe" : "deve"}{" "}
                      <Money cents={Math.abs(balanceCents)} tone={balanceCents > 0 ? "positive" : "negative"} className="text-xs" />
                    </p>
                  )}
                  {participant.guest?.claimedBy === null && onInviteGuest && (
                    <PillButton
                      tone="outline"
                      aria-label={`Convidar ${name}`}
                      className="-my-3.5"
                      onClick={(event) => onInviteGuest(participant, event.currentTarget)}
                    >
                      Convidar
                    </PillButton>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
