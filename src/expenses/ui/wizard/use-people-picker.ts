"use client";

import { useReducedMotion } from "framer-motion";
import { useId, useMemo, useRef, useState } from "react";
import { useHandleLookup } from "@/groups/ui/invite/use-handle-lookup";
import { haptics } from "@/shared/device/haptics";
import { matchPeople, parseHandleQuery } from "@/people/domain/person-search";
import { useAppStore } from "@/store/app-store";
import { rankKnownPeople } from "@/groups/application/known-people";
import type { Person } from "@/people/domain/person";
import type { GroupGuestOption, PeoplePickerProps } from "./people-picker";

const NO_GUESTS: readonly GroupGuestOption[] = [];

export function usePeoplePicker({
  me,
  selectedIds,
  showSuggestions,
  groupGuests = NO_GUESTS,
  onAddPerson,
  onAddGuest,
  onAddGroupGuest,
}: PeoplePickerProps) {
  const [query, setQuery] = useState("");
  const [showAllSuggestions, setShowAllSuggestions] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsId = useId();
  const reduceMotion = useReducedMotion();
  const groups = useAppStore((s) => s.groups);
  const groupOrder = useAppStore((s) => s.groupOrder);
  const blockedUsers = useAppStore((s) => s.blockedUsers);
  const knownPeople = useMemo(
    () => rankKnownPeople(groups, groupOrder, me.id, blockedUsers),
    [groups, groupOrder, me.id, blockedUsers],
  );
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  const blockedIds = useMemo(() => new Set(blockedUsers.map((profile) => profile.id)), [blockedUsers]);
  const localMatches = useMemo(() => matchPeople(knownPeople, query), [knownPeople, query]);
  const guestMatches = useMemo(
    () =>
      matchPeople(
        groupGuests.map((guest) => ({ ...guest, handle: "" })),
        query,
      ),
    [groupGuests, query],
  );
  const suggestions = useMemo(
    () => knownPeople.filter((profile) => !selected.has(profile.id)),
    [knownPeople, selected],
  );
  const trimmedQuery = query.trim();
  const normalizedQuery = trimmedQuery.replace(/^@/, "").toLowerCase();
  const handleQuery = parseHandleQuery(query);
  const isMyHandle = normalizedQuery !== "" && normalizedQuery === me.handle.toLowerCase();
  const isKnownHandle =
    normalizedQuery !== "" && knownPeople.some((profile) => profile.handle.toLowerCase() === normalizedQuery);
  const remoteHandle = handleQuery.kind === "explicit" && !isKnownHandle && !isMyHandle ? handleQuery.handle : null;
  const { lookup, retry } = useHandleLookup(remoteHandle);
  const foundProfile = lookup.status === "found" ? lookup.profile : null;
  const isFoundHandle = foundProfile !== null && foundProfile.handle.toLowerCase() === normalizedQuery;
  const showGuest = trimmedQuery !== "" && !trimmedQuery.startsWith("@") && !isKnownHandle && !isFoundHandle;
  const showHandleAction = handleQuery.kind === "implicit" && !isKnownHandle && !isMyHandle;
  const idleSuggestions = trimmedQuery === "" && showSuggestions;
  let visiblePeople: Person[] = [];
  if (trimmedQuery !== "") {
    visiblePeople = localMatches;
  } else if (idleSuggestions && showAllSuggestions) {
    visiblePeople = suggestions;
  } else if (idleSuggestions) {
    visiblePeople = suggestions.slice(0, 6);
  }
  const hasResults =
    guestMatches.length > 0 ||
    visiblePeople.length > 0 ||
    isMyHandle ||
    lookup.status !== "idle" ||
    showGuest ||
    showHandleAction;

  const focusInput = () => {
    const input = inputRef.current;
    if (input === null) return;
    input.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      input.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    });
  };

  const addPerson = (profile: Person) => {
    if (profile.id === me.id || selected.has(profile.id) || blockedIds.has(profile.id)) return;
    haptics.selectionChanged();
    onAddPerson(profile);
    setQuery("");
    focusInput();
  };

  const addGroupGuest = ({ id }: GroupGuestOption) => {
    if (selected.has(id)) return;
    haptics.selectionChanged();
    onAddGroupGuest?.(id);
    setQuery("");
    focusInput();
  };

  const addGuest = () => {
    if (!showGuest) return;
    haptics.tap();
    onAddGuest(trimmedQuery);
    setQuery("");
    focusInput();
  };

  return {
    me,
    query,
    setQuery,
    showAllSuggestions,
    setShowAllSuggestions,
    inputRef,
    resultsId,
    reduceMotion,
    knownPeople,
    selected,
    blockedIds,
    localMatches,
    suggestions,
    trimmedQuery,
    handleQuery,
    isMyHandle,
    lookup,
    retry,
    foundProfile,
    showGuest,
    guestMatches,
    showHandleAction,
    idleSuggestions,
    visiblePeople,
    hasResults,
    focusInput,
    addPerson,
    addGuest,
    addGroupGuest,
  };
}

export type PeoplePickerState = ReturnType<typeof usePeoplePicker>;
