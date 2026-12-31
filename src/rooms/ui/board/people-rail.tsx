"use client";

import { Check, UserMinus } from "lucide-react";
import { useEffect, useId, useRef, type FocusEvent } from "react";
import type { AmountExplanation } from "@/expenses/domain/amount-explanation";
import { AmountPopover, amountText, computedAmountUnderline } from "@/expenses/ui/division/computed-amount";
import type { PickSentence } from "@/rooms/domain/board-header";
import type { PickTarget } from "@/rooms/domain/pick-line";
import { BarSentence } from "@/rooms/ui/board/bar-sentence";
import { EveryoneFace, LIT_RING, RoomFace } from "@/rooms/ui/board/room-faces";
import { useLandedCents } from "@/rooms/ui/board/use-landed-cents";
import { useNudge } from "@/rooms/ui/board/use-nudge";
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
  sentence: PickSentence;
  openGroupId: string | null;
  nudges: number;
  onUndo: (() => void) | null;
  onToggle: (participantId: string) => void;
  onToggleEveryone: () => void;
  onRemove: (participantId: string) => void;
  whenLanded: () => Promise<unknown>;
}

const FEWEST_PEOPLE_FOR_EVERYONE = 3;

const TOGGLE =
  "group/face flex w-full justify-center rounded-2xl py-1.5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset";
const LABEL = "flex min-h-11 w-full flex-col items-center gap-0.5 px-1 pb-1 text-xs leading-4";

function litFace(lit: boolean, isGuest = false): string {
  return cn(
    "flex rounded-full transition-[box-shadow,opacity,scale,filter] duration-150 motion-reduce:transition-none motion-safe:group-active/face:scale-90",
    lit && !isGuest && LIT_RING,
    !lit && "scale-80 opacity-60 grayscale",
  );
}

function PersonName({ lit, children }: { lit: boolean; children: string }) {
  return (
    <span className={cn("w-0 min-w-full truncate text-center", lit ? "font-bold" : "text-muted-foreground")}>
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

function revealFocused(event: FocusEvent<HTMLElement>) {
  if (event.currentTarget.matches(":focus-visible")) {
    event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}

function useLitInView(openGroupId: string | null) {
  const rail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (openGroupId === null || !rail.current) return;
    const lit = [...rail.current.querySelectorAll<HTMLElement>('[aria-pressed="true"]')];
    const first = lit.at(0)?.getBoundingClientRect();
    const last = lit.at(-1)?.getBoundingClientRect();
    if (!first || !last) return;
    const { left, right } = rail.current.getBoundingClientRect();
    if (first.left < left || last.right > right) rail.current.scrollBy({ left: first.left - left - first.width / 4 });
  }, [openGroupId]);
  return rail;
}

function PersonAmount({
  person,
  faces,
  lit,
  whenLanded,
  onRemove,
}: {
  person: RailPerson;
  faces: RoomPeople;
  lit: boolean;
  whenLanded: () => Promise<unknown>;
  onRemove: () => void;
}) {
  const { confirm, confirmation } = useConfirmation();
  const cents = useLandedCents(person.cents, whenLanded);
  const isViewer = faces.byId.get(person.id)?.isViewer === true;
  const explained = person.explanation.operands.length > 0;
  const amount = (
    <span className="whitespace-nowrap text-muted-foreground">
      {person.removing ? (
        "Tirando…"
      ) : (
        <span className={cn(explained && computedAmountUnderline)}>
          <Money cents={cents} size="sm" className="text-xs font-normal tracking-normal" />
        </span>
      )}
    </span>
  );

  if (!explained && !person.removable) {
    return (
      <span className={LABEL}>
        <PersonName lit={lit}>{person.label}</PersonName>
        {amount}
      </span>
    );
  }

  async function askToRemove() {
    const confirmed = await confirm({
      title: `Tirar ${person.label} da sala?`,
      description: "O que essa pessoa marcou fica sem dono.",
      confirmLabel: "Tirar",
      cancelLabel: "Cancelar",
    });
    if (confirmed) onRemove();
  }

  return (
    <AmountPopover
      cents={person.cents}
      explanation={person.explanation}
      label={isViewer ? "Sua parte" : `Parte de ${person.label}`}
      people={faces.byId}
      trigger={
        <button
          type="button"
          aria-label={`${person.label}, ${amountText(person.cents)} ${explained ? "ver cálculo" : "mais opções"}`}
          onFocus={revealFocused}
          className={cn(
            LABEL,
            "rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset",
          )}
        >
          <PersonName lit={lit}>{person.label}</PersonName>
          {amount}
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

function PersonCell({
  person,
  faces,
  lit,
  whenLanded,
  onToggle,
  onRemove,
}: {
  person: RailPerson;
  faces: RoomPeople;
  lit: boolean;
  whenLanded: () => Promise<unknown>;
  onToggle: () => void;
  onRemove: () => void;
}) {
  const doneId = useId();
  const isGuest = faces.byId.get(person.id)?.isGuest === true;
  return (
    <div role="group" aria-label={person.label}>
      <button
        type="button"
        aria-label={person.label}
        aria-pressed={lit}
        aria-describedby={person.done ? doneId : undefined}
        onClick={onToggle}
        onFocus={revealFocused}
        className={TOGGLE}
      >
        <span className="relative flex">
          <span className={litFace(lit, isGuest)}>
            <span data-rail-face={person.id} className="flex">
              <RoomFace
                face={{ participantId: person.id, marked: lit }}
                people={faces}
                markClass=""
                className={cn("size-12 animate-none text-base", lit && isGuest && "-m-1.25 size-14.5")}
              />
            </span>
          </span>
          {person.done && <DoneBadge />}
        </span>
        {person.done && (
          <span id={doneId} className="sr-only">
            Já escolheu tudo
          </span>
        )}
      </button>
      <PersonAmount person={person} faces={faces} lit={lit} whenLanded={whenLanded} onRemove={onRemove} />
    </div>
  );
}

export function PeopleRail(props: PeopleRailProps) {
  const {
    people,
    faces,
    target,
    sentence,
    openGroupId,
    nudges,
    onUndo,
    onToggle,
    onToggleEveryone,
    onRemove,
    whenLanded,
  } = props;
  const nudged = useNudge<HTMLDivElement>(nudges);
  const rail = useLitInView(openGroupId);
  const everyone = target.length === people.length;
  return (
    <section aria-label="Quem dividiu" className="border-t bg-background">
      <div ref={nudged} className="mx-auto max-w-lg md:max-w-2xl">
        <div className="px-4">
          <BarSentence sentence={sentence} onUndo={onUndo} />
        </div>
        <div className="flex pr-3">
          <div
            ref={rail}
            data-rail-window=""
            style={{ flexGrow: people.length }}
            className="min-w-0 basis-0 scroll-pr-2 scroll-pl-3 overflow-x-auto overscroll-x-contain pl-3 [scrollbar-width:none] motion-safe:scroll-smooth"
          >
            <div className="grid w-max min-w-full auto-cols-[minmax(4rem,1fr)] grid-flow-col">
              {people.map((person) => (
                <PersonCell
                  key={person.id}
                  person={person}
                  faces={faces}
                  lit={target.includes(person.id)}
                  whenLanded={whenLanded}
                  onToggle={() => onToggle(person.id)}
                  onRemove={() => onRemove(person.id)}
                />
              ))}
            </div>
          </div>
          {people.length >= FEWEST_PEOPLE_FOR_EVERYONE && (
            <div className="relative min-w-16 grow basis-0 before:pointer-events-none before:absolute before:inset-y-0 before:right-full before:w-2 before:bg-linear-to-r before:from-transparent before:to-background">
              <button
                type="button"
                aria-label="Todos"
                aria-pressed={everyone}
                onClick={onToggleEveryone}
                className={TOGGLE}
              >
                <span className={litFace(everyone)}>
                  <EveryoneFace className="size-12" />
                </span>
              </button>
              <span aria-hidden="true" className={LABEL}>
                <PersonName lit={everyone}>Todos</PersonName>
              </span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
