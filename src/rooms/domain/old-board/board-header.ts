import type { PickTarget } from "@/rooms/domain/old-board/pick-line";
import type { RoomView } from "@/rooms/domain/room";
import { isRoomHost } from "@/rooms/domain/room-policy";

export function boardSubtitle(
  view: RoomView,
  target: PickTarget,
  labels: ReadonlyMap<string, string>,
): string | undefined {
  const { participants, selfParticipantId, status } = view.room;
  const self = participants.find((person) => person.id === selfParticipantId && !person.removed);
  if (!self || status === "cancelled" || status === "finalized") return undefined;
  if (view.role === "participant" && (status === "closed" || self.done)) {
    const host = participants.find(isRoomHost);
    const name = (host && labels.get(host.id)) ?? "O anfitrião";
    return status === "closed" ? `${name} está fechando a conta` : `${name} fecha a conta quando todo mundo terminar`;
  }
  if (target.kind === "everyone") return "Toque no que foi de todos";
  if (target.participantId === selfParticipantId) return "Toque no que é seu";
  return `Toque no que é de ${labels.get(target.participantId) ?? "quem você escolheu"}`;
}
