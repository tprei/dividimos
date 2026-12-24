import { displayNames } from "@/people/domain/display-name";
import { claimQuantityLabel, formatRoomTicks, MULTI_UNIT_MILLIUNITS } from "@/rooms/domain/claim-quantity";
import { ROOM_TICKS_PER_MILLIUNIT } from "@/rooms/domain/claim-ticks";
import type { RecentRoomActivity, RoomItem, RoomParticipant } from "@/rooms/domain/room";

type ClaimsActivity = Extract<RecentRoomActivity, { kind: "claims" }>;

function joinedOrRemovedText(kind: "joined" | "removed", names: string[]): string {
  const people = names.length < 3 ? names.join(" e ") : `${names[0]}, ${names[1]} e mais ${names.length - 2}`;
  const one = names.length === 1;
  if (kind === "joined") return `${people} ${one ? "entrou" : "entraram"}`;
  return `${people} ${one ? "saiu" : "saíram"} da sala`;
}

function claimsText(activity: ClaimsActivity, items: RoomItem[], nameOf: (id: string) => string): string {
  const shared = new Set(items.filter((item) => item.splitMode === "shared").map((item) => item.id));
  const changes = activity.changes.filter(
    ({ itemId, beforeTicks, afterTicks }) => !shared.has(itemId) || (beforeTicks === 0) !== (afterTicks === 0),
  );
  if (changes.length === 0) return "Sala atualizada";
  const [change] = changes;
  if (changes.length !== 1) {
    const people = new Set(changes.map(({ participantId }) => participantId));
    if (people.size !== 1) return `${changes.length} escolhas mudaram`;
    return `${nameOf(change.participantId)} mudou ${new Set(changes.map(({ itemId }) => itemId)).size} itens`;
  }
  const item = items.find((candidate) => candidate.id === change.itemId);
  const verb = change.afterTicks === 0 ? "desfez" : change.afterTicks > change.beforeTicks ? "pegou" : "mudou";
  const text = `${nameOf(change.participantId)} ${verb} ${item?.description ?? "item"}`;
  if (!item || change.afterTicks === 0 || item.quantityMilliunits < MULTI_UNIT_MILLIUNITS) return text;
  const total = formatRoomTicks(item.quantityMilliunits * ROOM_TICKS_PER_MILLIUNIT);
  return `${text}, ${claimQuantityLabel(item.quantityMilliunits, change.afterTicks)} de ${total}`;
}

export function roomActivityText(
  activity: RecentRoomActivity,
  participants: RoomParticipant[],
  items: RoomItem[],
  selfParticipantId: string,
): string {
  const labels = displayNames(
    participants.map((person) => ({ ...person, name: person.displayName })),
    { style: "short", viewerId: selfParticipantId },
  );
  const nameOf = (id: string) => labels.get(id) ?? "Alguém";
  switch (activity.kind) {
    case "joined":
    case "removed":
      return joinedOrRemovedText(activity.kind, activity.participantIds.map(nameOf));
    case "claims":
      return claimsText(activity, items, nameOf);
    case "status":
      if (activity.status === "cancelled") return "Sala cancelada";
      return activity.status === "open" ? "Sala aberta" : "Sala encerrada";
    case "updated":
      return "Sala atualizada";
  }
}
