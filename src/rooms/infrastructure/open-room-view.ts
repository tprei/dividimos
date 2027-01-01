import { CryptoError } from "@/shared/kernel/crypto-error";
import {
  openRoomHeader,
  openRoomItem,
  openRoomPerson,
  openRoomSummary,
  summaryTotal,
  roomHeaderDiscount,
  type RoomHeader,
} from "@/rooms/infrastructure/room-draft-format";
import { parseExpenseCents, type ExpenseCents } from "@/shared/kernel/cents";
import type {
  SealedGroupTarget,
  SealedParticipantRef,
  SealedRoomItem,
  SealedRoomParticipant,
  SealedRoomSnapshot,
  SealedRoomView,
} from "@/rooms/infrastructure/sealed-room-wire";
import type {
  SealedRoomSummary,
  AssignmentGroupTarget,
  RoomItem,
  RoomParticipant,
  RoomSnapshot,
  RoomView,
  OpenedRoomSummary,
} from "@/rooms/domain/room";
import { DELETED_TOMBSTONE_NAME, UNREADABLE_PERSON_NAME } from "@/people/domain/display-name";
import type { ParticipantRef } from "@/ledger/domain/expense-record";
import { RequestError } from "@/shared/kernel/request-error";

type OpenedPerson = { displayName: string; avatarUrl: string | null };

type OpenedSnapshot = {
  snapshot: RoomSnapshot;
  header: RoomHeader;
  people: ReadonlyMap<string, OpenedPerson>;
};

function invalidWire(): RequestError {
  return new RequestError("invalid_wire");
}

async function mapCodecErrors<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof CryptoError) throw new RequestError("invalid_wire", { cause: error });
    throw error;
  }
}

function expenseCents(value: number): ExpenseCents {
  const parsed = parseExpenseCents(value, "allow");
  if (!parsed.ok) throw invalidWire();
  return parsed.value;
}

async function openPerson(
  roomId: string,
  slotId: string,
  key: CryptoKey,
  ct: Uint8Array | null,
): Promise<OpenedPerson> {
  if (ct === null) return { displayName: DELETED_TOMBSTONE_NAME, avatarUrl: null };
  try {
    const person = await openRoomPerson({ roomId, slotId, key, ct });
    return { displayName: person.displayName, avatarUrl: person.avatarUrl };
  } catch (error) {
    if (error instanceof CryptoError) return { displayName: UNREADABLE_PERSON_NAME, avatarUrl: null };
    throw error;
  }
}

async function openItem(
  roomId: string,
  key: CryptoKey,
  row: SealedRoomItem,
): Promise<{ item: RoomItem; cents: ExpenseCents }> {
  const opened = await openRoomItem({
    roomId,
    itemId: row.id,
    ordinal: row.ordinal,
    quantityMilliunits: row.quantityMilliunits,
    key,
    ct: row.ct,
  });
  const cents = expenseCents(opened.totalPriceCents);
  return {
    item: {
      id: row.id,
      ordinal: row.ordinal,
      revision: row.revision,
      splitMode: row.splitMode,
      description: opened.description,
      quantityMilliunits: opened.quantityMilliunits,
      unitPriceCents: opened.unitPriceCents,
      totalPriceCents: cents,
      ...(opened.icon === null ? {} : { icon: opened.icon }),
    },
    cents,
  };
}

async function openParticipant(
  roomId: string,
  key: CryptoKey,
  row: SealedRoomParticipant,
): Promise<{ participant: RoomParticipant; person: OpenedPerson }> {
  const person = await openPerson(roomId, row.id, key, row.personCt);
  return {
    participant: {
      id: row.id,
      ordinal: row.ordinal,
      displayName: person.displayName,
      avatarUrl: person.avatarUrl,
      isGuest: row.isGuest,
      removed: row.removed,
      erased: row.erased,
      done: row.done,
    },
    person,
  };
}

async function openSnapshot(wire: SealedRoomSnapshot, key: CryptoKey): Promise<OpenedSnapshot> {
  const roomId = wire.id;
  const header = await openRoomHeader({ roomId, key, ct: wire.headerCt });
  const summary = await openRoomSummary({ roomId, key, ct: wire.summaryCt });
  const items = await Promise.all(wire.items.map((row) => openItem(roomId, key, row)));
  if (
    summaryTotal(
      items.map((entry) => entry.cents),
      header,
    ) !== summary.totalCents
  )
    throw invalidWire();
  const participants = await Promise.all(wire.participants.map((row) => openParticipant(roomId, key, row)));
  return {
    header,
    people: new Map<string, OpenedPerson>(
      participants.map((entry): [string, OpenedPerson] => [entry.participant.id, entry.person]),
    ),
    snapshot: {
      id: wire.id,
      revision: wire.revision,
      status: wire.status,
      title: header.title,
      occurredOn: header.occurredOn,
      serviceFeeBasisPoints: header.serviceFeeBasisPoints,
      fixedFeeCents: header.fixedFeeCents,
      discountCents: roomHeaderDiscount(header),
      totalCents: summary.totalCents,
      selfParticipantId: wire.selfParticipantId,
      items: items.map((entry) => entry.item),
      participants: participants.map((entry) => entry.participant),
      claims: wire.claims,
      topic: wire.topic,
    },
  };
}

function openGroupTarget(target: SealedGroupTarget, header: RoomHeader): AssignmentGroupTarget {
  if (target.kind === "existing") {
    if (header.newGroupName !== null) throw invalidWire();
    return { kind: "existing", groupId: target.groupId };
  }
  if (header.newGroupName === null) throw invalidWire();
  return { kind: "new", name: header.newGroupName };
}

function openParticipantRef(
  ref: SealedParticipantRef,
  people: ReadonlyMap<string, OpenedPerson>,
): { participantId: string; ref: ParticipantRef } {
  if (ref.kind === "user") return { participantId: ref.participantId, ref: { kind: "user", userId: ref.id } };
  const person = people.get(ref.participantId);
  if (person === undefined) throw invalidWire();
  return {
    participantId: ref.participantId,
    ref: { kind: "guest", guestId: ref.id, displayName: person.displayName },
  };
}

export async function openSealedRoomView(wire: SealedRoomView, key: CryptoKey): Promise<RoomView> {
  return mapCodecErrors<RoomView>(async () => {
    const opened = await openSnapshot(wire.room, key);
    if (wire.role === "participant") return { role: "participant", room: opened.snapshot };
    return {
      role: "host",
      room: opened.snapshot,
      groupTarget: openGroupTarget(wire.groupTarget, opened.header),
      participantRefs: wire.participantRefs.map((ref) => openParticipantRef(ref, opened.people)),
    };
  });
}

export async function openSealedRoomSummary(wire: SealedRoomSummary, key: CryptoKey): Promise<OpenedRoomSummary> {
  return mapCodecErrors<OpenedRoomSummary>(async () => {
    const summary = await openRoomSummary({ roomId: wire.id, key, ct: wire.summaryCt });
    const claimers = await Promise.all(
      wire.claimers.map(async (claimer) => {
        const person = await openPerson(wire.id, claimer.participantId, key, claimer.personCt);
        return {
          participantId: claimer.participantId,
          userId: claimer.userId,
          name: person.displayName,
          avatarUrl: person.avatarUrl,
        };
      }),
    );
    return {
      id: wire.id,
      locked: false,
      groupId: wire.groupId,
      status: wire.status,
      revision: wire.revision,
      title: summary.title,
      occurredOn: summary.occurredOn,
      totalCents: summary.totalCents,
      host: wire.host,
      createdAt: wire.createdAt,
      itemCount: wire.itemCount,
      ownedItemCount: wire.ownedItemCount,
      claimers,
      expenseId: wire.expenseId,
    };
  });
}
