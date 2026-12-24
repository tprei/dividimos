"use client";

import { useEffect, useRef } from "react";
import { ROOM_TICKS_PER_UNIT } from "@/rooms/domain/claim-ticks";
import type { AssignmentItemShare, RoomClaim, RoomItem, RoomParticipant } from "@/rooms/domain/room";
import { capacityOf, isMultiUnit } from "@/rooms/domain/split-draft";
import { SplitFooter, SplitStatusLine } from "@/rooms/ui/split/split-footer";
import { SplitModeToggle } from "@/rooms/ui/split/split-mode-toggle";
import { SplitPeopleGrid } from "@/rooms/ui/split/split-people-grid";
import { SplitSliders } from "@/rooms/ui/split/split-sliders";
import { useItemSplit } from "@/rooms/ui/split/use-item-split";
import { Button } from "@/shared/ui/button";
import { Money } from "@/shared/ui/money";

export interface RoomItemSplitProps {
  item: RoomItem;
  participants: RoomParticipant[];
  claims: RoomClaim[];
  selfParticipantId: string;
  labels: ReadonlyMap<string, string>;
  focusParticipantId: string | null;
  pending: boolean;
  disabled: boolean;
  error: string | null;
  previewCents: (shares: readonly AssignmentItemShare[]) => ReadonlyMap<string, number> | null;
  onSave: (shares: AssignmentItemShare[], expectedItemRevision: number) => Promise<boolean>;
  onClose: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onDismissError: () => void;
}

export function RoomItemSplit(props: RoomItemSplitProps) {
  const { item, focusParticipantId, error } = props;
  const split = useItemSplit(props);
  const multiUnit = isMultiUnit(item);
  const firstPerson = split.selectedPeople[0];
  const rootRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const control = focusParticipantId
      ? rootRef.current?.querySelector<HTMLInputElement>(`[data-person-id="${CSS.escape(focusParticipantId)}"] input`)
      : rootRef.current?.querySelector<HTMLButtonElement>("button");
    control?.focus({ preventScroll: true });
  }, [focusParticipantId]);

  return (
    <>
      <form
        ref={rootRef}
        aria-label={`Dividir ${item.description}`}
        className="space-y-3 border-t bg-muted/20 px-3 py-3 sm:px-4"
        onSubmit={(event) => {
          event.preventDefault();
          void split.save();
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          void split.close();
        }}
      >
        <fieldset
          disabled={split.locked}
          className="min-w-0 space-y-3 disabled:opacity-60"
        >
          <SplitModeToggle
            value={split.mode}
            onChange={split.changeMode}
          />
          <SplitPeopleGrid
            people={split.people}
            onToggle={split.togglePerson}
            onEveryone={split.chooseEveryone}
            onClear={split.chooseNobody}
          />
          {!firstPerson && (
            <p className="py-2 text-center text-sm text-muted-foreground">
              Selecione quem vai dividir
            </p>
          )}
          {firstPerson && split.mode === "equal" && (
            <div className="py-2 text-center text-sm text-muted-foreground">
              <p>{firstPerson.quantity} cada</p>
              {firstPerson.amount !== undefined && <Money cents={firstPerson.amount} />}
            </div>
          )}
          {firstPerson && split.mode === "custom" && (
            <SplitSliders
              people={split.selectedPeople}
              multiUnit={multiUnit}
              maximum={multiUnit ? Math.floor(capacityOf(item) / ROOM_TICKS_PER_UNIT) : 100}
              activeName={split.activeName}
              onFocus={split.touch}
              onChange={split.changeSlider}
              onEqualize={split.equalize}
              onHelper={split.applyHelper}
            />
          )}
        </fieldset>
        <SplitStatusLine
          item={item}
          status={split.status}
          remainingCents={split.remainingCents}
        />
        {split.stale && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 text-sm"
          >
            <span>A sala mudou.</span>
            <Button
              type="button"
              variant="outline"
              disabled={split.busy}
              onClick={split.refresh}
            >
              Atualizar
            </Button>
          </div>
        )}
        {(error || split.saveError) && (
          <p
            role="alert"
            className="text-sm text-destructive-text"
          >
            {error ?? split.saveError}
          </p>
        )}
        <SplitFooter
          busy={split.busy}
          canSave={split.canSave}
          releasing={split.releasing}
          onClose={() => void split.close()}
        />
      </form>
      {split.confirmation}
    </>
  );
}
