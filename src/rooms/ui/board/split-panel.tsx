"use client";

import { useId, useRef, useState } from "react";
import { amountText } from "@/expenses/ui/division/computed-amount";
import { DivisionSlider } from "@/expenses/ui/division/division-slider";
import { ShareSlider, type ShareGesture } from "@/expenses/ui/division/share-slider";
import { useShareRun } from "@/expenses/ui/division/use-share-run";
import { shareToPercent } from "@/rooms/domain/claims";
import type { SplitPanelState, SplitPerson } from "@/rooms/domain/pick-rows";
import type { AssignmentItemShare, RoomItem } from "@/rooms/domain/room";
import { capacityTicks } from "@/rooms/domain/room-preview";
import {
  basisPointsToTicks,
  groupShares,
  groupSplit,
  pairSplit,
  sameShares,
  ticksToBasisPoints,
  type GroupSplit,
} from "@/rooms/domain/split-parts";
import { RoomFace } from "@/rooms/ui/board/room-faces";
import type { RoomPeople } from "@/rooms/ui/board/use-room-people";
import { haptics } from "@/shared/device/haptics";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";

const SNAP = { step: 5, threshold: 3 };

export interface SplitPanelProps {
  item: RoomItem;
  state: SplitPanelState;
  people: RoomPeople;
  selfId: string;
  onSplit: (shares: AssignmentItemShare[]) => void;
  onSplitEnd: () => void;
  onLevel: () => void;
}

type SharesProps = Pick<SplitPanelProps, "item" | "people" | "selfId" | "onSplit"> & { shares: readonly SplitPerson[] };

function PersonAmount({
  person,
  people,
  selfId,
  widestCents,
  className,
}: {
  person: SplitPerson;
  people: RoomPeople;
  selfId: string;
  widestCents?: number;
  className?: string;
}) {
  const { participantId, cents } = person;
  return (
    <span className={cn("flex min-w-0 items-center gap-2", className)}>
      <RoomFace face={{ participantId, marked: false }} people={people} className="size-8 animate-none text-xs" />
      <span className="flex min-w-16 flex-1 flex-col leading-tight">
        <span className="w-0 min-w-full truncate text-xs text-muted-foreground">
          {participantId === selfId ? "Você" : people.labels.get(participantId)}
        </span>
        <Money cents={cents} size="sm" className="font-bold" />
        {widestCents !== undefined && (
          <span className="invisible h-0 overflow-hidden">
            <Money cents={widestCents} size="sm" className="font-bold" />
          </span>
        )}
      </span>
    </span>
  );
}

function shareName(
  participantId: string,
  { item, people, selfId }: Pick<SharesProps, "item" | "people" | "selfId">,
): string {
  return participantId === selfId
    ? `Sua parte em ${item.description}`
    : `Parte de ${people.labels.get(participantId)} em ${item.description}`;
}

function PairShares(props: SharesProps) {
  const { item, shares, people, selfId, onSplit } = props;
  const [first, second] = shares;
  const capacity = capacityTicks(item);
  const percent = shareToPercent(capacity, first.ticks);
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <PersonAmount person={first} people={people} selfId={selfId} className="flex-1 basis-[min-content]" />
        <PersonAmount
          person={second}
          people={people}
          selfId={selfId}
          className="flex-1 basis-[min-content] flex-row-reverse text-right"
        />
      </div>
      <div className="[--muted:color-mix(in_oklab,var(--muted-foreground)_30%,var(--card))]">
        <DivisionSlider
          ariaLabel={shareName(first.participantId, props)}
          ariaValuetext={`${percent}%, ${amountText(first.cents)}`}
          min={0}
          max={100}
          snap={SNAP}
          value={percent}
          onChange={(next) => onSplit(pairSplit(capacity, shares, first.participantId, next))}
        />
      </div>
    </>
  );
}

function GroupShares(props: SharesProps) {
  const { item, shares, people, selfId, onSplit } = props;
  const capacity = capacityTicks(item);
  const [draft, setDraft] = useState<GroupSplit | null>(null);
  const split = draft && sameShares(groupShares(draft), shares) ? draft : groupSplit(capacity, shares);
  const moveShare = useShareRun();

  function change(participantId: string, basisPoints: number, gesture: ShareGesture) {
    const above = moveShare(
      split.above,
      participantId,
      basisPointsToTicks(capacity, basisPoints) - split.least,
      gesture,
    );
    if (!above) return;
    const next = { ...split, above };
    setDraft(next);
    onSplit(groupShares(next));
  }

  return shares.map((person) => {
    const basisPoints = ticksToBasisPoints(capacity, person.ticks);
    return (
      <div key={person.participantId} className="flex flex-wrap items-center gap-x-3">
        <PersonAmount person={person} people={people} selfId={selfId} widestCents={item.totalPriceCents} />
        <div className="flex min-w-28 flex-1">
          <ShareSlider
            basisPoints={basisPoints}
            onChange={(next, gesture) => change(person.participantId, next, gesture)}
            label={shareName(person.participantId, props)}
            valueText={`${Math.round(basisPoints / 100)}%, ${amountText(person.cents)}`}
          />
        </div>
      </div>
    );
  });
}

function Shares({ shares, ...props }: SharesProps) {
  switch (shares.length) {
    case 0:
      return <p className="flex min-h-11 items-center text-sm text-muted-foreground">Escolha quem dividiu</p>;
    case 1:
      return <PersonAmount person={shares[0]} people={props.people} selfId={props.selfId} className="min-h-11" />;
    case 2:
      return <PairShares {...props} shares={shares} />;
    default:
      return <GroupShares {...props} shares={shares} />;
  }
}

export function SplitPanel({ item, state, people, selfId, onSplit, onSplitEnd, onLevel }: SplitPanelProps) {
  const panel = useRef<HTMLDivElement>(null);
  const summaryId = useId();
  const shared = state.people.length > 1;

  function level() {
    haptics.selectionChanged();
    panel.current?.focus();
    onLevel();
  }

  return (
    <div
      ref={panel}
      role="group"
      aria-label={`Divisão de ${item.description}`}
      aria-describedby={shared ? summaryId : undefined}
      tabIndex={-1}
      onPointerUp={onSplitEnd}
      onPointerCancel={onSplitEnd}
      onKeyUp={onSplitEnd}
      onBlur={onSplitEnd}
      className="relative px-3.5 outline-none"
    >
      {shared && (
        <div className="flex min-h-11 items-center justify-between gap-3">
          <p id={summaryId} className="text-sm text-muted-foreground">
            <Money cents={item.totalPriceCents} size="sm" className="font-bold text-foreground" /> entre{" "}
            {state.people.length}
          </p>
          {!state.even && (
            <Button type="button" variant="ghost" className="-mr-2.5 px-2.5" onClick={level}>
              Dividir igual
            </Button>
          )}
        </div>
      )}
      <Shares item={item} shares={state.people} people={people} selfId={selfId} onSplit={onSplit} />
    </div>
  );
}
