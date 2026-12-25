import type { GroupSnapshot } from "@/groups/domain/group";
import { namesInLine } from "@/people/domain/display-name";

export type RoomPlace =
  | { kind: "group"; snapshot: GroupSnapshot }
  | { kind: "new"; name: string };

export function placeName(place: RoomPlace): string {
  if (place.kind === "new") return place.name;
  return place.snapshot.dmCounterparty?.name ?? place.snapshot.group.name;
}

export function billInPlace(billTitle: string, place: RoomPlace): string {
  const name = placeName(place);
  if (name === billTitle) return billTitle;
  const isConversation = place.kind === "group" && place.snapshot.dmCounterparty !== null;
  return `${billTitle} ${isConversation ? "com" : "em"} ${name}`;
}

export function joiningText(names: readonly string[]): string {
  return names.length === 1
    ? `Ao criar essa conta, ${names[0]} fará parte do grupo.`
    : "Ao criar essa conta, esses membros farão parte do grupo.";
}

export function joiningTextWithNames(names: readonly string[]): string {
  return names.length === 1
    ? joiningText(names)
    : `Ao criar essa conta, ${namesInLine(names, names.length)} farão parte do grupo.`;
}
