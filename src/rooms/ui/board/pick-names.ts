import type { PickTarget, RepeatOffer } from "@/rooms/domain/pick-line";
import type { FaceGroup, PickRow } from "@/rooms/domain/pick-rows";
import type { RoomPeople } from "@/rooms/ui/board/use-room-people";

const nameList = new Intl.ListFormat("pt-BR", { style: "long", type: "conjunction" });

function namesInSentence(ids: readonly string[], people: RoomPeople, selfId: string): string[] {
  return ids.flatMap((id) => {
    const label = id === selfId ? "você" : people.labels.get(id);
    return label === undefined ? [] : [label];
  });
}

export interface TargetNames {
  several: string | null;
  add: string;
  remove: string;
}

export function targetNames(target: PickTarget, people: RoomPeople, selfId: string): TargetNames {
  if (target.length === 0) return { several: null, add: "", remove: "" };
  if (target.length === 1) {
    if (target[0] === selfId) return { several: null, add: "", remove: "" };
    const name = people.labels.get(target[0]) ?? "";
    return { several: null, add: ` para ${name}`, remove: ` de ${name}` };
  }
  const everyone = target.length > 2 && target.length === people.active.length;
  const several = everyone ? "todos" : nameList.format(namesInSentence(target, people, selfId));
  return { several, add: ` para ${several}`, remove: ` de ${several}` };
}

export function rowActionName(row: PickRow, names: TargetNames): string {
  const { description } = row;
  if (row.kind === "single" && row.group?.kind === "open") return `Fechar ${description}`;
  if (row.action === "open") return `Abrir ${description}`;
  if (row.blocked === "nobody_lit") return `${description}, escolha quem dividiu`;
  if (row.blocked === "divided") return `${description} já está dividido`;
  if (row.action === "full") return `${description}: todas as unidades já têm dono`;
  if (row.action === "remove") return `Tirar ${description}${names.remove}`;
  const amount = row.kind === "single" ? "" : "1 ";
  if (names.several !== null) return `Dividir ${amount}${description} entre ${names.several}`;
  return row.kind === "single" ? `Marcar ${description}${names.add}` : `Somar 1 ${description}${names.add}`;
}

function rowOwnerIds(row: PickRow): string[] {
  switch (row.kind) {
    case "single":
    case "tally":
      return row.holders.faces.map((face) => face.participantId);
    case "units":
      return row.units.flatMap((unit) => unit.holders.faces.map((face) => face.participantId));
  }
}

export function rowOwners(row: PickRow, people: RoomPeople, selfId: string): string {
  const names = namesInSentence([...new Set(rowOwnerIds(row))], people, selfId);
  if (names.length === 0) return "Sem dono";
  return `De ${nameList.format(names)}${row.hasFree ? ", parte sem dono" : ""}`;
}

export function repeatText({ free, units, wholeLine }: RepeatOffer): string {
  if (wholeLine) return units === 2 ? "Repetir nos 2 itens" : `Repetir em todos os ${units} itens`;
  return free === 1 ? "Repetir no item livre" : `Repetir nos ${free} itens livres`;
}

function ownersText({ faces }: FaceGroup, people: RoomPeople, selfId: string): string {
  const names = namesInSentence(
    faces.map((face) => face.participantId),
    people,
    selfId,
  );
  return names.length === 0 ? "sem dono" : `de ${nameList.format(names)}`;
}

export function groupName(row: Extract<PickRow, { kind: "single" }>, people: RoomPeople, selfId: string): string {
  return `${row.description}, ${ownersText(row.holders, people, selfId)}`;
}

export function unitName(
  row: Extract<PickRow, { kind: "units" }>,
  index: number,
  people: RoomPeople,
  selfId: string,
): string {
  const { holders, blocked } = row.units[index];
  const owners = ownersText(holders, people, selfId);
  return `${row.description}, ${index + 1} de ${row.units.length}, ${owners}${blocked === "divided" ? ", já dividido" : ""}`;
}
