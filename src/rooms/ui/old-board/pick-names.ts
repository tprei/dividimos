import type { PickTarget } from "@/rooms/domain/old-board/pick-line";
import type { PickRow } from "@/rooms/domain/old-board/pick-rows";
import type { RoomPeople } from "@/rooms/ui/board/use-room-people";

const nameList = new Intl.ListFormat("pt-BR", { style: "long", type: "conjunction" });

function namesInSentence(ids: readonly string[], people: RoomPeople, selfId: string): string[] {
  return ids.flatMap((id) => {
    const label = id === selfId ? "você" : people.labels.get(id);
    return label === undefined ? [] : [label];
  });
}

export interface TargetSuffixes {
  add: string;
  remove: string;
}

export function targetSuffixes(target: PickTarget, people: RoomPeople, selfId: string): TargetSuffixes {
  if (target.kind === "everyone") return { add: " para todos", remove: " de todos" };
  if (target.participantId === selfId) return { add: "", remove: "" };
  const name = people.labels.get(target.participantId) ?? "";
  return { add: ` para ${name}`, remove: ` de ${name}` };
}

export function rowActionName(row: PickRow, target: PickTarget, suffixes: TargetSuffixes): string {
  const { description } = row;
  if (row.blocked === "divided") return `${description} já está dividido`;
  if (row.blocked === "none_left") return `${description}: todas as unidades já têm dono`;
  if (row.action === "remove") return `Tirar ${description}${suffixes.remove}`;
  if (row.kind === "single") return `Marcar ${description}${suffixes.add}`;
  if (target.kind === "everyone") return `Dividir ${description} entre todos`;
  return `${row.action === "join" ? "Dividir" : "Somar"} 1 ${description}${suffixes.add}`;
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

export function unitName(
  row: Extract<PickRow, { kind: "units" }>,
  index: number,
  people: RoomPeople,
  selfId: string,
): string {
  const ids = row.units[index].holders.faces.map((face) => face.participantId);
  const names = namesInSentence(ids, people, selfId);
  const owners = names.length === 0 ? "sem dono" : `de ${nameList.format(names)}`;
  const blocked = row.units[index].blocked === "divided" ? ", já dividido" : "";
  return `${row.description}, ${index + 1} de ${row.units.length}, ${owners}${blocked}`;
}
