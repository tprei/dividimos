"use client";

import { UserPlus } from "lucide-react";
import type { SplitPerson } from "@/expenses/ui/division/split-editor";
import type { GroupSnapshot } from "@/groups/domain/group";
import { GroupPickList, NewGroupRow } from "@/groups/ui/list/group-pick-list";
import { AddPersonTile, PersonTile, PersonTileGrid } from "@/people/ui/person-tile";
import { Button } from "@/shared/ui/button";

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
        <GroupPickList
          meId={meId}
          groups={groups}
          groupsPending={groupsPending}
          groupId={groupId}
          onPick={onPickGroup}
        >
          <NewGroupRow
            name={newGroupName}
            autoFocus
            onStart={() => onNewGroup("")}
            onNameChange={onNewGroup}
            onGiveUp={() => onNewGroup(null)}
          />
        </GroupPickList>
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
