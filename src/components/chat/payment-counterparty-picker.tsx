"use client";

import { Check } from "lucide-react";
import type { KeyboardEvent } from "react";
import { UserAvatar } from "@/components/shared/user-avatar";
import { cn } from "@/lib/utils";

/** WAI-ARIA radio pattern movements; every key wraps around the group. */
const RADIO_MOVES: Record<string, (index: number, count: number) => number> = {
  ArrowRight: (index, count) => (index + 1) % count,
  ArrowDown: (index, count) => (index + 1) % count,
  ArrowLeft: (index, count) => (index - 1 + count) % count,
  ArrowUp: (index, count) => (index - 1 + count) % count,
  Home: () => 0,
  End: (_, count) => count - 1,
};

/** Arrows and Home/End select the neighbouring radio and move focus to it. */
function handleRadioNav(event: KeyboardEvent<HTMLButtonElement>, onPick: (index: number) => void) {
  const move = RADIO_MOVES[event.key];
  const group = event.currentTarget.closest<HTMLElement>('[role="radiogroup"]');
  if (!move || !group) return;
  const radios = Array.from(group.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
  const nextIndex = move(radios.indexOf(event.currentTarget), radios.length);
  event.preventDefault();
  radios.at(nextIndex)?.focus();
  onPick(nextIndex);
}

interface Person {
  id: string;
  name: string;
  avatarUrl: string | null;
}

interface PaymentCounterpartyPickerProps<P extends Person> {
  people: readonly P[];
  selectedId: string | undefined;
  onPick: (person: P) => void;
  /** Whole names for screen readers, by person id. */
  names: ReadonlyMap<string, string>;
  /** Names short enough to sit under a face. */
  shortNames: ReadonlyMap<string, string>;
  disabled: boolean;
}

export function PaymentCounterpartyPicker<P extends Person>({
  people, selectedId, onPick, names, shortNames, disabled,
}: PaymentCounterpartyPickerProps<P>) {
  const focusIndex = Math.max(people.findIndex((person) => person.id === selectedId), 0);
  return (
    <section aria-labelledby="group-payment-who">
      <h3 id="group-payment-who" className="mb-2 text-sm text-muted-foreground">Com quem?</h3>
      <div
        role="radiogroup"
        aria-labelledby="group-payment-who"
        className="-mx-4 flex snap-x gap-1 overflow-x-auto px-3 pt-1 pb-1 [scrollbar-width:none]"
      >
        {people.map((person, index) => {
          const selected = person.id === selectedId;
          return (
            <button
              key={person.id}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={names.get(person.id) ?? person.name}
              tabIndex={index === focusIndex ? 0 : -1}
              disabled={disabled}
              onClick={() => onPick(person)}
              onKeyDown={(event) =>
                handleRadioNav(event, (nextIndex) => {
                  const next = people[nextIndex];
                  if (next) onPick(next);
                })
              }
              className="flex w-17 shrink-0 snap-start flex-col items-center gap-1.5 rounded-xl px-1 py-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span className={cn("relative rounded-full ring-offset-2 ring-offset-card transition-shadow", selected ? "ring-2 ring-primary" : "ring-0")}>
                <UserAvatar id={person.id} name={person.name} avatarUrl={person.avatarUrl} size="md" />
                {selected && (
                  <span aria-hidden="true" className="absolute -right-1 -bottom-1 flex size-5 items-center justify-center rounded-full border-2 border-card bg-primary text-primary-foreground">
                    <Check className="size-3" strokeWidth={3} />
                  </span>
                )}
              </span>
              <span className={cn("w-full truncate text-center text-xs", selected ? "font-semibold text-foreground" : "text-muted-foreground")}>
                {shortNames.get(person.id) ?? person.name}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
