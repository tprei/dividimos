"use client";

import { AtSign, ChevronDown, ChevronRight, Plus } from "lucide-react";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { ContactRowSkeleton } from "@/shared/ui/skeleton";
import { Button } from "@/shared/ui/button";
import { PERSON_ROW_CLASS, PersonRow, PersonRowText, RowMark } from "./person-row";
import type { PeoplePickerState } from "./use-people-picker";

export function PeoplePickerResults({ picker, emptyHint }: { picker: PeoplePickerState; emptyHint?: string }) {
  const {
    idleSuggestions,
    suggestions,
    resultsId,
    hasResults,
    visiblePeople,
    selected,
    isMyHandle,
    lookup,
    retry,
    me,
    blockedIds,
    addPerson,
    showHandleAction,
    handleQuery,
    setQuery,
    focusInput,
    showGuest,
    trimmedQuery,
    addGuest,
    showAllSuggestions,
    setShowAllSuggestions,
    knownPeople,
  } = picker;

  return (
    <>
      {idleSuggestions && suggestions.length > 0 && (
        <p className="px-1 text-xs font-semibold text-muted-foreground">Pessoas recentes</p>
      )}
      <div
        id={resultsId}
        className="max-h-[min(24rem,calc(var(--app-viewport-height)-7rem-env(safe-area-inset-top)-env(safe-area-inset-bottom)))] overflow-y-auto overscroll-contain rounded-panel empty:hidden"
      >
        {hasResults && (
          <div className="divide-y divide-border overflow-hidden rounded-panel border border-border bg-card">
            {visiblePeople.map((profile) => (
              <PersonRow key={profile.id} profile={profile} selected={selected.has(profile.id)} onAdd={addPerson} />
            ))}

            {isMyHandle && (
              <p role="status" className="flex min-h-12 items-center px-3 text-sm text-muted-foreground">
                Esse é você
              </p>
            )}

            {lookup.status === "loading" && (
              <div role="status" aria-label={`Buscando @${lookup.handle}`} className="px-1">
                <ContactRowSkeleton />
              </div>
            )}

            {lookup.status === "found" && lookup.profile.id === me.id && (
              <p role="status" className="flex min-h-12 items-center px-3 text-sm text-muted-foreground">
                Esse é você
              </p>
            )}

            {lookup.status === "found" && lookup.profile.id !== me.id && blockedIds.has(lookup.profile.id) && (
              <p role="status" className="min-h-12 break-words px-3 py-3 text-sm text-muted-foreground">
                Essa pessoa não está disponível para esta conta.
              </p>
            )}

            {lookup.status === "found" && lookup.profile.id !== me.id && !blockedIds.has(lookup.profile.id) && (
              <PersonRow profile={lookup.profile} selected={selected.has(lookup.profile.id)} onAdd={addPerson} />
            )}

            {lookup.status === "not_found" && (
              <p role="status" className="min-h-12 break-words px-3 py-3 text-sm text-muted-foreground">
                Ninguém com @{lookup.handle}
              </p>
            )}

            {lookup.status === "failed" && (
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-1.5">
                <p role="status" className="min-w-0 flex-1 break-words text-sm text-destructive-text">
                  Não foi possível buscar @{lookup.handle}.
                </p>
                <Button type="button" variant="outline" size="sm" onClick={retry}>
                  Tentar novamente
                </Button>
              </div>
            )}

            {showGuest && (
              <Button
                type="button"
                variant="ghost"
                aria-label={`Adicionar ${trimmedQuery} como convidado`}
                onClick={addGuest}
                className={PERSON_ROW_CLASS}
              >
                <GuestAvatar id={`guest:${trimmedQuery}`} name={trimmedQuery} size="sm" />
                <PersonRowText title={`Adicionar ${trimmedQuery}`} detail="Não precisa ter conta" />
                <RowMark icon={Plus} />
              </Button>
            )}

            {showHandleAction && handleQuery.kind === "implicit" && (
              <Button
                type="button"
                variant="ghost"
                aria-label={`Buscar @${handleQuery.handle}`}
                onClick={() => {
                  setQuery(`@${handleQuery.handle}`);
                  focusInput();
                }}
                className={PERSON_ROW_CLASS}
              >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted">
                  <AtSign className="size-4 text-muted-foreground" aria-hidden="true" />
                </span>
                <PersonRowText title={`Buscar @${handleQuery.handle}`} detail="Pelo @ exato de quem tem conta" />
                <RowMark icon={ChevronRight} />
              </Button>
            )}

            {idleSuggestions && !showAllSuggestions && suggestions.length > 6 && (
              <Button
                type="button"
                variant="ghost"
                aria-expanded={showAllSuggestions}
                aria-controls={resultsId}
                onClick={() => setShowAllSuggestions(true)}
                className="min-h-11 w-full gap-1.5 rounded-none border-0 text-primary-text focus-visible:ring-inset motion-safe:active:scale-100"
              >
                Ver mais pessoas
                <ChevronDown className="size-4" aria-hidden="true" />
              </Button>
            )}
          </div>
        )}
      </div>

      {idleSuggestions && knownPeople.length === 0 && !emptyHint && (
        <p className="px-1 text-sm text-muted-foreground">Digite um nome ou @handle para adicionar alguém.</p>
      )}
      {emptyHint && trimmedQuery === "" && <p className="px-1 text-sm text-muted-foreground">{emptyHint}</p>}
    </>
  );
}
