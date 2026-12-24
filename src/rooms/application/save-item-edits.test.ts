import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoomClaim, RoomItem, RoomView } from "@/rooms/domain/room";
import type * as SealedRoomViewModule from "@/rooms/infrastructure/open-room-view";
import { startNewSession } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock("@/shared/backend/rpc", () => ({ getSupabase: vi.fn(), rpc: mocks.rpc }));
vi.mock("@/rooms/infrastructure/room-credentials", () => ({
  getRoomKeyBytes: () => new Uint8Array(32),
  readCredentials: () => ({}),
  writeCredentials: vi.fn(),
}));
vi.mock("@/keys/infrastructure/encryption", () => ({ importAeadKey: async () => null }));
vi.mock("@/rooms/infrastructure/open-room-view", async (importOriginal) => ({
  ...(await importOriginal<typeof SealedRoomViewModule>()),
  openSealedRoomView: async (wire: RoomView) => wire,
}));

import { useRoomStore } from "@/rooms/application/room-store";
import { resetRoomRuntime } from "@/rooms/application/reset-rooms";
import {
  editRoomItem,
  onRoomEditFailure,
  readShownRoom,
  resumeRoomEdits,
  type RoomEditFailure,
  settleRoomEdits,
} from "./save-item-edits";

const ROOM_ID = "00000000-0000-4000-8000-000000000001";
const ANA = "ana";
const BIA = "bia";

function item(id: string, patch: Partial<RoomItem> = {}): RoomItem {
  return {
    id,
    ordinal: 0,
    revision: 1,
    description: id,
    quantityMilliunits: 1_000,
    unitPriceCents: 100,
    totalPriceCents: 100,
    splitMode: "shared",
    ...patch,
  };
}

function participant(id: string, ordinal: number) {
  return { id, ordinal, displayName: id, avatarUrl: null, isGuest: false, removed: false, erased: false, done: false };
}

let server: RoomView;
let failures: RoomEditFailure[];
let unsubscribe: () => void;

function seed(items: RoomItem[], claims: RoomClaim[] = [], role: "host" | "participant" = "host"): void {
  const room = {
    id: ROOM_ID,
    revision: 1,
    status: "open" as const,
    title: "Bar",
    occurredOn: "2026-09-19",
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    totalCents: 100,
    selfParticipantId: ANA,
    items,
    participants: [participant(ANA, 0), participant(BIA, 1)],
    claims,
    topic: null,
  };
  server = role === "host"
    ? { role, room, groupTarget: { kind: "new", name: "Bar" }, participantRefs: [] }
    : { role, room };
  useRoomStore.getState().install(structuredClone(server));
}

function setClaim(itemId: string, participantId: string, ticks: number): void {
  const others = server.room.claims.filter(
    (claim) => claim.itemId !== itemId || claim.participantId !== participantId,
  );
  server.room.claims = ticks > 0 ? [...others, { itemId, participantId, ticks }] : others;
}

function bump(itemId: string): void {
  server.room.revision += 1;
  const changed = server.room.items.find((candidate) => candidate.id === itemId);
  if (changed) changed.revision += 1;
}

function setMember(itemId: string, participantId: string, member: boolean): void {
  const held = new Set(server.room.claims.filter((claim) => claim.itemId === itemId).map((claim) => claim.participantId));
  if (member) held.add(participantId);
  else held.delete(participantId);
  server.room.claims = server.room.claims.filter((claim) => claim.itemId !== itemId);
  const members = [ANA, BIA].filter((id) => held.has(id));
  for (const id of members) setClaim(itemId, id, members.length === 2 ? 60_000 : 120_000);
  bump(itemId);
}

interface WriteArgs {
  p_item_id: string;
  p_participant_id: string;
  p_member: boolean;
  p_ticks: number;
  p_split_mode: "shared" | "per_unit";
  p_expected_item_revision: number;
  p_claims: Array<{ participantId: string; ticks: number }>;
}

async function serve(name: string, args: WriteArgs): Promise<RoomView> {
  if (name === "set_assignment_room_share_member") {
    setMember(args.p_item_id, args.p_participant_id, args.p_member);
  } else if (name !== "get_assignment_room") {
    const target = server.room.items.find((candidate) => candidate.id === args.p_item_id);
    if (!target) throw new RequestError("item_unavailable");
    if (target.revision !== args.p_expected_item_revision) throw new RequestError("stale_version");
    if (name === "set_assignment_room_claim") setClaim(target.id, args.p_participant_id, args.p_ticks);
    if (name === "set_assignment_room_item_split_mode") target.splitMode = args.p_split_mode;
    if (name === "set_assignment_room_item_claims") {
      for (const share of args.p_claims) setClaim(target.id, share.participantId, share.ticks);
    }
    bump(target.id);
  }
  return structuredClone(server);
}

function holdNextWrite() {
  const gate = Promise.withResolvers<void>();
  mocks.rpc.mockImplementationOnce(async (name: string, args: WriteArgs) => {
    await gate.promise;
    return serve(name, args);
  });
  return gate;
}

function writeNames(): string[] {
  return mocks.rpc.mock.calls.map(([name]) => name as string);
}

function shownClaims() {
  return readShownRoom(ROOM_ID)?.room.claims.map(({ participantId, ticks }) => [participantId, ticks]);
}

function pendingEdits(): string[] {
  return Object.keys(useRoomStore.getState().rooms[ROOM_ID].edits);
}

async function flush(milliseconds = 0): Promise<void> {
  await vi.advanceTimersByTimeAsync(milliseconds);
}

function join(itemId: string, participantId: string, member = true): void {
  editRoomItem({ roomId: ROOM_ID, itemId, edit: { kind: "members", changes: { [participantId]: member } } });
}

function adjust(anaTicks: number, revision: number): void {
  editRoomItem({
    roomId: ROOM_ID,
    itemId: "pizza",
    edit: {
      kind: "split",
      revision,
      shares: [{ participantId: ANA, ticks: anaTicks }, { participantId: BIA, ticks: 120_000 - anaTicks }],
    },
  });
}

const HALVES: RoomClaim[] = [
  { itemId: "pizza", participantId: ANA, ticks: 60_000 },
  { itemId: "pizza", participantId: BIA, ticks: 60_000 },
];

describe("saving room choices", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetRoomRuntime();
    mocks.rpc.mockReset().mockImplementation(serve);
    failures = [];
    unsubscribe = onRoomEditFailure(ROOM_ID, (failure) => failures.push(failure));
  });

  afterEach(() => {
    unsubscribe();
    resetRoomRuntime();
    vi.useRealTimers();
  });

  it("shows the tap before the server answers", async () => {
    seed([item("pizza")]);
    const gate = holdNextWrite();

    join("pizza", ANA);

    expect(shownClaims()).toEqual([[ANA, 120_000]]);
    expect(useRoomStore.getState().rooms[ROOM_ID].view?.room.claims).toEqual([]);
    gate.resolve();
    await flush();
    expect(pendingEdits()).toEqual([]);
    expect(shownClaims()).toEqual([[ANA, 120_000]]);
  });

  it("sends one more write for taps made during the first", async () => {
    seed([item("pizza")]);
    const gate = holdNextWrite();

    join("pizza", ANA);
    join("pizza", BIA);
    join("pizza", BIA, false);
    join("pizza", BIA);
    await flush();
    expect(mocks.rpc).toHaveBeenCalledTimes(1);

    gate.resolve();
    await flush();

    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.rpc.mock.calls[1][1]).toMatchObject({ p_participant_id: BIA, p_member: true });
    expect(shownClaims()).toEqual([[ANA, 60_000], [BIA, 60_000]]);
    expect(pendingEdits()).toEqual([]);
  });

  it("undoes a tap taken back before the first write lands", async () => {
    seed([item("pizza")]);
    const gate = holdNextWrite();

    join("pizza", ANA);
    join("pizza", ANA, false);
    expect(shownClaims()).toEqual([]);
    gate.resolve();
    await flush();

    expect(mocks.rpc.mock.calls.map(([, args]) => (args as WriteArgs).p_member)).toEqual([true, false]);
    expect(shownClaims()).toEqual([]);
    expect(pendingEdits()).toEqual([]);
  });

  it("keeps two phones on one shared item", async () => {
    seed([item("pizza")]);
    setMember("pizza", BIA, true);

    join("pizza", ANA);
    await flush();

    expect(shownClaims()).toEqual([[ANA, 60_000], [BIA, 60_000]]);
    expect(failures).toEqual([]);
  });

  it("rolls back and reports a unit someone else took", async () => {
    seed([item("chopp", { splitMode: "per_unit", quantityMilliunits: 8_000 })], [], "participant");
    mocks.rpc.mockImplementation(async (name: string, args: WriteArgs) => {
      if (name !== "set_assignment_room_claim") return serve(name, args);
      setClaim("chopp", BIA, 960_000);
      bump("chopp");
      throw new RequestError("item_unavailable");
    });

    editRoomItem({ roomId: ROOM_ID, itemId: "chopp", edit: { kind: "units", ticks: { [ANA]: 120_000 } } });
    await flush();

    expect(failures).toMatchObject([{ itemId: "chopp", reason: "taken", error: { code: "item_unavailable" } }]);
    expect(shownClaims()).toEqual([[BIA, 960_000]]);
    expect(pendingEdits()).toEqual([]);
  });

  it("reports the last unit someone else took when the server only says the item moved", async () => {
    seed([item("chopp", { splitMode: "per_unit", quantityMilliunits: 8_000 })], [], "participant");
    mocks.rpc.mockImplementation(async (name: string, args: WriteArgs) => {
      if (name !== "set_assignment_room_claim") return serve(name, args);
      setClaim("chopp", BIA, 960_000);
      bump("chopp");
      throw new RequestError("stale_version");
    });

    editRoomItem({ roomId: ROOM_ID, itemId: "chopp", edit: { kind: "units", ticks: { [ANA]: 120_000 } } });
    await flush();

    expect(failures).toMatchObject([{ itemId: "chopp", reason: "taken", error: { code: "item_unavailable" } }]);
    expect(shownClaims()).toEqual([[BIA, 960_000]]);
    expect(pendingEdits()).toEqual([]);
  });

  it("waits for the drag to rest before saving a split", async () => {
    seed([item("pizza", { splitMode: "per_unit" })], HALVES);

    adjust(72_000, 1);
    await flush(300);
    adjust(84_000, 1);
    await flush(399);
    expect(mocks.rpc).not.toHaveBeenCalled();
    await flush(1);

    expect(writeNames()).toEqual(["set_assignment_room_item_claims"]);
    expect(shownClaims()).toEqual([[ANA, 84_000], [BIA, 36_000]]);
  });

  it("drops an adjusted split when the item moved", async () => {
    seed([item("pizza", { splitMode: "per_unit" })], HALVES);
    adjust(84_000, 1);
    bump("pizza");

    await flush(400);

    expect(failures).toMatchObject([{ itemId: "pizza", reason: "split_changed" }]);
    expect(shownClaims()).toEqual([[ANA, 60_000], [BIA, 60_000]]);
    expect(pendingEdits()).toEqual([]);
  });

  it("drops a split that no longer matches the revision on screen", async () => {
    seed([item("pizza", { splitMode: "per_unit", revision: 3 })], HALVES);

    adjust(84_000, 2);
    await flush(400);

    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(failures).toMatchObject([{ reason: "split_changed" }]);
  });

  it("moves its own split revision between the two writes", async () => {
    seed([item("pizza")], HALVES);

    adjust(84_000, 1);
    await flush(400);

    expect(writeNames()).toEqual(["set_assignment_room_item_split_mode", "set_assignment_room_item_claims"]);
    expect(mocks.rpc.mock.calls[1][1]).toMatchObject({ p_expected_item_revision: 2 });
    expect(shownClaims()).toEqual([[ANA, 84_000], [BIA, 36_000]]);
    expect(failures).toEqual([]);
  });

  it("keeps edits while offline and sends them on resume", async () => {
    seed([item("pizza")]);
    mocks.rpc.mockRejectedValueOnce(new RequestError("network"));

    join("pizza", ANA);
    await flush();
    expect(useRoomStore.getState().rooms[ROOM_ID].saveStalled).toBe(true);
    expect(shownClaims()).toEqual([[ANA, 120_000]]);

    resumeRoomEdits(ROOM_ID);
    await flush();

    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(useRoomStore.getState().rooms[ROOM_ID].saveStalled).toBe(false);
    expect(pendingEdits()).toEqual([]);
    expect(failures).toEqual([]);
  });

  it("retries by itself with a growing wait", async () => {
    seed([item("pizza")]);
    mocks.rpc
      .mockRejectedValueOnce(new RequestError("network"))
      .mockRejectedValueOnce(new RequestError("network"));

    join("pizza", ANA);
    await flush(1_000);
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    await flush(1_999);
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    await flush(1);

    expect(mocks.rpc).toHaveBeenCalledTimes(3);
    expect(pendingEdits()).toEqual([]);
  });

  it("gives up after three conflicts in a row", async () => {
    seed([item("chopp", { splitMode: "per_unit", quantityMilliunits: 8_000 })]);
    mocks.rpc.mockImplementation(async (name: string, args: WriteArgs) => {
      if (name === "set_assignment_room_claim") throw new RequestError("stale_version");
      return serve(name, args);
    });

    editRoomItem({ roomId: ROOM_ID, itemId: "chopp", edit: { kind: "units", ticks: { [ANA]: 120_000 } } });
    await flush();

    expect(writeNames().filter((name) => name === "set_assignment_room_claim")).toHaveLength(4);
    expect(failures).toMatchObject([{ reason: "rejected", error: { code: "stale_version" } }]);
    expect(pendingEdits()).toEqual([]);
  });

  it("reloads and reports any other rejection", async () => {
    seed([item("pizza")]);
    mocks.rpc.mockRejectedValueOnce(new RequestError("room_closed"));

    join("pizza", ANA);
    await flush();

    expect(writeNames()).toEqual(["set_assignment_room_share_member", "get_assignment_room"]);
    expect(failures).toMatchObject([{ reason: "rejected", error: { code: "room_closed" } }]);
    expect(shownClaims()).toEqual([]);
  });

  it("clears the room of someone the host removed", async () => {
    seed([item("pizza")], [], "participant");
    mocks.rpc.mockRejectedValue(new RequestError("invalid_token"));

    join("pizza", ANA);
    await flush();

    expect(useRoomStore.getState().rooms[ROOM_ID]).toBeUndefined();
  });

  it("finishes saving after the room screen is left", async () => {
    seed([item("pizza")]);
    const gate = holdNextWrite();
    join("pizza", ANA);
    join("pizza", BIA);

    useRoomStore.getState().invalidate(ROOM_ID);
    gate.resolve();
    await flush();

    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(useRoomStore.getState().rooms[ROOM_ID].view?.room.claims).toHaveLength(2);
    expect(pendingEdits()).toEqual([]);
  });

  it("never has more than four writes on the way", async () => {
    const ids = ["a", "b", "c", "d", "e", "f"];
    seed(ids.map((id, ordinal) => item(id, { ordinal })));
    const gates = ids.map(() => holdNextWrite());

    for (const id of ids) join(id, ANA);
    await flush();
    expect(mocks.rpc).toHaveBeenCalledTimes(4);

    gates[0].resolve();
    await flush();
    expect(mocks.rpc).toHaveBeenCalledTimes(5);

    for (const gate of gates) gate.resolve();
    await flush();
    expect(mocks.rpc).toHaveBeenCalledTimes(6);
    expect(pendingEdits()).toEqual([]);
  });

  it("stops when the session changes", async () => {
    seed([item("pizza")]);
    const gate = holdNextWrite();
    join("pizza", ANA);
    join("pizza", BIA);

    startNewSession();
    gate.resolve();
    await flush(10_000);

    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(failures).toEqual([]);
  });

  it("settles true once every edit is on the server", async () => {
    seed([item("pizza")]);
    const gate = holdNextWrite();
    join("pizza", ANA);
    const settled = vi.fn();
    void settleRoomEdits(ROOM_ID).then(settled);
    await flush();
    expect(settled).not.toHaveBeenCalled();

    gate.resolve();
    await flush();

    expect(settled).toHaveBeenCalledWith(true);
  });

  it("settles false while the network is down", async () => {
    seed([item("pizza")]);
    mocks.rpc.mockRejectedValue(new RequestError("network"));
    join("pizza", ANA);

    const waiting = settleRoomEdits(ROOM_ID);
    await flush();

    await expect(waiting).resolves.toBe(false);
    await expect(settleRoomEdits(ROOM_ID)).resolves.toBe(false);
  });
});
