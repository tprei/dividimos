import { isEveryoneLit, type PickTarget } from "@/rooms/domain/pick-line";
import type { RoomSnapshot, RoomView } from "@/rooms/domain/room";
import { isRoomHost } from "@/rooms/domain/room-policy";

const MOST_LETTERS_IN_NAMES = 16;
const nameList = new Intl.ListFormat("pt-BR", { style: "long", type: "conjunction" });

export interface PickSentence {
  before: string;
  people: string;
  after: string;
}

export function boardSubtitle(view: RoomView, labels: ReadonlyMap<string, string>): string | undefined {
  const { participants, selfParticipantId, status } = view.room;
  const self = participants.find((person) => person.id === selfParticipantId && !person.removed);
  if (view.role === "host" || !self || status === "cancelled" || status === "finalized") return undefined;
  if (status === "open" && !self.done) return undefined;
  const host = participants.find(isRoomHost);
  const name = (host && labels.get(host.id)) ?? "O anfitrião";
  return status === "closed" ? `${name} está fechando a conta` : `${name} fecha a conta quando todo mundo terminar`;
}

export const OWN_SENTENCE: PickSentence = { before: "Toque no que é", people: "seu", after: "" };
export const GROUP_SENTENCE: PickSentence = { before: "", people: "Quem dividiu este item?", after: "" };

export function pickSentence(
  room: RoomSnapshot,
  target: PickTarget,
  labels: ReadonlyMap<string, string>,
): PickSentence {
  if (target.length === 0) return { before: "", people: "Escolha quem dividiu", after: "" };
  const names = target.map((id) => (id === room.selfParticipantId ? "você" : (labels.get(id) ?? "")));
  if (target.length === 1) {
    return target[0] === room.selfParticipantId
      ? OWN_SENTENCE
      : { before: "Toque no que é de", people: names[0], after: "" };
  }
  if (target.length > 2 && isEveryoneLit(room, target)) {
    return { before: "Toque no que foi de", people: "todos", after: "" };
  }
  const listed = nameList.format(names);
  const people = listed.length > MOST_LETTERS_IN_NAMES ? `essas ${names.length} pessoas` : listed;
  return { before: "Toque no que", people, after: "dividiram" };
}
