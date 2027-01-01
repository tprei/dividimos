import { buildAssignmentDivision, buildAssignmentExpense } from "@/rooms/domain/room-division";
import { newGuestNames } from "@/rooms/domain/room-guests";
import type { RoomBillIndex } from "./room";
import { allocateByWeights, allocateEvenly } from "@/shared/kernel/allocation";
import { computeServiceFeeCents } from "@/shared/kernel/service-fee";
import type {
  RoomFinalizationParticipant,
  AssignmentBillBreakdown,
  RoomParticipant,
  RoomView,
} from "@/rooms/domain/room";
import { buildFactPayloads, checkContentAgainstMoney } from "@/ledger/domain/build-facts";
import { discountCentsOf, type ExpenseContent, type MoneyV1, type ParticipantV1 } from "@/ledger/domain/facts";
import type { GroupGuest } from "@/ledger/domain/spending";
import { DELETED_TOMBSTONE_NAME } from "@/people/domain/display-name";
import { animalsInGroup, guestIdWithLook, guestLook } from "@/people/domain/guest-look";
import { RequestError } from "@/shared/kernel/request-error";
import type { ExpenseHeader, ExpensePayload, ExpensePayerPayload, ExpenseStatus } from "@/ledger/domain/expense-record";
import type { Person } from "@/people/domain/person";

export type HostRoomView = Extract<RoomView, { role: "host" }>;
type RoomBinding = { roomParticipantId: string; kind: "user" | "guest"; participantId: string };
type RoomBillProjection = { bill: AssignmentBillBreakdown; participantIndexes: RoomBillIndex[] };
type OriginalRoomBill = {
  money: MoneyV1;
  projection: RoomBillProjection;
  guestClaims: ReadonlyMap<string, string>;
};
export type RoomFinalizePlan = RoomBillProjection & {
  header: ExpenseHeader;
  payload: ExpensePayload;
  bindings: RoomBinding[];
  money: MoneyV1;
  content: ExpenseContent;
};

function participantKey(participant: ParticipantV1): string {
  return participant.kind === "user" ? `user:${participant.userId}` : `guest:${participant.guestId}`;
}

function projectedItems(content: ExpenseContent) {
  return content.items.map(({ icon, ...item }) => (icon === null ? item : { ...item, icon }));
}

function seatsOfReplacedGuests(money: MoneyV1, original: OriginalRoomBill): Map<string, string> {
  const onBill = new Set(money.participants.map(participantKey));
  const seats = new Map<string, string>();
  for (const { roomParticipantId, index } of original.projection.participantIndexes) {
    const participant = original.money.participants[index];
    if (participant.kind !== "guest" || onBill.has(participantKey(participant))) continue;
    const claimerId = original.guestClaims.get(participant.guestId);
    if (claimerId !== undefined && !seats.has(claimerId)) seats.set(claimerId, roomParticipantId);
  }
  return seats;
}

export function projectRoomBill(input: {
  money: MoneyV1;
  content: ExpenseContent;
  versionNo: number;
  lifecycle: ExpenseStatus;
  profiles: readonly Person[];
  original?: OriginalRoomBill;
}): RoomBillProjection {
  const { content, money, original } = input;
  const header = {
    status: input.lifecycle,
    versionNo: input.versionNo,
    title: content.title,
    occurredOn: content.occurredOn,
  };
  if (input.lifecycle === "deleted")
    return {
      bill: {
        ...header,
        items: [],
        itemAssignments: null,
        participants: [],
        shares: [],
        payers: [],
        totalCents: 0,
        serviceFeeBasisPoints: 0,
        fixedFeeCents: 0,
        discountCents: 0,
      },
      participantIndexes: [],
    };
  if (!checkContentAgainstMoney(content, money)) throw new RequestError("invalid_payload");
  const originalIndexes = new Map(
    original?.projection.participantIndexes.map(({ roomParticipantId, index }) => {
      const participant = original.money.participants[index];
      if (!participant) throw new RequestError("invalid_wire");
      return [
        participantKey(participant),
        { roomParticipantId, profile: original.projection.bill.participants[index] },
      ];
    }),
  );
  const claimerSeats = original ? seatsOfReplacedGuests(money, original) : new Map<string, string>();
  const profiles = new Map(input.profiles.map((user) => [user.id, user]));
  const participantIndexes: RoomBillIndex[] = [];
  const participants = money.participants.map((participant, participantIndex) => {
    const previous = originalIndexes.get(participantKey(participant));
    const roomParticipantId =
      previous?.roomParticipantId ?? (participant.kind === "user" ? claimerSeats.get(participant.userId) : undefined);
    if (roomParticipantId !== undefined) participantIndexes.push({ roomParticipantId, index: participantIndex });
    const profile = participant.kind === "user" ? profiles.get(participant.userId) : undefined;
    const displayName =
      participant.kind === "guest" ? participant.displayName : (previous?.profile.displayName ?? profile?.name);
    if (displayName === undefined) throw new RequestError("invalid_wire");
    return {
      participantIndex,
      displayName,
      avatarUrl: previous?.profile.avatarUrl ?? profile?.avatarUrl ?? null,
      isGuest: participant.kind === "guest",
      erased: false,
    };
  });
  return {
    bill: {
      ...header,
      items: projectedItems(content),
      itemAssignments: content.itemAssignments,
      participants,
      shares: money.shares,
      payers: money.payers,
      totalCents: money.totalCents,
      serviceFeeBasisPoints: content.serviceFeeBasisPoints,
      fixedFeeCents: content.fixedFeeCents,
      discountCents: discountCentsOf(content),
    },
    participantIndexes,
  };
}

export function withErasedParticipants(input: {
  bill: AssignmentBillBreakdown;
  participantIndexes: readonly RoomBillIndex[];
  roomParticipants: readonly RoomParticipant[];
}): AssignmentBillBreakdown {
  const { bill, participantIndexes, roomParticipants } = input;
  const erasedIds = new Set(roomParticipants.filter(({ erased }) => erased).map(({ id }) => id));
  const erasedIndexes = new Set(
    participantIndexes.filter(({ roomParticipantId }) => erasedIds.has(roomParticipantId)).map(({ index }) => index),
  );
  return {
    ...bill,
    participants: bill.participants.map((person, index) =>
      erasedIndexes.has(index)
        ? { ...person, displayName: DELETED_TOMBSTONE_NAME, avatarUrl: null, erased: true }
        : person,
    ),
  };
}

export function canonicalRoomPayload(payload: ExpensePayload, header: ExpenseHeader): ExpensePayload {
  const users: number[] = [];
  const guests: number[] = [];
  payload.participants.forEach(({ kind }, index) => (kind === "user" ? users : guests).push(index));
  const order = [...users, ...guests];
  if (order.every((index, position) => index === position)) return payload;
  const indexes = new Array<number>(order.length);
  order.forEach((index, position) => {
    indexes[index] = position;
  });
  const itemShares = order.map(() => 0);
  const itemAssignments =
    payload.itemAssignments?.map((row) => {
      const participantIndex = indexes[row.participantIndex];
      itemShares[participantIndex] += row.amountCents;
      return { ...row, participantIndex };
    }) ?? null;
  const service = computeServiceFeeCents(
    itemShares.reduce((sum, cents) => sum + cents, 0),
    header.serviceFeeBasisPoints,
  );
  const feeShares = service.ok ? allocateByWeights(service.value, itemShares) : service;
  const fixedShares = allocateEvenly(header.fixedFeeCents, order.length);
  const discountShares = allocateByWeights(header.discountCents, itemShares);
  if (!feeShares.ok || !fixedShares.ok || !discountShares.ok) throw new RequestError("invalid_payload");
  return {
    ...payload,
    itemAssignments,
    participants: order.map((index) => payload.participants[index]),
    payers: payload.payers.map((row) => ({ ...row, participantIndex: indexes[row.participantIndex] })),
    shares: itemShares.map(
      (cents, index) => cents + feeShares.value[index] + fixedShares.value[index] - discountShares.value[index],
    ),
  };
}

function roomHeader(room: HostRoomView["room"]): ExpenseHeader {
  const { title, occurredOn, totalCents, serviceFeeBasisPoints, fixedFeeCents, discountCents } = room;
  return {
    title,
    merchantName: null,
    occurredOn,
    expenseType: "itemized",
    totalCents,
    serviceFeeBasisPoints,
    fixedFeeCents,
    discountCents,
  };
}

type NamedGuest = Pick<GroupGuest, "id" | "displayName">;

export interface GroupGuestsOfRoom {
  /** People of the room the host tied to a guest of the group. Anybody else without an account is a new one. */
  known?: ReadonlyMap<string, NamedGuest>;
  /** Every guest the group has, so a new one gets an animal and a name of their own. */
  groupGuests?: readonly NamedGuest[];
}

/**
 * Whoever is already a guest of the group is recorded as that guest. The bill records each new one under an id of its
 * own, with the animal and the color they had in the room. Whoever has the animal of a guest already in the group gets
 * another one, so the group can still tell them apart.
 */
function guestIdsForBill(
  room: HostRoomView["room"],
  routes: readonly RoomFinalizationParticipant[],
  { known, groupGuests = [] }: GroupGuestsOfRoom,
): ReadonlyMap<string, string> {
  const animals = animalsInGroup(
    room.participants.map(({ id }) => id),
    groupGuests.map(({ id }) => id),
  );
  const newId = (id: string) => {
    const own = guestLook(id);
    return guestIdWithLook({ ...own, animal: animals.get(id) ?? own.animal }, () => crypto.randomUUID());
  };
  return new Map(
    routes.flatMap(({ roomParticipantId: id, userId }) =>
      userId === null ? [[id, known?.get(id)?.id ?? newId(id)]] : [],
    ),
  );
}

function routeRoomView(
  view: HostRoomView,
  routes: readonly RoomFinalizationParticipant[],
  guestIds?: ReadonlyMap<string, string>,
  { known = new Map(), groupGuests = [] }: GroupGuestsOfRoom = {},
) {
  const bindings = routes
    .map(({ roomParticipantId, userId }): RoomBinding => {
      if (userId !== null) return { roomParticipantId, kind: "user", participantId: userId };
      return { roomParticipantId, kind: "guest", participantId: guestIds?.get(roomParticipantId) ?? roomParticipantId };
    })
    .sort((a, b) => (a.roomParticipantId < b.roomParticipantId ? -1 : 1));
  const active = view.room.participants.filter(({ removed }) => !removed);
  const byRoomId = new Map(bindings.map((binding) => [binding.roomParticipantId, binding]));
  if (byRoomId.size !== routes.length || active.length !== routes.length) throw new RequestError("stale_version");
  const roomSlots = new Map(active.map((slot) => [slot.id, slot]));
  const newNames = newGuestNames(
    active.filter(({ id }) => byRoomId.get(id)?.kind === "guest" && !known.has(id)),
    groupGuests,
  );
  const participantRefs = active.map(({ id, displayName }) => {
    const binding = byRoomId.get(id);
    if (!binding) throw new RequestError("stale_version");
    return {
      participantId: id,
      ref:
        binding.kind === "user"
          ? { kind: "user" as const, userId: binding.participantId }
          : {
              kind: "guest" as const,
              guestId: binding.participantId,
              displayName: known.get(id)?.displayName ?? newNames.get(id) ?? displayName,
            },
    };
  });
  return { bindings, participantRefs, roomSlots };
}

function slotIdsByParticipant(bindings: readonly RoomBinding[]): Map<string, string> {
  return new Map(bindings.map((binding) => [`${binding.kind}:${binding.participantId}`, binding.roomParticipantId]));
}

export function planRoomFinalize(
  view: HostRoomView,
  routes: readonly RoomFinalizationParticipant[],
  payers: readonly ExpensePayerPayload[],
  groupGuests: GroupGuestsOfRoom = {},
): RoomFinalizePlan {
  const guestIds = guestIdsForBill(view.room, routes, groupGuests);
  const { bindings, participantRefs, roomSlots } = routeRoomView(view, routes, guestIds, groupGuests);
  const built = buildAssignmentExpense({ ...view, participantRefs }, payers);
  if (!built.ok) throw new RequestError("invalid_payload", { cause: built.issue });
  const header = roomHeader(view.room);
  const { serviceFeeBasisPoints, fixedFeeCents, discountCents } = header;
  const payload = canonicalRoomPayload(built.value, header);
  const facts = buildFactPayloads({
    header,
    payload,
    assignmentRoomId: view.room.id,
    mintGuestId: () => {
      throw new RequestError("invalid_payload");
    },
  });
  if (!facts.ok) throw new RequestError("invalid_payload", { cause: facts.issue });
  const { money, content } = facts.value;
  if (!checkContentAgainstMoney(content, money)) throw new RequestError("invalid_payload");
  const slotsByParticipant = slotIdsByParticipant(bindings);
  const participantIndexes: RoomBillIndex[] = [];
  const participants = money.participants.map((participant, participantIndex) => {
    const slot = roomSlots.get(slotsByParticipant.get(participantKey(participant)) ?? "");
    if (!slot) throw new RequestError("invalid_payload");
    participantIndexes.push({ roomParticipantId: slot.id, index: participantIndex });
    const recorded = payload.participants[participantIndex];
    return {
      participantIndex,
      displayName: recorded.kind === "guest" ? recorded.displayName : slot.displayName,
      avatarUrl: slot.avatarUrl,
      isGuest: participant.kind === "guest",
      erased: slot.erased,
    };
  });
  const bill: AssignmentBillBreakdown = {
    status: "active",
    versionNo: 1,
    title: content.title,
    occurredOn: content.occurredOn,
    participants,
    items: projectedItems(content),
    itemAssignments: content.itemAssignments,
    shares: money.shares,
    payers: money.payers,
    totalCents: money.totalCents,
    serviceFeeBasisPoints,
    fixedFeeCents,
    discountCents,
  };
  return { header, payload, bindings, money, content, bill, participantIndexes };
}

export function previewRoomDivision(
  view: HostRoomView,
  routes: readonly RoomFinalizationParticipant[],
): { payload: ExpensePayload; roomParticipantIds: string[] } {
  const { bindings, participantRefs } = routeRoomView(view, routes);
  const built = buildAssignmentDivision({ ...view, participantRefs });
  if (!built.ok) throw new RequestError("invalid_payload", { cause: built.issue });
  const payload = canonicalRoomPayload(built.value, roomHeader(view.room));
  const slotsByParticipant = slotIdsByParticipant(bindings);
  const roomParticipantIds = payload.participants.map((participant) => {
    const slot =
      participant.kind === "user"
        ? slotsByParticipant.get(`user:${participant.userId}`)
        : participant.guestId === null
          ? undefined
          : slotsByParticipant.get(`guest:${participant.guestId}`);
    if (slot === undefined) throw new RequestError("invalid_payload");
    return slot;
  });
  return { payload, roomParticipantIds };
}
