"use client";

import { motion } from "framer-motion";
import { Search } from "lucide-react";
import { Input } from "@/shared/ui/input";
import { fade, popIn } from "@/shared/ui/animations";
import type { Me, Person } from "@/people/domain/person";
import { usePeoplePicker } from "./use-people-picker";
import { PeoplePickerResults } from "./people-picker-results";

export interface GroupGuestOption {
  id: string;
  name: string;
  /** The name that already tells two guests apart. */
  label: string;
}

export interface PeoplePickerProps {
  me: Me;
  selectedIds: readonly string[];
  showSuggestions: boolean;
  autoFocus?: boolean;
  /** People with no account who are already in the bill's group. */
  groupGuests?: readonly GroupGuestOption[];
  onAddPerson: (profile: Person) => void;
  onAddGuest: (name: string) => void;
  onAddGroupGuest?: (id: string) => void;
}

export function PeoplePicker({
  me,
  selectedIds,
  showSuggestions,
  autoFocus = false,
  groupGuests,
  onAddPerson,
  onAddGuest,
  onAddGroupGuest,
}: PeoplePickerProps): React.JSX.Element {
  const picker = usePeoplePicker({
    me,
    selectedIds,
    showSuggestions,
    groupGuests,
    onAddPerson,
    onAddGuest,
    onAddGroupGuest,
  });
  const {
    query,
    setQuery,
    setShowAllSuggestions,
    inputRef,
    resultsId,
    reduceMotion,
    knownPeople,
    selected,
    localMatches,
    handleQuery,
    lookup,
    foundProfile,
    showGuest,
    guestMatches,
    addPerson,
    addGuest,
    addGroupGuest,
  } = picker;

  return (
    <motion.div
      variants={reduceMotion ? fade : popIn}
      initial="hidden"
      animate="visible"
      className="min-w-0 space-y-1.5"
    >
      <div className="sticky top-0 z-10 bg-background pb-1 pt-1">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            ref={inputRef}
            type="text"
            aria-label="Adicionar pessoas"
            aria-controls={resultsId}
            placeholder="Nome ou @handle"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
            autoFocus={autoFocus}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setShowAllSuggestions(false);
            }}
            onFocus={(event) =>
              event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" })
            }
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              const firstGuest = guestMatches.find((guest) => !selected.has(guest.id));
              if (firstGuest) addGroupGuest(firstGuest);
              if (guestMatches.length > 0) return;
              if (handleQuery.kind === "explicit") {
                const knownExact = knownPeople.find((profile) => profile.handle.toLowerCase() === handleQuery.handle);
                if (knownExact) addPerson(knownExact);
                else if (foundProfile !== null && foundProfile.handle.toLowerCase() === handleQuery.handle)
                  addPerson(foundProfile);
                else if (lookup.status === "not_found" && showGuest) addGuest();
                return;
              }
              const firstLocal = localMatches.find((profile) => profile.id !== me.id && !selected.has(profile.id));
              if (firstLocal) addPerson(firstLocal);
              else if (foundProfile !== null && foundProfile.id !== me.id && !selected.has(foundProfile.id))
                addPerson(foundProfile);
              else if (showGuest) addGuest();
            }}
            className="scroll-my-3 pl-9"
          />
        </div>
      </div>
      <PeoplePickerResults picker={picker} />
    </motion.div>
  );
}
