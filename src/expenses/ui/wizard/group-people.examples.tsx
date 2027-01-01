"use client";

import { useState } from "react";
import { GroupPeople, type GroupPeopleProps } from "@/expenses/ui/wizard/group-people";
import type { GroupMember, GroupSnapshot } from "@/groups/domain/group";
import type { ExampleSet } from "@/shared/ui/example";

type GroupPerson = GroupPeopleProps["people"][number];

const ME = "marina";
const GROUP_ID = "floripa";
const SINCE = "2026-01-02T00:00:00Z";

function person(
  id: string,
  name: string,
  label: string,
  kind: "accepted" | "invited" | "guest" = "accepted",
): GroupPerson {
  return { id, name, label, avatarUrl: null, isGuest: kind === "guest", invited: kind === "invited" };
}

function groupOf(name: string, people: readonly GroupPerson[]): GroupSnapshot {
  const members = people
    .filter(({ isGuest }) => !isGuest)
    .map(({ id, name: fullName, invited }): GroupMember => ({
      groupId: GROUP_ID,
      userId: id,
      status: invited ? "invited" : "accepted",
      invitedBy: null,
      acceptedAt: invited ? null : SINCE,
      user: { id, handle: id, name: fullName, avatarUrl: null, isBot: false },
    }));
  return {
    group: {
      id: GROUP_ID,
      kind: "group",
      name,
      creatorId: ME,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: SINCE,
    },
    dmState: "normal",
    dmCounterparty: null,
    members,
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

const marina = person(ME, "Marina Prado", "Você");
const accepted = [
  marina,
  person("caio", "Caio Nunes", "Caio"),
  person("bia", "Bia Ferraz", "Bia"),
  person("rafa", "Rafa Moreira", "Rafa"),
  person("duda", "Duda Lins", "Duda"),
];
const floripa = [
  ...accepted,
  person("nina", "Nina Teles", "Nina", "invited"),
  person("guest-joao", "João", "João", "guest"),
  person("guest-lu", "Lu", "Lu", "guest"),
];
const bigGroup = [
  marina,
  person("maximiliano", "Maximiliano Fontoura", "Maximiliano"),
  person("ana-1", "Ana Souza", "Ana S."),
  person("ana-2", "Ana Teixeira", "Ana T.", "invited"),
  person("bartolomeu", "Bartolomeu da Conceição", "Bartolomeu", "invited"),
  person("caio", "Caio Nunes", "Caio"),
  person("leo", "Léo Andrade", "Léo"),
  person("tati", "Tatiana Reis", "Tatiana"),
  person("guest-maria", "Maria Aparecida dos Santos", "Maria Aparecida dos Santos", "guest"),
  person("guest-joao-1", "João", "João", "guest"),
  person("guest-joao-2", "João", "João 2", "guest"),
  person("guest-lu", "Lu", "Lu", "guest"),
];

function PickFromGroup({
  name = "Viagem Floripa",
  people = floripa,
  startOut = [],
  read = { status: "ready" },
}: {
  name?: string;
  people?: readonly GroupPerson[];
  startOut?: readonly string[];
  read?: GroupPeopleProps["read"];
}) {
  const [out, setOut] = useState(startOut);
  const [added, setAdded] = useState<readonly GroupPerson[]>([]);
  const everyone = [...people, ...added];
  return (
    <GroupPeople
      group={groupOf(name, people)}
      meId={ME}
      people={everyone}
      includedIds={new Set(everyone.map(({ id }) => id).filter((id) => !out.includes(id)))}
      onToggle={(id) => setOut((ids) => (ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id]))}
      onAddGuest={(typed) =>
        setAdded((guests) => [...guests, person(`guest-new-${guests.length}`, typed, typed, "guest")])
      }
      onOtherPerson={() => undefined}
      onChangeGroup={() => undefined}
      read={read}
      onContinue={() => undefined}
    />
  );
}

export const groupPeopleExamples: ExampleSet = {
  slug: "group-people",
  name: "GroupPeople",
  group: "shared",
  source: "src/expenses/ui/wizard/group-people.tsx",
  useWhen:
    "Use it when a bill already has a group and its people go in or out one by one, and use GroupPickList while the group itself is still being chosen.",
  examples: [
    { id: "one-out", title: "One person out", render: () => <PickFromGroup startOut={["nina"]} /> },
    { id: "everyone", title: "Everybody in", render: () => <PickFromGroup /> },
    {
      id: "big-group",
      title: "Twelve people, long and repeated names",
      render: () => (
        <PickFromGroup
          name="Viagem de formatura da turma de Direito"
          people={bigGroup}
          startOut={["leo", "ana-2", "guest-joao-2"]}
        />
      ),
    },
    {
      id: "one-left",
      title: "Only one person in",
      render: () => <PickFromGroup startOut={floripa.map(({ id }) => id).filter((id) => id !== ME)} />,
    },
    { id: "nobody", title: "Nobody in", render: () => <PickFromGroup startOut={floripa.map(({ id }) => id)} /> },
    { id: "empty", title: "Nobody else in the group yet", render: () => <PickFromGroup people={[marina]} /> },
    {
      id: "loading",
      title: "Guests on their way",
      render: () => <PickFromGroup people={accepted} read={{ status: "pending" }} />,
    },
    {
      id: "failed",
      title: "Guests could not be read",
      render: () => (
        <PickFromGroup people={accepted} read={{ status: "failed", retrying: false, onRetry: () => undefined }} />
      ),
    },
    {
      id: "retrying",
      title: "Reading the guests again",
      render: () => (
        <PickFromGroup people={accepted} read={{ status: "failed", retrying: true, onRetry: () => undefined }} />
      ),
    },
  ],
};
