"use client";

import { Check, UserMinus } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import type { AmountExplanation } from "@/expenses/domain/amount-explanation";
import { AmountPopover, amountText, computedAmountUnderline } from "@/expenses/ui/division/computed-amount";
import type { PickTarget } from "@/rooms/domain/old-board/pick-line";
import { EveryoneFace, RoomFace } from "@/rooms/ui/old-board/room-faces";
import type { RoomPeople } from "@/rooms/ui/board/use-room-people";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";
import { useConfirmation } from "@/shared/ui/use-confirmation";

export interface RailPerson {
  id: string;
  label: string;
  cents: number;
  done: boolean;
  explanation: AmountExplanation;
  removable: boolean;
  removing: boolean;
}

export interface PeopleRailProps {
  people: readonly RailPerson[];
  faces: RoomPeople;
  target: PickTarget;
  showEveryone: boolean;
  onTarget: (target: PickTarget) => void;
  onRemove: (participantId: string) => void;
}

const CELL =
  "flex w-full flex-col items-center gap-1 rounded-2xl px-1 py-1.5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset";

function faceState(chosen: boolean): string {
  return cn(
    "flex rounded-full transition-[box-shadow,opacity] motion-reduce:transition-none",
    chosen ? "ring-3 ring-primary ring-offset-2 ring-offset-background" : "opacity-60",
  );
}

function RailLabel({ chosen, children }: { chosen: boolean; children: string }) {
  return (
    <span className={cn("w-0 min-w-full truncate text-center text-xs", chosen ? "font-bold" : "text-muted-foreground")}>
      {children}
    </span>
  );
}

function DoneBadge() {
  return (
    <span
      aria-hidden="true"
      className="absolute -right-0.5 -bottom-0.5 flex size-4.5 items-center justify-center rounded-full bg-success text-success-foreground ring-2 ring-background"
    >
      <Check className="size-3" strokeWidth={3.5} />
    </span>
  );
}

function reveal(cell: HTMLElement) {
  cell.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function PersonCell({ person, faces, chosen, onChoose, onRemove }: {
  person: RailPerson;
  faces: RoomPeople;
  chosen: boolean;
  onChoose: () => void;
  onRemove: () => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const doneId = useId();
  const { confirm, confirmation } = useConfirmation();
  const isViewer = faces.byId.get(person.id)?.isViewer === true;
  const explained = person.explanation.operands.length > 0;
  const canOpen = chosen && (explained || person.removable);
  const amount = amountText(person.cents);

  useEffect(() => {
    if (chosen && button.current) reveal(button.current);
  }, [chosen]);

  async function askToRemove() {
    const confirmed = await confirm({
      title: `Tirar ${person.label} da sala?`,
      description: "O que essa pessoa marcou fica sem dono.",
      confirmLabel: "Tirar",
      cancelLabel: "Cancelar",
    });
    if (confirmed) onRemove();
  }

  function name(): string {
    if (!chosen) return `Marcar para ${isViewer ? "você" : person.label}`;
    if (explained) return `${person.label}, ${amount} ver cálculo`;
    return person.removable ? `${person.label}, ${amount} mais opções` : `${person.label}, ${amount}`;
  }

  return (
    <AmountPopover
      cents={person.cents}
      explanation={person.explanation}
      label={isViewer ? "Sua parte" : `Parte de ${person.label}`}
      people={faces.byId}
      canOpen={canOpen}
      trigger={
        <button
          ref={button}
          type="button"
          aria-pressed={chosen}
          aria-label={name()}
          aria-describedby={person.done ? doneId : undefined}
          onClick={chosen ? undefined : onChoose}
          onFocus={(event) => {
            if (event.currentTarget.matches(":focus-visible")) reveal(event.currentTarget);
          }}
          className={CELL}
          {...(!canOpen && { "aria-haspopup": undefined, "aria-expanded": undefined })}
        >
          <span className="relative flex">
            <span className={faceState(chosen)}>
              <RoomFace face={{ participantId: person.id, marked: false }} people={faces} />
            </span>
            {person.done && <DoneBadge />}
          </span>
          <RailLabel chosen={chosen}>{person.label}</RailLabel>
          <span className="text-xs whitespace-nowrap text-muted-foreground">
            {person.removing ? (
              "Tirando…"
            ) : (
              <span className={cn(chosen && explained && computedAmountUnderline)}>
                <Money cents={person.cents} size="sm" className="text-xs font-normal tracking-normal" />
              </span>
            )}
          </span>
          {person.done && (
            <span id={doneId} className="sr-only">
              Já escolheu tudo
            </span>
          )}
        </button>
      }
    >
      {person.removable && (
        <Button
          type="button"
          variant="destructive"
          pending={person.removing}
          pendingLabel="Tirando…"
          onClick={() => void askToRemove()}
        >
          <UserMinus aria-hidden="true" />
          Tirar da sala
        </Button>
      )}
      {confirmation}
    </AmountPopover>
  );
}

export function PeopleRail({ people, faces, target, showEveryone, onTarget, onRemove }: PeopleRailProps) {
  const everyone = target.kind === "everyone";
  return (
    <section aria-label="De quem é?" className="border-t bg-background pb-1">
      <div className="mx-auto flex max-w-lg pr-3 md:max-w-2xl">
        <div
          style={{ flexGrow: people.length }}
          className="min-w-0 basis-0 scroll-pr-2 scroll-pl-3 overflow-x-auto overscroll-x-contain pt-2 pl-3 [scrollbar-width:none] motion-safe:scroll-smooth"
        >
          <div className="grid w-max min-w-full auto-cols-[minmax(4rem,1fr)] grid-flow-col">
            {people.map((person) => (
              <PersonCell
                key={person.id}
                person={person}
                faces={faces}
                chosen={target.kind === "person" && target.participantId === person.id}
                onChoose={() => onTarget({ kind: "person", participantId: person.id })}
                onRemove={() => onRemove(person.id)}
              />
            ))}
          </div>
        </div>
        {showEveryone && (
          <div className="relative min-w-16 grow basis-0 pt-2 before:pointer-events-none before:absolute before:inset-y-0 before:right-full before:w-2 before:bg-linear-to-r before:from-transparent before:to-background">
            <button
              type="button"
              aria-pressed={everyone}
              aria-label="Marcar para todos"
              onClick={() => onTarget({ kind: "everyone" })}
              className={CELL}
            >
              <span className={faceState(everyone)}>
                <EveryoneFace className="size-11" />
              </span>
              <RailLabel chosen={everyone}>Todos</RailLabel>
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
