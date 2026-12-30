"use client";

import { GuestAvatar } from "@/people/ui/guest-avatar";
import { Money } from "@/shared/ui/money";
import { UserAvatar } from "@/people/ui/user-avatar";
import { Chip } from "@/shared/ui/chip";
import { InviteButton } from "@/shared/ui/invite-button";
import type { Participant } from "@/ledger/domain/expense-record";
import { displayNames } from "@/people/domain/display-name";
import { cn } from "@/shared/ui/cn";
import { SectionHeading } from "@/shared/ui/section-heading";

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
  const names = displayNames(
    participants.map((p) => ({
      id: p.user?.id ?? p.guest?.id ?? String(p.participantIndex),
      name: p.user?.name ?? p.guest?.displayName ?? "Alguém",
      handle: p.user?.handle,
      isGuest: p.kind === "guest",
    })),
    { style: "full", viewerId: meId ?? undefined },
  );
  return (
    <section className={showHeading ? "mt-6" : undefined}>
      {showHeading && <SectionHeading title="Parte de cada um" />}
      <ul aria-label="Participantes" className="divide-y divide-border overflow-hidden rounded-2xl border bg-card">
        {participants.map((participant) => {
          const name = participant.user?.name ?? participant.guest?.displayName ?? "Alguém";
          const label =
            names.get(participant.user?.id ?? participant.guest?.id ?? String(participant.participantIndex)) ?? name;
          const unclaimedGuest = participant.user === null ? participant.guest : null;
          const balanceCents = participant.paidCents - participant.shareCents;
          const invited = participant.user !== null && invitedUserIds.has(participant.user.id);
          return (
            <li key={participant.participantIndex} className="flex items-center gap-3 px-3 py-2.5">
              {unclaimedGuest ? (
                <GuestAvatar id={unclaimedGuest.id} name={name} size="sm" />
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
                <div className="flex items-center justify-between gap-x-2 gap-y-1 large-text:flex-wrap">
                  <span className="flex min-w-0 items-center gap-1.5 large-text:flex-wrap">
                    <span title={label} className="truncate text-base font-semibold leading-5 text-foreground">
                      {label}
                    </span>
                    {invited && <Chip tone="warning">Convite pendente</Chip>}
                    {unclaimedGuest && <Chip tone="guest">Convidado</Chip>}
                  </span>
                  <Money
                    cents={participant.shareCents}
                    size="sm"
                    tone={!historical && participant.paidCents === 0 && balanceCents < 0 ? "negative" : "neutral"}
                    label={historical ? `Consumo de ${name} nessa conta excluída` : `Parte de ${name} nessa conta`}
                    className={cn("ml-auto shrink-0 font-semibold leading-5", historical && "text-muted-foreground")}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-2 text-xs leading-4 text-muted-foreground">
                  {participant.paidCents > 0 && (
                    <p>
                      Pagou <Money cents={participant.paidCents} className="text-xs" />
                    </p>
                  )}
                  {!historical && participant.paidCents > 0 && balanceCents !== 0 && (
                    <p className="ml-auto">
                      {balanceCents > 0 ? "recebe" : "deve"}{" "}
                      <Money
                        cents={Math.abs(balanceCents)}
                        tone={balanceCents > 0 ? "positive" : "negative"}
                        className="text-xs"
                      />
                    </p>
                  )}
                  {participant.guest?.claimedBy === null && onInviteGuest && (
                    <InviteButton
                      aria-label={`Convidar ${name}`}
                      className="mt-1 text-foreground"
                      onClick={(event) => onInviteGuest(participant, event.currentTarget)}
                    />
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
