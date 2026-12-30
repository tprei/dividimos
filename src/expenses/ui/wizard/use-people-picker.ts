"use client";

import { useReducedMotion } from "framer-motion";
import { useId, useMemo, useRef, useState } from "react";
import type { Guest } from "@/expenses/domain/expense-draft";
import { fromGroup, guestNamed } from "@/expenses/domain/group-guest";
import { useHandleLookup } from "@/groups/ui/invite/use-handle-lookup";
import { haptics } from "@/shared/device/haptics";
import { matchPeople, parseHandleQuery } from "@/people/domain/person-search";
import { useAppStore } from "@/store/app-store";
import { rankKnownPeople } from "@/groups/application/known-people";
import type { Person } from "@/people/domain/person";
import type { PeoplePickerProps } from "./people-picker";

export function usePeoplePicker({
  me,
  selectedIds,
  showSuggestions,
  groupGuests,
  onAddPerson,
  onAddGroupGuest,
  onAddGuest,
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
  const suggestions = useMemo(
    () => knownPeople.filter((profile) => !selected.has(profile.id)),
    [knownPeople, selected],
  );
  const trimmedQuery = query.trim();
  const normalizedQuery = trimmedQuery.replace(/^@/, "").toLowerCase();
  const handleQuery = parseHandleQuery(query);
  const isMyHandle = normalizedQuery !== "" && normalizedQuery === me.handle.toLowerCase();
  const isKnownHandle = normalizedQuery !== "" && knownPeople.some((profile) => profile.handle.toLowerCase() === normalizedQuery);
  const remoteHandle = handleQuery.kind === "explicit" && !isKnownHandle && !isMyHandle
    ? handleQuery.handle
    : null;
  const { lookup, retry } = useHandleLookup(remoteHandle);
  const foundProfile = lookup.status === "found" ? lookup.profile : null;
  const isFoundHandle = foundProfile !== null && foundProfile.handle.toLowerCase() === normalizedQuery;
  const isGroupGuest = guestNamed(groupGuests, trimmedQuery) !== undefined;
  const showGuest =
    trimmedQuery !== "" && !trimmedQuery.startsWith("@") && !isKnownHandle && !isFoundHandle && !isGroupGuest;
  const showHandleAction = handleQuery.kind === "implicit" && !isKnownHandle && !isMyHandle;
  const idleSuggestions = trimmedQuery === "" && showSuggestions;
  const guests = groupGuests.map(fromGroup);
  let visibleGuests: Guest[] = [];
  if (trimmedQuery !== "") visibleGuests = matchPeople(guests, query);
  else if (idleSuggestions) visibleGuests = guests.filter(({ id }) => !selected.has(id));
  let visiblePeople: Person[] = [];
  if (trimmedQuery !== "") {
    visiblePeople = localMatches;
  } else if (idleSuggestions && showAllSuggestions) {
    visiblePeople = suggestions;
  } else if (idleSuggestions) {
    visiblePeople = suggestions.slice(0, 6);
  }
  const hasResults = visibleGuests.length > 0 || visiblePeople.length > 0 || isMyHandle || lookup.status !== "idle" || showGuest || showHandleAction;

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

  const addGroupGuest = (guest: Guest) => {
    haptics.selectionChanged();
    onAddGroupGuest(guest);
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
    showHandleAction,
    idleSuggestions,
    visibleGuests,
    visiblePeople,
    hasResults,
    focusInput,
    addPerson,
    addGroupGuest,
    addGuest,
  };
}

export type PeoplePickerState = ReturnType<typeof usePeoplePicker>;
