"use client";

import { Check, Plus } from "lucide-react";
import { useId, useMemo, useState, type ReactNode } from "react";
import type { RoomBoardNotice } from "@/components/assignment-room/room-board";
import { RoomFooter, roomFooterActionClass } from "@/components/assignment-room/room-footer";
import { RoomNotice } from "@/components/assignment-room/room-notice";
import { RoomParticipantAvatar } from "@/components/assignment-room/room-participant-avatar";
import { ComputedAmount, type ComputedAmountPerson } from "@/components/shared/computed-amount";
import { ItemIcon } from "@/components/shared/item-icon";
import { Money } from "@/components/shared/money";
import { ScreenHeader } from "@/components/shared/screen-header";
import { Button } from "@/components/ui/button";
import { ChoiceChip } from "@/components/ui/choice-chip";
import { haptics } from "@/hooks/use-haptics";
import { leftoverSplitLead } from "@/lib/assignment-room-notices";
import { previewLeftoverSplit, projectAssignmentRoomMoney, roomLeftoverItems } from "@/lib/assignment-room-projection";
import { formatRoomTicks } from "@/lib/assignment-room-quantity";
import { formatBRL } from "@/lib/currency";
import { isItemIcon } from "@/lib/item-icons";
import { displayNames } from "@/lib/people";
import { cn } from "@/lib/utils";
import type { AssignmentRoomSnapshot, SplitAssignmentLeftoversInput } from "@/types/assignment-room";

export type RoomLeftoverItemRevision = SplitAssignmentLeftoversInput["items"][number];

export interface RoomLeftoversProps {
  room: AssignmentRoomSnapshot;
  connected: boolean;
  pending: boolean;
  error?: string | null;
  notice?: RoomBoardNotice | null;
  onBack: () => void;
  onSplit: (items: RoomLeftoverItemRevision[], participantIds: string[]) => void;
}

const chipFocus = "rounded-full focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary-text";

function toggled(current: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(current);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export function RoomLeftovers({ room, connected, pending, error = null, notice = null, onBack, onSplit }: RoomLeftoversProps) {
  const itemsHeadingId = useId();
  const peopleHeadingId = useId();
  const [uncheckedItemIds, setUncheckedItemIds] = useState<ReadonlySet<string>>(new Set());
  const [chosenParticipantIds, setChosenParticipantIds] = useState<ReadonlySet<string>>(new Set());

  const { selfParticipantId } = room;
  const leftovers = useMemo(() => roomLeftoverItems(room), [room]);
  const projection = useMemo(() => projectAssignmentRoomMoney(room), [room]);
  const activeParticipants = useMemo(
    () => room.participants.filter((participant) => !participant.removed).sort((left, right) => left.ordinal - right.ordinal),
    [room.participants],
  );
  const labels = useMemo(() => displayNames(
    activeParticipants.map((person) => ({ ...person, name: person.displayName })),
    { style: "short", viewerId: selfParticipantId },
  ), [activeParticipants, selfParticipantId]);
  const people = useMemo(() => {
    const byId = new Map<string, ComputedAmountPerson>();
    for (const person of activeParticipants) {
      byId.set(person.id, {
        displayName: person.id === selfParticipantId ? person.displayName : labels.get(person.id) ?? person.displayName,
        avatarUrl: person.avatarUrl,
        isViewer: person.id === selfParticipantId,
      });
    }
    return byId;
  }, [activeParticipants, labels, selfParticipantId]);

  const checked = useMemo(() => leftovers.filter(({ item }) => !uncheckedItemIds.has(item.id)), [leftovers, uncheckedItemIds]);
  const chosen = useMemo(() => activeParticipants.filter(({ id }) => chosenParticipantIds.has(id)), [activeParticipants, chosenParticipantIds]);
  const preview = useMemo(
    () => previewLeftoverSplit(room, checked.map(({ item }) => item.id), chosen.map(({ id }) => id)),
    [room, checked, chosen],
  );

  const showIcons = leftovers.some(({ item }) => isItemIcon(item.icon));
  const locked = pending || !connected;
  const ready = checked.length > 0 && chosen.length > 0 && preview.ok;
  const rosterCount = activeParticipants.length === 1 ? "1 pessoa" : `${activeParticipants.length} pessoas`;

  let statement: ReactNode;
  let spoken: string;
  if (checked.length === 0) {
    spoken = "Marque pelo menos um item.";
    statement = <span className="font-semibold text-foreground">{spoken}</span>;
  } else if (chosen.length === 0) {
    spoken = "Escolha quem divide.";
    statement = <span className="font-semibold text-foreground">{spoken}</span>;
  } else if (!preview.ok) {
    spoken = "Não foi possível calcular a divisão.";
    statement = <span className="font-semibold text-destructive-text">{spoken}</span>;
  } else {
    const lead = leftoverSplitLead(checked.length, leftovers.length);
    const { perPersonCents, explanation } = preview.value;
    spoken = `${lead} ${formatBRL(perPersonCents)} por pessoa.`;
    statement = (
      <>
        <span className="block">{lead}</span>
        <ComputedAmount size="lg" cents={perPersonCents} explanation={explanation} label="Por pessoa" people={people} /> por pessoa
      </>
    );
  }

  function split() {
    haptics.impact();
    onSplit(
      checked.map(({ item }) => ({ itemId: item.id, expectedItemRevision: item.revision })),
      chosen.map(({ id }) => id),
    );
  }

  const footerStatus = error ? <p role="alert" className="mb-2 text-sm text-destructive-text">{error}</p> : undefined;

  return (
    <div className="flex min-h-full flex-col bg-background [&>header]:mx-auto [&>header]:w-full [&>header]:max-w-lg md:[&>header]:max-w-2xl [&>header_h1]:whitespace-normal">
      <ScreenHeader
        title={room.title}
        subtitle={`Sala ${room.status === "open" ? "aberta" : "fechada"}, ${rosterCount}`}
        back
        onBack={onBack}
      />
      <main className="mx-auto w-full max-w-lg flex-1 space-y-6 px-4 pt-2 pb-8 md:max-w-2xl">
        {!connected && <p role="status" className="rounded-xl border bg-muted px-4 py-3 text-sm">Reconectando...</p>}

        <section aria-labelledby={itemsHeadingId} className="space-y-2">
          <h2 id={itemsHeadingId} className="px-1 text-sm font-bold">Itens restantes</h2>
          {leftovers.length === 0 ? (
            <p className="rounded-2xl border border-dashed p-4 text-sm text-muted-foreground">Todos os itens já têm dono.</p>
          ) : (
            <ul className="divide-y rounded-2xl border bg-card">
              {leftovers.map(({ item, leftoverTicks, capacityTicks }) => {
                const leftoverCents = projection.ok ? projection.value.byItem[item.id].unclaimedCents : undefined;
                return (
                  <li key={item.id}>
                    <label className={cn("flex min-h-15 items-center gap-3 px-4 py-2.5", !locked && "cursor-pointer")}>
                      <input
                        type="checkbox"
                        className="size-5 shrink-0 accent-primary"
                        checked={!uncheckedItemIds.has(item.id)}
                        disabled={locked}
                        onChange={() => {
                          haptics.selectionChanged();
                          setUncheckedItemIds((current) => toggled(current, item.id));
                        }}
                      />
                      {showIcons && <ItemIcon icon={item.icon} />}
                      <span className="min-w-0 flex-1">
                        <span className="block leading-5 font-bold wrap-anywhere">{item.description}</span>
                        <span className="block text-sm text-muted-foreground tabular-nums">
                          Sobrou {formatRoomTicks(leftoverTicks)} de {formatRoomTicks(capacityTicks)}
                        </span>
                      </span>
                      {leftoverCents !== undefined && <Money cents={leftoverCents} size="sm" className="text-muted-foreground" />}
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {leftovers.length > 0 && (
          <section aria-labelledby={peopleHeadingId} className="space-y-1">
            <h2 id={peopleHeadingId} className="px-1 text-sm font-bold">Dividir igualmente entre</h2>
            <div role="group" aria-labelledby={peopleHeadingId} className="-ml-0.5 flex flex-wrap gap-x-1.5">
              {activeParticipants.map((participant) => {
                const selected = chosenParticipantIds.has(participant.id);
                const Icon = selected ? Check : Plus;
                return (
                  <ChoiceChip
                    key={participant.id}
                    selected={selected}
                    size="sm"
                    disabled={locked}
                    className={cn(chipFocus, "max-w-full")}
                    onClick={() => {
                      haptics.selectionChanged();
                      setChosenParticipantIds((current) => toggled(current, participant.id));
                    }}
                  >
                    <span aria-hidden="true" className={cn("shrink-0", !selected && "grayscale")}><RoomParticipantAvatar id={participant.id} person={participant} size="xs" /></span>
                    <span className="truncate" title={participant.displayName}>{labels.get(participant.id) ?? participant.displayName}</span>
                    <Icon aria-hidden="true" className="size-4 shrink-0" />
                  </ChoiceChip>
                );
              })}
            </div>
          </section>
        )}
      </main>
      <div className="sticky bottom-0 z-10">
        {notice && (
          <div className="mx-auto max-w-lg px-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:max-w-2xl">
            <RoomNotice key={notice.id} {...notice} />
          </div>
        )}
        {leftovers.length === 0 ? (
          <RoomFooter
            status={footerStatus}
            action={<Button type="button" className={roomFooterActionClass} onClick={onBack}>Voltar à sala</Button>}
          />
        ) : (
          <RoomFooter
            status={footerStatus}
            summary={
              <>
                <p className="text-sm text-muted-foreground">{statement}</p>
                <p aria-live="polite" className="sr-only">{spoken}</p>
              </>
            }
            action={
              <Button
                type="button"
                className={roomFooterActionClass}
                disabled={!ready || locked}
                pending={pending}
                pendingLabel="Dividindo…"
                onClick={split}
              >
                <Check aria-hidden="true" strokeWidth={2.5} />
                Dividir
              </Button>
            }
          />
        )}
      </div>
    </div>
  );
}
