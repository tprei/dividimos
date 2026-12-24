"use client";

import { Check, ChevronDown, ChevronRight, Plus, UserPlus, X } from "lucide-react";
import { useState } from "react";
import type { SplitPerson } from "@/expenses/ui/division/split-editor";
import type { GroupSnapshot } from "@/groups/domain/group";
import { otherAcceptedMembers } from "@/groups/domain/membership";
import { GroupAvatar } from "@/groups/ui/profile/group-avatar";
import { AvatarStack } from "@/people/ui/avatar-stack";
import { AddPersonTile, PersonTile, PersonTileGrid } from "@/people/ui/person-tile";
import { haptics } from "@/shared/device/haptics";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { SectionCard } from "@/shared/ui/section-card";
import { Skeleton } from "@/shared/ui/skeleton";

const GROUPS_AT_FIRST = 4;
const ROW_CLASS =
  "flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left outline-none transition-colors hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-muted/60";
const HINT_CLASS = "px-1 text-sm text-muted-foreground";

export interface WithWhomProps {
  meId: string;
  groups: GroupSnapshot[];
  /** Groups are still on their way, so an empty list means nothing yet. */
  groupsPending: boolean;
  /** The group the bill already goes to. */
  groupId: string | null;
  onPickGroup: (groupId: string) => void;
  /** Name typed for a group that is born with this bill, or null when none is being made. */
  newGroupName: string | null;
  /** Null gives up on the new group. */
  onNewGroup: (name: string | null) => void;
  people: readonly SplitPerson[];
  pickedIds: ReadonlySet<string>;
  onTogglePerson: (id: string) => void;
  onOtherPerson: () => void;
  /** Who the bill is with so far, already written out. Null while nobody is. */
  answer: string | null;
  onContinue: () => void;
}

/** "Com quem?": one tap on a group answers, and people can be picked one by one. */
export function WithWhom({
  meId, groups, groupsPending, groupId, onPickGroup, newGroupName, onNewGroup,
  people, pickedIds, onTogglePerson, onOtherPerson, answer, onContinue,
}: WithWhomProps) {
  const naming = newGroupName !== null;
  return (
    <div className="space-y-4">
      <section className="space-y-1.5">
        <h3 className={HINT_CLASS}>Um grupo</h3>
        <GroupList
          meId={meId}
          groups={groups}
          pending={groupsPending}
          groupId={groupId}
          onPick={onPickGroup}
          newGroupName={newGroupName}
          onNewGroup={onNewGroup}
        />
      </section>
      <section className="space-y-2">
        <h3 className={HINT_CLASS}>{naming ? "Quem entra no grupo novo" : "Ou escolha as pessoas"}</h3>
        <PersonTileGrid label="Pessoas" words={[...people.map((person) => person.label), "pessoa"]}>
          {people.map((person) => (
            <PersonTile
              key={person.id}
              {...person}
              selected={pickedIds.has(person.id)}
              onPress={() => onTogglePerson(person.id)}
            />
          ))}
          <AddPersonTile label="Outra pessoa" icon={<UserPlus aria-hidden="true" />} onPress={onOtherPerson} />
        </PersonTileGrid>
      </section>
      {answer && (
        <Button type="button" className="h-auto min-h-12 w-full py-2 text-base whitespace-normal" onClick={onContinue}>
          <span className="min-w-0 wrap-break-word">Continuar com {answer}</span>
        </Button>
      )}
    </div>
  );
}

function GroupList({ meId, groups, pending, groupId, onPick, newGroupName, onNewGroup }: {
  meId: string;
  groups: GroupSnapshot[];
  pending: boolean;
  groupId: string | null;
  onPick: (groupId: string) => void;
  newGroupName: string | null;
  onNewGroup: (name: string | null) => void;
}) {
  const [showsAll, setShowsAll] = useState(false);
  const current = groups.filter(({ group }) => group.id === groupId);
  const ordered = [...current, ...groups.filter(({ group }) => group.id !== groupId)];
  const visible = showsAll || groups.length <= GROUPS_AT_FIRST + 1 ? ordered : ordered.slice(0, GROUPS_AT_FIRST);
  const hiddenCount = ordered.length - visible.length;
  return (
    <SectionCard className="divide-y divide-border">
      {visible.map((snapshot) => (
        <GroupRow
          key={snapshot.group.id}
          meId={meId}
          snapshot={snapshot}
          current={snapshot.group.id === groupId}
          onPick={() => onPick(snapshot.group.id)}
        />
      ))}
      {groups.length === 0 && pending && (
        <div role="status" aria-label="Carregando grupos" className="divide-y divide-border">
          {[1, 2, 3].map((row) => (
            <div key={row} className="flex min-h-14 items-center gap-3 px-3 py-2">
              <Skeleton className="size-8 shrink-0 rounded-group-mark" />
              <Skeleton className="h-4 w-32" />
            </div>
          ))}
        </div>
      )}
      {hiddenCount > 0 && (
        <button
          type="button"
          className={`${ROW_CLASS} justify-center text-sm font-semibold text-primary-text`}
          onClick={() => setShowsAll(true)}
        >
          Ver mais {hiddenCount} grupos
          <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
        </button>
      )}
      <NewGroupRow name={newGroupName} onChange={onNewGroup} />
    </SectionCard>
  );
}

function GroupRow({ meId, snapshot, current, onPick }: {
  meId: string;
  snapshot: GroupSnapshot;
  current: boolean;
  onPick: () => void;
}) {
  const { group, members, overview } = snapshot;
  const others = otherAcceptedMembers(members, meId).map((member) => member.user);
  return (
    <button
      type="button"
      aria-label={group.name}
      aria-current={current || undefined}
      onClick={() => {
        haptics.selectionChanged();
        onPick();
      }}
      className={ROW_CLASS}
    >
      <GroupAvatar name={group.name} avatar={overview?.avatar} groupId={group.id} size="sm" />
      <span className="min-w-0 flex-1 text-base leading-5 font-semibold wrap-break-word">{group.name}</span>
      <AvatarStack people={others} className="shrink-0 large-text:hidden" />
      {current ? (
        <Check aria-hidden="true" className="size-4 shrink-0 text-primary-text" />
      ) : (
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      )}
    </button>
  );
}

function NewGroupRow({ name, onChange }: { name: string | null; onChange: (name: string | null) => void }) {
  const mark = (
    <span
      aria-hidden="true"
      className="flex size-8 shrink-0 items-center justify-center rounded-group-mark border border-dashed border-muted-foreground/60 text-primary-text"
    >
      <Plus className="size-4" />
    </span>
  );
  if (name === null) {
    return (
      <button
        type="button"
        onClick={() => {
          haptics.selectionChanged();
          onChange("");
        }}
        className={ROW_CLASS}
      >
        {mark}
        <span className="min-w-0 flex-1 text-base leading-5 font-semibold">Novo grupo</span>
      </button>
    );
  }
  return (
    <div className="flex min-h-14 items-center gap-3 py-1.5 pr-1 pl-3">
      {mark}
      <Input
        aria-label="Nome do grupo"
        placeholder="Nome do grupo"
        value={name}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
        autoFocus
        autoComplete="off"
        enterKeyHint="done"
        className="min-w-0 flex-1"
      />
      <Button type="button" variant="ghost" size="icon" aria-label="Desistir do grupo novo" onClick={() => onChange(null)}>
        <X aria-hidden="true" className="size-4" />
      </Button>
    </div>
  );
}
