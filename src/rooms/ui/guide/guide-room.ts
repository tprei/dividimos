import type { ItemIcon } from "@/expenses/domain/item-icons";
import { splitTicksEvenly } from "@/rooms/domain/claims";
import { TICKS_PER_UNIT } from "@/rooms/domain/claim-quantity";
import { applyItemEdits, itemShares } from "@/rooms/domain/item-edits";
import { pickLine, toggleLit, type PickTarget } from "@/rooms/domain/pick-line";
import type { RoomItem, RoomParticipant, RoomSnapshot, RoomView } from "@/rooms/domain/room";
import { lineItems, roomLines } from "@/rooms/domain/room-lines";
import { capacityTicks } from "@/rooms/domain/room-preview";
import { pairSplit } from "@/rooms/domain/split-parts";

export type GuideRole = RoomView["role"];
export type GuidePerson = "marina" | "caio" | "bia";
export type GuideItem = "burger" | "fries" | "juice";

export interface GuideRoom {
  view: RoomView;
  target: PickTarget;
  openGroupId: string | null;
}

export type GuideAction =
  | { kind: "pick"; itemId: GuideItem; people: readonly GuidePerson[] }
  | { kind: "light"; person: GuidePerson }
  | { kind: "arrive"; people: readonly GuidePerson[] }
  | { kind: "open"; itemId: GuideItem }
  | { kind: "share"; itemId: GuideItem; percent: number }
  | { kind: "done" };

const NAMES: Record<GuidePerson, string> = { marina: "Marina Prado", caio: "Caio Nunes", bia: "Bia Farias" };

const MENU: Record<GuideItem, { description: string; icon: ItemIcon; cents: number }> = {
  burger: { description: "Hambúrguer", icon: "burger", cents: 3_200 },
  fries: { description: "Batata frita", icon: "fries", cents: 2_400 },
  juice: { description: "Suco de laranja", icon: "juice", cents: 1_200 },
};

function participant(id: GuidePerson, ordinal: number): RoomParticipant {
  return {
    id,
    ordinal,
    displayName: NAMES[id],
    avatarUrl: null,
    isGuest: false,
    removed: false,
    erased: false,
    done: false,
  };
}

function roomItem(id: GuideItem, ordinal: number): RoomItem {
  const { description, icon, cents } = MENU[id];
  return {
    id,
    ordinal,
    revision: 1,
    description,
    icon,
    quantityMilliunits: 1_000,
    unitPriceCents: cents,
    totalPriceCents: cents,
    splitMode: "shared",
  };
}

export function guideRoom(
  role: GuideRole,
  people: readonly GuidePerson[],
  taken: Partial<Record<GuideItem, readonly GuidePerson[]>> = {},
): GuideRoom {
  const items = (["burger", "fries", "juice"] as const).map(roomItem);
  const room: RoomSnapshot = {
    id: "guide",
    revision: 1,
    status: "open",
    title: "Boteco da Esquina",
    occurredOn: "2026-01-16",
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    discountCents: 0,
    totalCents: items.reduce((sum, { totalPriceCents }) => sum + totalPriceCents, 0),
    selfParticipantId: "marina",
    items,
    participants: people.map(participant),
    claims: Object.entries(taken).flatMap(([itemId, holders]) =>
      splitTicksEvenly(TICKS_PER_UNIT, holders).map((share) => ({ itemId, ...share })),
    ),
    topic: null,
  };
  const view: RoomView =
    role === "host"
      ? { role, groupTarget: { kind: "new", name: room.title }, participantRefs: [], room }
      : { role, room };
  return { view, target: ["marina"], openGroupId: null };
}

function withRoom({ view, ...rest }: GuideRoom, change: Partial<RoomSnapshot>): GuideRoom {
  return { ...rest, view: { ...view, room: { ...view.room, ...change } } };
}

export function playGuideAction(current: GuideRoom, action: GuideAction): GuideRoom {
  const { view, target } = current;
  const { room } = view;
  switch (action.kind) {
    case "pick": {
      const line = roomLines(room.items).find((candidate) => lineItems(candidate)[0].id === action.itemId);
      const picked = line && pickLine(view, line, action.people);
      if (picked?.kind !== "change") return current;
      const edits = Object.fromEntries(picked.changes.map(({ itemId, edit }) => [itemId, edit]));
      return { ...current, view: applyItemEdits(view, edits) };
    }
    case "light":
      return { ...current, target: toggleLit(room, target, action.person) };
    case "arrive":
      return withRoom(current, {
        participants: [
          ...room.participants,
          ...action.people.map((id, index) => participant(id, room.participants.length + index)),
        ],
      });
    case "open":
      return { ...current, openGroupId: action.itemId };
    case "share": {
      const item = room.items.find(({ id }) => id === action.itemId);
      if (!item) return current;
      const shares = pairSplit(capacityTicks(item), itemShares(room, item.id), room.selfParticipantId, action.percent);
      return {
        ...current,
        view: applyItemEdits(view, { [item.id]: { kind: "split", shares, revision: item.revision } }),
      };
    }
    case "done":
      return withRoom(current, {
        participants: room.participants.map((person) =>
          person.id === room.selfParticipantId ? { ...person, done: true } : person,
        ),
      });
  }
}
