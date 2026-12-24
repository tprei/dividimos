"use client";

import { Check } from "lucide-react";
import { useRef, useState } from "react";
import { amountText } from "@/expenses/ui/division/computed-amount";
import { DivisionSlider } from "@/expenses/ui/division/division-slider";
import { percentToTicks } from "@/rooms/domain/claims";
import type { SplitPanelState, SplitPerson } from "@/rooms/domain/pick-rows";
import type { AssignmentItemShare, RoomItem } from "@/rooms/domain/room";
import { capacityTicks } from "@/rooms/domain/room-preview";
import { pairSplit, splitByParts } from "@/rooms/domain/split-parts";
import { RoomFace } from "@/rooms/ui/board/room-faces";
import { StepButton } from "@/rooms/ui/board/step-button";
import type { RoomPeople } from "@/rooms/ui/board/use-room-people";
import { haptics } from "@/shared/device/haptics";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";

const SNAP = { step: 5, threshold: 3 };
const MOST_PARTS = 9;

export interface SplitPanelProps {
  item: RoomItem;
  state: SplitPanelState;
  people: RoomPeople;
  selfId: string;
  saved: boolean;
  onSplit: (shares: AssignmentItemShare[]) => void;
  onLevel: () => void;
}

function PersonAmount({ person, people, label, end = false }: {
  person: SplitPerson;
  people: RoomPeople;
  label: string;
  end?: boolean;
}) {
  return (
    <span
      className={cn("flex min-w-0 flex-1 basis-[min-content] items-center gap-2", end && "flex-row-reverse text-right")}
    >
      <RoomFace
        face={{ participantId: person.participantId, marked: false }}
        people={people}
        className="size-8 animate-none text-xs"
      />
      <span className="flex flex-1 flex-col leading-tight">
        <span className="w-0 min-w-full truncate text-xs text-muted-foreground">{label}</span>
        <Money cents={person.cents} size="sm" className="font-bold" />
      </span>
    </span>
  );
}

export function SplitPanel({ item, state, people, selfId, saved, onSplit, onLevel }: SplitPanelProps) {
  const [adjusted, setAdjusted] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const capacity = capacityTicks(item);
  const [first, second] = state.people;
  const pair = state.people.length === 2;
  const showStatus = adjusted || saved || !state.even;
  const labelOf = (person: SplitPerson) =>
    person.participantId === selfId ? "Você" : people.labels.get(person.participantId) ?? "";

  function slide(percent: number) {
    const shares = state.people.map((person) => ({
      participantId: person.participantId,
      ticks: percentToTicks(capacity, person.percent),
    }));
    setAdjusted(true);
    onSplit(pairSplit(capacity, shares, first.participantId, percent));
  }

  function changeParts(changed: SplitPerson, step: 1 | -1) {
    const parts = state.people.map((person) => (person === changed ? person.parts + step : person.parts));
    haptics.selectionChanged();
    setAdjusted(true);
    if (parts.every((count) => count === parts[0])) onLevel();
    else onSplit(splitByParts(capacity, state.people.map((person) => person.participantId), parts));
  }

  function level() {
    haptics.selectionChanged();
    setAdjusted(true);
    panel.current?.focus();
    onLevel();
  }

  return (
    <div
      ref={panel}
      role="group"
      aria-label={`Partes de ${item.description}`}
      tabIndex={-1}
      className={cn("@container relative z-10 px-3.5 outline-none", pair ? "pb-1" : "pb-2.5", showStatus && "pb-0.5")}
    >
      {pair ? (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <PersonAmount person={first} people={people} label={labelOf(first)} />
            <PersonAmount person={second} people={people} label={labelOf(second)} end />
          </div>
          <div className="[--muted:color-mix(in_oklab,var(--muted-foreground)_30%,var(--card))]">
            <DivisionSlider
              ariaLabel={`Parte de ${labelOf(first)} em ${item.description}`}
              ariaValuetext={`${first.percent}%, ${amountText(first.cents)}`}
              min={0}
              max={100}
              snap={SNAP}
              value={first.percent}
              onChange={slide}
            />
          </div>
        </>
      ) : (
        state.people.map((person) => (
          <div
            key={person.participantId}
            className="flex flex-wrap items-center justify-between @max-2xs:not-last:mb-3"
          >
            <PersonAmount person={person} people={people} label={labelOf(person)} />
            <span className="-mr-1 ml-auto flex items-center">
              <StepButton
                kind="minus"
                small
                label={`Menos uma parte de ${labelOf(person)}`}
                disabled={person.parts <= 1}
                onClick={() => changeParts(person, -1)}
              />
              <span className="min-w-16 text-center text-sm font-semibold tabular-nums">
                {person.parts === 1 ? "1 parte" : `${person.parts} partes`}
              </span>
              <StepButton
                kind="plus"
                small
                label={`Mais uma parte de ${labelOf(person)}`}
                disabled={person.parts >= MOST_PARTS}
                onClick={() => changeParts(person, 1)}
              />
            </span>
          </div>
        ))
      )}
      {showStatus && (
        <div className="flex min-h-11 items-center justify-between gap-3">
          <span role="status" className="flex items-center gap-1.5 text-sm text-muted-foreground">
            {saved && (
              <>
                <Check aria-hidden="true" className="size-4 text-success-text" strokeWidth={2.5} />
                Salvo
              </>
            )}
          </span>
          {!state.even && (
            <Button type="button" variant="ghost" className="-mr-2.5 px-2.5" onClick={level}>
              Dividir igual
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
