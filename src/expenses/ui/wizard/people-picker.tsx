"use client";

import { motion } from "framer-motion";
import { Search } from "lucide-react";
import { Input } from "@/shared/ui/input";
import { fade, popIn } from "@/shared/ui/animations";
import type { Guest } from "@/expenses/domain/expense-draft";
import type { GroupGuest } from "@/ledger/domain/spending";
import type { Me, Person } from "@/people/domain/person";
import { usePeoplePicker } from "./use-people-picker";
import { PeoplePickerResults } from "./people-picker-results";

export interface PeoplePickerProps {
  me: Me;
  selectedIds: readonly string[];
  showSuggestions: boolean;
  autoFocus?: boolean;
  /** Shown under the field until something is typed. */
  emptyHint?: string;
  /** The guests of the group the bill goes to, on the bill or not. */
  groupGuests: readonly GroupGuest[];
  onAddPerson: (profile: Person) => void;
  onAddGroupGuest: (guest: Guest) => void;
  onAddGuest: (name: string) => void;
}

export function PeoplePicker({
  me,
  selectedIds,
  showSuggestions,
  autoFocus = false,
  emptyHint,
  groupGuests,
  onAddPerson,
  onAddGroupGuest,
  onAddGuest,
}: PeoplePickerProps): React.JSX.Element {
  const picker = usePeoplePicker({
    me, selectedIds, showSuggestions, groupGuests, onAddPerson, onAddGroupGuest, onAddGuest,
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
    trimmedQuery,
    showGuest,
    visibleGuests,
    addPerson,
    addGroupGuest,
    addGuest,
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
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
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
            onFocus={(event) => event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" })}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              const firstGuest = visibleGuests.find(({ id }) => !selected.has(id));
              if (trimmedQuery !== "" && firstGuest) {
                addGroupGuest(firstGuest);
                return;
              }
              if (handleQuery.kind === "explicit") {
                const knownExact = knownPeople.find((profile) => profile.handle.toLowerCase() === handleQuery.handle);
                if (knownExact) addPerson(knownExact);
                else if (foundProfile !== null && foundProfile.handle.toLowerCase() === handleQuery.handle) addPerson(foundProfile);
                else if (lookup.status === "not_found" && showGuest) addGuest();
                return;
              }
              const firstLocal = localMatches.find((profile) => profile.id !== me.id && !selected.has(profile.id));
              if (firstLocal) addPerson(firstLocal);
              else if (foundProfile !== null && foundProfile.id !== me.id && !selected.has(foundProfile.id)) addPerson(foundProfile);
              else if (showGuest) addGuest();
            }}
            className="scroll-my-3 pl-9"
          />
        </div>
      </div>
      <PeoplePickerResults picker={picker} emptyHint={emptyHint} />
    </motion.div>
  );
}
