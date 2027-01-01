"use client";

import { UserPlus, X } from "lucide-react";
import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { SplitPerson } from "@/expenses/ui/division/split-editor";
import { GuestsUnread } from "@/expenses/ui/wizard/guests-unread";
import type { GroupSnapshot } from "@/groups/domain/group";
import { GroupAvatar } from "@/groups/ui/profile/group-avatar";
import { AddPersonTile, PersonTile, PersonTileGrid, PersonTileSkeleton } from "@/people/ui/person-tile";
import { haptics } from "@/shared/device/haptics";
import { useBackHandler } from "@/shared/device/use-back-handler";
import { Button } from "@/shared/ui/button";
import { IconButton } from "@/shared/ui/icon-button";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { SectionCard } from "@/shared/ui/section-card";

export interface GroupPeopleProps {
  group: GroupSnapshot;
  meId: string;
  people: readonly (SplitPerson & { invited: boolean })[];
  includedIds: ReadonlySet<string>;
  onToggle: (id: string) => void;
  /** Someone new with no account, who comes in right away. */
  onAddGuest: (name: string) => void;
  onOtherPerson: () => void;
  /** Goes back to choosing another group or loose people. */
  onChangeGroup: () => void;
  /** The members are always known. The guests may still be on their way, or could not be read. */
  read: { status: "ready" } | { status: "pending" } | { status: "failed"; retrying: boolean; onRetry: () => void };
  onContinue: () => void;
}

const GUEST_SKELETONS = 2;
const LONGEST_NAME = 80;
const ADD = "Adicionar";
const NEW_GUEST = "Novo convidado";

/** Who of the group is in the bill: people with an account, and guests, who are picked or created right here. */
export function GroupPeople({
  group: { group, overview },
  meId,
  people,
  includedIds,
  onToggle,
  onAddGuest,
  onOtherPerson,
  onChangeGroup,
  read,
  onContinue,
}: GroupPeopleProps) {
  const continueRef = useRef<HTMLButtonElement>(null);
  const [newName, setNewName] = useState<string | null>(null);
  const typedName = newName?.trim() ?? "";
  const giveUp = () => setNewName(null);
  useBackHandler(newName !== null, giveUp);
  const pending = read.status === "pending";
  const words = [...people.map(({ label }) => label), ADD, NEW_GUEST];
  const included = people
    .filter(({ id }) => includedIds.has(id))
    .map(({ id, label }) => (id === meId ? "você" : label));
  const names = typedName === "" ? included : [...included, typedName];

  const addGuest = () => {
    haptics.selectionChanged();
    onAddGuest(typedName);
    giveUp();
    continueRef.current?.focus({ preventScroll: true });
  };
  const tilesOf = (areGuests: boolean) =>
    people
      .filter(({ isGuest }) => isGuest === areGuests)
      .map((person) => (
        <PersonTile
          key={person.id}
          {...person}
          fadesOut
          selected={includedIds.has(person.id)}
          onPress={() => onToggle(person.id)}
        />
      ));

  return (
    <div className="space-y-4">
      <SectionCard>
        <button
          type="button"
          onClick={() => {
            haptics.selectionChanged();
            onChangeGroup();
          }}
          className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left outline-none transition-colors hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
        >
          <span aria-hidden="true" className="shrink-0">
            <GroupAvatar name={group.name} avatar={overview?.avatar} groupId={group.id} size="sm" />
          </span>
          <span className="min-w-0 flex-1 text-base leading-5 font-semibold wrap-break-word">{group.name}</span>
          <span className="shrink-0 text-sm font-semibold text-primary-text">Trocar</span>
        </button>
        <PeopleSection title="Membros" words={words}>
          {tilesOf(false)}
          <AddPersonTile label={ADD} actionLabel="Adicionar pessoa" onPress={onOtherPerson} />
        </PeopleSection>
        <PeopleSection title="Convidados" words={words}>
          {tilesOf(true)}
          {pending && Array.from({ length: GUEST_SKELETONS }, (_, place) => <PersonTileSkeleton key={place} />)}
          {newName === null && <AddPersonTile label={NEW_GUEST} icon={<UserPlus />} onPress={() => setNewName("")} />}
        </PeopleSection>
        {pending && (
          <p role="status" className="sr-only">
            Carregando os convidados do grupo
          </p>
        )}
        {newName !== null && (
          <NewGuest
            name={newName}
            canAdd={typedName !== ""}
            onNameChange={setNewName}
            onAdd={addGuest}
            onGiveUp={giveUp}
          />
        )}
        {read.status === "failed" && <GuestsUnread retrying={read.retrying} onRetry={read.onRetry} />}
      </SectionCard>
      <Button
        ref={continueRef}
        type="button"
        className="h-auto min-h-12 w-full py-2 text-base whitespace-normal"
        disabled={names.length === 0}
        onClick={() => {
          if (typedName !== "") addGuest();
          onContinue();
        }}
      >
        <span className="min-w-0 wrap-break-word">{continueText(names)}</span>
      </Button>
    </div>
  );
}

function PeopleSection({ title, words, children }: { title: string; words: readonly string[]; children: ReactNode }) {
  return (
    <section className="border-t border-border pb-3">
      <h3 className="px-4 pt-3 pb-2 text-sm text-muted-foreground">{title}</h3>
      <div className="px-2">
        <PersonTileGrid label={title} words={words}>
          {children}
        </PersonTileGrid>
      </div>
    </section>
  );
}

function NewGuest({
  name,
  canAdd,
  onNameChange,
  onAdd,
  onGiveUp,
}: {
  name: string;
  canAdd: boolean;
  onNameChange: (name: string) => void;
  onAdd: () => void;
  onGiveUp: () => void;
}) {
  const fieldId = useId();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (canAdd) onAdd();
  };
  return (
    <form onSubmit={submit} className="px-4 pb-4">
      <div className="flex items-center justify-between">
        <Label htmlFor={fieldId}>{NEW_GUEST}</Label>
        <IconButton type="button" aria-label="Desistir do convidado novo" className="-mr-3" onClick={onGiveUp}>
          <X aria-hidden="true" className="size-4" />
        </IconButton>
      </div>
      <div className="flex gap-2">
        <Input
          id={fieldId}
          value={name}
          maxLength={LONGEST_NAME}
          placeholder="Nome"
          autoFocus
          autoComplete="off"
          enterKeyHint="done"
          className="min-w-0 flex-1"
          onChange={({ target }) => onNameChange(target.value)}
        />
        <Button type="submit" className="h-11 shrink-0" disabled={!canAdd}>
          {ADD}
        </Button>
      </div>
    </form>
  );
}

function continueText(names: readonly string[]): string {
  if (names.length === 0) return "Continuar";
  return names.length === 1 ? `Continuar só com ${names[0]}` : `Continuar com ${names.length} pessoas`;
}
