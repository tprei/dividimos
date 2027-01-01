"use client";

import { Check } from "lucide-react";
import { useId, type ReactNode } from "react";
import { guestCannotPay } from "@/people/domain/guest-payer";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { TapNote, useTapNote } from "@/people/ui/person-tile";
import { UserAvatar } from "@/people/ui/user-avatar";
import type { PaymentPerson } from "@/settlements/domain/settlement-people";
import { cn } from "@/shared/ui/cn";
import { handleRadioNav } from "./group-radio-keyboard";

interface PaymentCounterpartyPickerProps<P extends PaymentPerson> {
  title?: string;
  people: readonly P[];
  /** People without an account, who show faded because they cannot be picked. A tap says why under the row. */
  guests?: readonly { id: string; name: string }[];
  selectedId: string | undefined;
  onPick: (person: P) => void;
  /** Whole names for screen readers, by person id. */
  names: ReadonlyMap<string, string>;
  /** Names short enough to sit under a face. */
  shortNames: ReadonlyMap<string, string>;
  disabled: boolean;
}

const PERSON_CLASS =
  "flex w-17 shrink-0 snap-start flex-col items-center gap-1.5 rounded-xl px-1 py-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

function ShortName({ selected, children }: { selected: boolean; children: ReactNode }) {
  return (
    <span
      className={cn(
        "w-full truncate text-center text-xs",
        selected ? "font-semibold text-foreground" : "text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}

export function PaymentCounterpartyPicker<P extends PaymentPerson>({
  title = "Com quem?",
  people,
  guests = [],
  selectedId,
  onPick,
  names,
  shortNames,
  disabled,
}: PaymentCounterpartyPickerProps<P>) {
  const titleId = useId();
  const { note, say } = useTapNote();
  const pick = (person: P) => {
    say(null);
    onPick(person);
  };
  const focusIndex = Math.max(
    people.findIndex((person) => person.id === selectedId),
    0,
  );
  return (
    <section aria-labelledby={titleId}>
      <h3 id={titleId} className="mb-2 text-sm text-muted-foreground">
        {title}
      </h3>
      <div
        role="radiogroup"
        aria-labelledby={titleId}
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
              onClick={() => pick(person)}
              onKeyDown={(event) =>
                handleRadioNav(event, (nextIndex) => {
                  const next = people[nextIndex];
                  if (next) pick(next);
                })
              }
              className={PERSON_CLASS}
            >
              <span
                className={cn(
                  "relative rounded-full ring-offset-2 ring-offset-card transition-shadow",
                  selected ? "ring-2 ring-primary" : "ring-0",
                )}
              >
                <UserAvatar id={person.id} name={person.name} avatarUrl={person.avatarUrl} size="md" />
                {selected && (
                  <span
                    aria-hidden="true"
                    className="absolute -right-1 -bottom-1 flex size-5 items-center justify-center rounded-full border-2 border-card bg-primary text-primary-foreground"
                  >
                    <Check className="size-3" strokeWidth={3} />
                  </span>
                )}
              </span>
              <ShortName selected={selected}>{shortNames.get(person.id) ?? person.name}</ShortName>
            </button>
          );
        })}
        {guests.map(({ id, name }) => {
          const shortName = shortNames.get(id) ?? name;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={false}
              aria-disabled="true"
              aria-label={name}
              tabIndex={-1}
              disabled={disabled}
              onClick={() => say(guestCannotPay(shortName))}
              className={PERSON_CLASS}
            >
              <GuestAvatar id={id} name={name} size="md" className="opacity-40" />
              <ShortName selected={false}>{shortName}</ShortName>
            </button>
          );
        })}
      </div>
      {guests.length > 0 && <TapNote note={note} />}
    </section>
  );
}
