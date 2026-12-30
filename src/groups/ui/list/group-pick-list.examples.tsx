"use client";

import { useState } from "react";
import type { GroupSnapshot } from "@/groups/domain/group";
import { GroupPickList, NewGroupRow } from "@/groups/ui/list/group-pick-list";
import { Button } from "@/shared/ui/button";
import type { ExampleSet } from "@/shared/ui/example";

const ME = "u-nanda";

function group(id: string, name: string, people: string[]): GroupSnapshot {
  return {
    group: {
      id,
      kind: "group",
      name,
      creatorId: ME,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmState: "normal",
    dmCounterparty: null,
    members: people.map((person) => ({
      groupId: id,
      userId: `u-${person}`,
      status: "accepted",
      invitedBy: null,
      acceptedAt: "2026-01-02T00:00:00Z",
      user: { id: `u-${person}`, handle: person, name: person, avatarUrl: null, isBot: false },
    })),
    balances: [],
    guests: [],
    settlements: [],
    recentExpenses: [],
    expenseCount: 0,
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: null,
    pairwiseEdges: [],
    archivedAt: null,
    financialHistorySharedAt: null,
    formerGuests: [],
    formerMembers: [],
  };
}

const groups = [
  group("g-truco", "Truco de quinta", ["Luiza Andrade", "Bruno Costa", "Mari Souza"]),
  group("g-vizinhos", "Vizinhos do 302", ["João Teles", "Mari Souza"]),
  group("g-formatura", "Viagem de formatura da turma de Direito", [
    "Luiza Andrade",
    "Bruno Costa",
    "João Teles",
    "Mari Souza",
  ]),
];

const manyGroups = [
  ...groups,
  group("g-firma", "Almoço da firma", ["Bruno Costa"]),
  group("g-banda", "Banda", ["João Teles", "Luiza Andrade"]),
  group("g-pelada", "Pelada", ["Bruno Costa", "João Teles"]),
];

function PickExample({ list, start = null }: { list: GroupSnapshot[]; start?: string | null }) {
  const [groupId, setGroupId] = useState(start);
  return <GroupPickList className="@container" meId={ME} groups={list} groupId={groupId} onPick={setGroupId} />;
}

function NewGroupExample() {
  const [name, setName] = useState<string | null>("Galera do boteco");
  return (
    <GroupPickList className="@container" meId={ME} groups={groups} onPick={() => setName(null)}>
      <NewGroupRow name={name} onStart={() => setName("")} onNameChange={setName} onGiveUp={() => setName(null)}>
        <Button className="w-full text-base">Criar sala</Button>
      </NewGroupRow>
    </GroupPickList>
  );
}

export const groupPickListExamples: ExampleSet = {
  slug: "group-pick-list",
  name: "GroupPickList",
  group: "shared",
  source: "src/groups/ui/list/group-pick-list.tsx",
  useWhen:
    "Use it when one tap on a group answers where something goes, and move to PersonTile when the answer is people one by one.",
  examples: [
    { id: "chosen", title: "One already chosen", render: () => <PickExample list={groups} start="g-vizinhos" /> },
    { id: "many", title: "More than five groups", render: () => <PickExample list={manyGroups} /> },
    { id: "new-group", title: "Naming a new group", render: () => <NewGroupExample /> },
    {
      id: "busy",
      title: "Tap being answered",
      render: () => (
        <GroupPickList
          className="@container"
          meId={ME}
          groups={groups}
          busy={{ groupId: "g-truco", label: "Criando sala…" }}
          onPick={() => undefined}
        />
      ),
    },
    {
      id: "loading",
      title: "Groups on their way",
      render: () => (
        <GroupPickList className="@container" meId={ME} groups={[]} groupsPending onPick={() => undefined} />
      ),
    },
  ],
};
