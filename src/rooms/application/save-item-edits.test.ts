import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pickLine, repeatOnLine } from "@/rooms/domain/pick-line";
import type { RoomClaim, RoomItem, RoomView } from "@/rooms/domain/room";
import { roomLines } from "@/rooms/domain/room-lines";
import type * as SealedRoomViewModule from "@/rooms/infrastructure/open-room-view";
import { startNewSession } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock("@/shared/backend/rpc", () => ({
  getSupabase: () => ({
    auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }) },
  }),
  rpc: mocks.rpc,
}));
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

import { attachAuthListener } from "@/account/application/sign-in-listener";
import { useRoomStore } from "@/rooms/application/room-store";
import { resetRoomRuntime } from "@/rooms/application/reset-rooms";
import {
  editRoomItem,
  onRoomEditFailure,
  onRoomPickMoved,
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
    discountCents: 0,
    totalCents: 100,
    selfParticipantId: ANA,
    items,
    participants: [participant(ANA, 0), participant(BIA, 1)],
    claims,
    topic: null,
  };
  server =
    role === "host" ? { role, room, groupTarget: { kind: "new", name: "Bar" }, participantRefs: [] } : { role, room };
  useRoomStore.getState().install(structuredClone(server));
}

function setClaim(itemId: string, participantId: string, ticks: number): void {
  const others = server.room.claims.filter((claim) => claim.itemId !== itemId || claim.participantId !== participantId);
  server.room.claims = ticks > 0 ? [...others, { itemId, participantId, ticks }] : others;
}

function bump(itemId: string): void {
  server.room.revision += 1;
  const changed = server.room.items.find((candidate) => candidate.id === itemId);
  if (changed) changed.revision += 1;
}

function setMember(itemId: string, participantId: string, member: boolean): void {
  const held = new Set(
    server.room.claims.filter((claim) => claim.itemId === itemId).map((claim) => claim.participantId),
  );
  if (held.has(participantId) === member) return;
  if (member) held.add(participantId);
  else held.delete(participantId);
  server.room.claims = server.room.claims.filter((claim) => claim.itemId !== itemId);
  const members = server.room.participants.map(({ id }) => id).filter((id) => held.has(id));
  for (const id of members) setClaim(itemId, id, 120_000 / members.length);
  bump(itemId);
}

interface LeftoverArgs {
  p_items: Array<{ itemId: string; expectedItemRevision: number }>;
  p_participant_ids: string[];
}

interface WriteArgs {
  p_item_id: string;
  p_from_item_id: string;
  p_to_item_id: string;
  p_participant_id: string;
  p_member: boolean;
  p_ticks: number;
  p_split_mode: "shared" | "per_unit";
  p_expected_item_revision: number;
  p_claims: Array<{ participantId: string; ticks: number }>;
}

function isOn(itemId: string, participantId: string): boolean {
  return server.room.claims.some((claim) => claim.itemId === itemId && claim.participantId === participantId);
}

function moveMember({ p_from_item_id: from, p_to_item_id: to, p_participant_id: id }: WriteArgs): void {
  if (!isOn(from, id)) {
    if (isOn(to, id)) return;
    throw new RequestError("stale_version");
  }
  if (!isOn(to, id) && server.room.claims.some((claim) => claim.itemId === to))
    throw new RequestError("item_unavailable");
  setMember(from, id, false);
  setMember(to, id, true);
}

async function serve(name: string, args: WriteArgs): Promise<RoomView> {
  if (name === "set_assignment_room_share_member") {
    setMember(args.p_item_id, args.p_participant_id, args.p_member);
  } else if (name === "move_assignment_room_share_member") {
    moveMember(args);
  } else if (name !== "get_assignment_room") {
    const target = server.room.items.find((candidate) => candidate.id === args.p_item_id);
    if (!target) throw new RequestError("item_unavailable");
    if (name === "set_assignment_room_claim") {
      const claims = server.room.claims.filter((claim) => claim.itemId === target.id);
      const own = claims.find((claim) => claim.participantId === args.p_participant_id)?.ticks ?? 0;
      if (own === args.p_ticks) return structuredClone(server);
    }
    if (name === "set_assignment_room_item_split_mode" && target.splitMode === args.p_split_mode) {
      return structuredClone(server);
    }
    if (target.revision !== args.p_expected_item_revision) throw new RequestError("stale_version");
    if (name === "set_assignment_room_claim") {
      const others = server.room.claims.filter(
        (claim) => claim.itemId === target.id && claim.participantId !== args.p_participant_id,
      );
      const taken = others.reduce((sum, claim) => sum + claim.ticks, 0);
      if (taken + args.p_ticks > target.quantityMilliunits * 120) throw new RequestError("item_unavailable");
      setClaim(target.id, args.p_participant_id, args.p_ticks);
    }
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
      shares: [
        { participantId: ANA, ticks: anaTicks },
        { participantId: BIA, ticks: 120_000 - anaTicks },
      ],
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
    expect(shownClaims()).toEqual([
      [ANA, 60_000],
      [BIA, 60_000],
    ]);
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

    expect(shownClaims()).toEqual([
      [ANA, 60_000],
      [BIA, 60_000],
    ]);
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

    editRoomItem({ roomId: ROOM_ID, itemId: "chopp", edit: { kind: "units", steps: { [ANA]: 120_000 } } });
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

    editRoomItem({ roomId: ROOM_ID, itemId: "chopp", edit: { kind: "units", steps: { [ANA]: 120_000 } } });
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
    expect(shownClaims()).toEqual([
      [ANA, 84_000],
      [BIA, 36_000],
    ]);
  });

  it("saves a split on time when the phone's clock is set back during the drag's rest", async () => {
    seed([item("pizza", { splitMode: "per_unit" })], HALVES);

    adjust(84_000, 1);
    await flush(100);
    vi.setSystemTime(Date.now() - 3_600_000);
    await flush(300);

    expect(writeNames()).toEqual(["set_assignment_room_item_claims"]);
    expect(pendingEdits()).toEqual([]);
  });

  it("drops an adjusted split when the item moved", async () => {
    seed([item("pizza", { splitMode: "per_unit" })], HALVES);
    adjust(84_000, 1);
    bump("pizza");

    await flush(400);

    expect(failures).toMatchObject([{ itemId: "pizza", reason: "split_changed" }]);
    expect(shownClaims()).toEqual([
      [ANA, 60_000],
      [BIA, 60_000],
    ]);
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
    expect(shownClaims()).toEqual([
      [ANA, 84_000],
      [BIA, 36_000],
    ]);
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
    mocks.rpc.mockRejectedValueOnce(new RequestError("network")).mockRejectedValueOnce(new RequestError("network"));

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

    editRoomItem({ roomId: ROOM_ID, itemId: "chopp", edit: { kind: "units", steps: { [ANA]: 120_000 } } });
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

  it("stops when the account signs out or changes", async () => {
    seed([item("pizza")]);
    const gate = holdNextWrite();
    join("pizza", ANA);
    join("pizza", BIA);

    startNewSession();
    resetRoomRuntime();
    gate.resolve();
    await flush(10_000);

    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(failures).toEqual([]);
  });

  it("settles saved once every edit is on the server", async () => {
    seed([item("pizza")]);
    const gate = holdNextWrite();
    join("pizza", ANA);
    const settled = vi.fn();
    void settleRoomEdits(ROOM_ID).then(settled);
    await flush();
    expect(settled).not.toHaveBeenCalled();

    gate.resolve();
    await flush();

    expect(settled).toHaveBeenCalledWith("saved");
  });

  it("settles offline while the network is down", async () => {
    seed([item("pizza")]);
    mocks.rpc.mockRejectedValue(new RequestError("network"));
    join("pizza", ANA);

    const waiting = settleRoomEdits(ROOM_ID);
    await flush();

    await expect(waiting).resolves.toBe("offline");
    await expect(settleRoomEdits(ROOM_ID)).resolves.toBe("offline");
  });

  it("settles refused when an edit is dropped while settling", async () => {
    seed([item("pizza", { splitMode: "per_unit" })], HALVES);
    adjust(84_000, 1);
    const waiting = settleRoomEdits(ROOM_ID);
    bump("pizza");

    await flush(400);

    await expect(waiting).resolves.toBe("refused");
    await expect(settleRoomEdits(ROOM_ID)).resolves.toBe("saved");
  });

  it("keeps saving after the room screen lets go of the sign-in listener", async () => {
    seed([item("pizza", { splitMode: "per_unit" }), item("agua", { ordinal: 1 })], HALVES);
    const leave = attachAuthListener(
      () => undefined,
      () => undefined,
    );
    adjust(84_000, 1);
    const gate = holdNextWrite();
    join("agua", ANA);

    leave();
    gate.resolve();
    await flush(600);

    expect(server.room.claims).toEqual([
      { itemId: "agua", participantId: ANA, ticks: 120_000 },
      { itemId: "pizza", participantId: ANA, ticks: 84_000 },
      { itemId: "pizza", participantId: BIA, ticks: 36_000 },
    ]);
    expect(pendingEdits()).toEqual([]);
  });

  const beers = () => item("chopp", { splitMode: "per_unit", quantityMilliunits: 8_000 });
  const stepUp = (participantId: string) =>
    editRoomItem({ roomId: ROOM_ID, itemId: "chopp", edit: { kind: "units", steps: { [participantId]: 120_000 } } });
  const otherPhone = (participantId: string, ticks: number) => {
    setClaim("chopp", participantId, ticks);
    bump("chopp");
  };

  it("adds a step on top of the count the other phone saved", async () => {
    seed([beers()]);
    otherPhone(BIA, 360_000);

    stepUp(BIA);
    await flush();

    expect(server.room.claims).toEqual([{ itemId: "chopp", participantId: BIA, ticks: 480_000 }]);
    expect(failures).toEqual([]);
  });

  it.each([
    ["before", false],
    ["after", true],
  ])("counts a step once when the response is lost and the room reloads %s the retry", async (_, reload) => {
    seed([beers()]);
    mocks.rpc.mockImplementationOnce(async (name: string, args: WriteArgs) => {
      await serve(name, args);
      throw new RequestError("network");
    });
    stepUp(ANA);
    await flush();

    if (reload) useRoomStore.getState().install(structuredClone(server));
    expect(shownClaims()).toEqual([[ANA, 120_000]]);
    stepUp(ANA);
    await flush(1_000);

    expect(server.room.claims).toEqual([{ itemId: "chopp", participantId: ANA, ticks: 240_000 }]);
    expect(pendingEdits()).toEqual([]);
    expect(failures).toEqual([]);
  });

  describe("a line opened unit by unit", () => {
    const openBeers = (count: number) =>
      Array.from({ length: count }, (_, ordinal) => item(`chopp-${ordinal + 1}`, { ordinal, description: "Chopp" }));
    const addOne = (participantId: string) => {
      const view = readShownRoom(ROOM_ID);
      if (!view) throw new Error("the room is not on screen");
      const pick = pickLine(view, roomLines(view.room.items)[0], [participantId]);
      if (pick.kind !== "change") throw new Error("the tap was refused");
      for (const change of pick.changes) editRoomItem({ roomId: ROOM_ID, ...change });
    };
    const owners = () =>
      server.room.claims.map(({ itemId, participantId, ticks }) => [itemId, participantId, ticks]).sort();

    it.each(["host", "participant"] as const)(
      "gives the %s another unit when the other phone reached the first one",
      async (role) => {
        seed(openBeers(3), [], role);
        setMember("chopp-1", BIA, true);

        addOne(ANA);
        await flush();

        expect(owners()).toEqual([
          ["chopp-1", BIA, 120_000],
          ["chopp-2", ANA, 120_000],
        ]);
        expect(writeNames()).toEqual(["set_assignment_room_share_member", "move_assignment_room_share_member"]);
        expect(pendingEdits()).toEqual([]);
        expect(failures).toEqual([]);
      },
    );

    describe("while someone is moved off a unit another person reached first", () => {
      type Write = (args: WriteArgs) => void | Promise<void>;
      let moves: { fromItemId: string; toItemId: string }[];
      let stopFollowing: () => void;

      beforeEach(() => {
        moves = [];
        stopFollowing = onRoomPickMoved(ROOM_ID, ({ fromItemId, toItemId }) => moves.push({ fromItemId, toItemId }));
      });

      afterEach(() => stopFollowing());

      /** Ana taps a line whose first unit Bia already has. `onMove` runs when the first move gets to the server. */
      async function tapTakenUnit(count: number, onMove: Write, role: "host" | "participant" = "participant") {
        seed(openBeers(count), [], role);
        setMember("chopp-1", BIA, true);
        let isFirst = true;
        mocks.rpc.mockImplementation(async (name: string, args: WriteArgs) => {
          if (name === "move_assignment_room_share_member" && isFirst) {
            isFirst = false;
            await onMove(args);
          }
          return serve(name, args);
        });
        addOne(ANA);
        await flush();
      }

      it("keeps them on one unit when the host closes the room before the move", async () => {
        await tapTakenUnit(2, () => {
          throw new RequestError("room_closed");
        });

        expect(owners()).toEqual([
          ["chopp-1", ANA, 60_000],
          ["chopp-1", BIA, 60_000],
        ]);
        expect(shownClaims()).toEqual([
          [ANA, 60_000],
          [BIA, 60_000],
        ]);
        expect(failures).toMatchObject([{ itemId: "chopp-1", reason: "rejected" }]);
        expect(pendingEdits()).toEqual([]);
      });

      it("goes for the next unit when someone took the free one first, and the pick is followed there", async () => {
        await tapTakenUnit(3, () => setMember("chopp-2", BIA, true));

        expect(owners()).toEqual([
          ["chopp-1", BIA, 120_000],
          ["chopp-2", BIA, 120_000],
          ["chopp-3", ANA, 120_000],
        ]);
        expect(moves).toEqual([
          { fromItemId: "chopp-1", toItemId: "chopp-2" },
          { fromItemId: "chopp-2", toItemId: "chopp-3" },
        ]);
        expect(failures).toEqual([]);
        expect(pendingEdits()).toEqual([]);
      });

      it("takes them off the shared unit and says so when no other is free by then", async () => {
        await tapTakenUnit(2, () => setMember("chopp-2", BIA, true));

        expect(owners()).toEqual([
          ["chopp-1", BIA, 120_000],
          ["chopp-2", BIA, 120_000],
        ]);
        expect(failures).toMatchObject([{ itemId: "chopp-1", reason: "taken" }]);
        expect(pendingEdits()).toEqual([]);
      });

      it("sends the same move again when its answer is lost", async () => {
        await tapTakenUnit(2, async (args) => {
          moveMember(args);
          throw new RequestError("network");
        });
        expect(shownClaims()).toEqual([
          [BIA, 120_000],
          [ANA, 120_000],
        ]);
        resumeRoomEdits(ROOM_ID);
        await flush();

        expect(owners()).toEqual([
          ["chopp-1", BIA, 120_000],
          ["chopp-2", ANA, 120_000],
        ]);
        expect(writeNames().filter((name) => name === "set_assignment_room_share_member")).toHaveLength(1);
        expect(pendingEdits()).toEqual([]);
      });

      it("stays on the unit they moved to when someone joins it right after", async () => {
        seed(openBeers(3), [], "participant");
        setMember("chopp-1", BIA, true);
        mocks.rpc.mockImplementation(async (name: string, args: WriteArgs) => {
          const answer = await serve(name, args);
          if (name !== "move_assignment_room_share_member") return answer;
          setMember("chopp-2", BIA, true);
          queueMicrotask(() => useRoomStore.getState().install(structuredClone(server)));
          return answer;
        });
        addOne(ANA);
        await flush();

        expect(owners()).toEqual([
          ["chopp-1", BIA, 120_000],
          ["chopp-2", ANA, 60_000],
          ["chopp-2", BIA, 60_000],
        ]);
        expect(moves).toHaveLength(1);
        expect(pendingEdits()).toEqual([]);
      });

      it("takes the free unit on its own when the host had taken them off the first one", async () => {
        await tapTakenUnit(2, () => setMember("chopp-1", ANA, false));

        expect(owners()).toEqual([
          ["chopp-1", BIA, 120_000],
          ["chopp-2", ANA, 120_000],
        ]);
        expect(failures).toEqual([]);
        expect(pendingEdits()).toEqual([]);
      });

      it("holds what is tapped on the new unit until the move is stored", async () => {
        const signal = Promise.withResolvers<void>();
        await tapTakenUnit(2, () => signal.promise, "host");
        join("chopp-2", BIA);
        join("chopp-2", ANA, false);
        await flush();
        expect(shownClaims()).toEqual([
          [BIA, 120_000],
          [BIA, 120_000],
        ]);
        expect(writeNames().at(-1)).toBe("move_assignment_room_share_member");

        signal.resolve();
        await flush();
        expect(owners()).toEqual([
          ["chopp-1", BIA, 120_000],
          ["chopp-2", BIA, 120_000],
        ]);
        expect(pendingEdits()).toEqual([]);
      });

      it("keeps the move when the host changes someone else on the unit they are leaving", async () => {
        const signal = Promise.withResolvers<void>();
        await tapTakenUnit(2, () => signal.promise, "host");
        join("chopp-1", BIA, false);
        signal.resolve();
        await flush();

        expect(owners()).toEqual([["chopp-2", ANA, 120_000]]);
        expect(writeNames().filter((name) => name === "move_assignment_room_share_member")).toHaveLength(1);
        expect(pendingEdits()).toEqual([]);
      });

      it("puts them back on the unit they are leaving when they tap it again", async () => {
        const signal = Promise.withResolvers<void>();
        await tapTakenUnit(2, () => signal.promise);
        join("chopp-1", ANA);
        signal.resolve();
        await flush();

        expect(owners()).toEqual([
          ["chopp-1", ANA, 60_000],
          ["chopp-1", BIA, 60_000],
          ["chopp-2", ANA, 120_000],
        ]);
        expect(pendingEdits()).toEqual([]);
      });
    });

    it("gives two quick taps two units of their own", async () => {
      seed(openBeers(4));
      setMember("chopp-1", BIA, true);
      setMember("chopp-2", BIA, true);

      addOne(ANA);
      addOne(ANA);
      await flush();

      expect(owners()).toEqual([
        ["chopp-1", BIA, 120_000],
        ["chopp-2", BIA, 120_000],
        ["chopp-3", ANA, 120_000],
        ["chopp-4", ANA, 120_000],
      ]);
    });

    it("stays in the division when the host divided the rest before the tap arrived", async () => {
      seed(openBeers(2), [], "participant");
      const gate = holdNextWrite();
      addOne(ANA);
      for (const id of ["chopp-1", "chopp-2"]) {
        setClaim(id, ANA, 60_000);
        setClaim(id, BIA, 60_000);
        bump(id);
      }
      gate.resolve();
      await flush();

      expect(owners()).toEqual([
        ["chopp-1", ANA, 60_000],
        ["chopp-1", BIA, 60_000],
        ["chopp-2", ANA, 60_000],
        ["chopp-2", BIA, 60_000],
      ]);
      expect(pendingEdits()).toEqual([]);
      expect(failures).toEqual([]);
    });

    it("stays in the division the host made while the phone was offline", async () => {
      seed(openBeers(2), [], "participant");
      mocks.rpc.mockRejectedValueOnce(new RequestError("network"));
      addOne(ANA);
      await flush();

      setClaim("chopp-1", ANA, 60_000);
      setClaim("chopp-1", BIA, 60_000);
      bump("chopp-1");
      useRoomStore.getState().install(structuredClone(server));
      resumeRoomEdits(ROOM_ID);
      await flush();

      expect(owners()).toEqual([
        ["chopp-1", ANA, 60_000],
        ["chopp-1", BIA, 60_000],
      ]);
      expect(pendingEdits()).toEqual([]);
      expect(failures).toEqual([]);
    });

    it("keeps the parts the host set by hand while the phone was offline", async () => {
      seed(openBeers(2), [], "participant");
      mocks.rpc.mockRejectedValueOnce(new RequestError("network"));
      addOne(ANA);
      await flush();

      setClaim("chopp-1", ANA, 60_000);
      setClaim("chopp-1", BIA, 60_000);
      server.room.items[0].splitMode = "per_unit";
      server.room.items[0].revision = 3;
      server.room.revision = 3;
      useRoomStore.getState().install(structuredClone(server));
      resumeRoomEdits(ROOM_ID);
      await flush();

      expect(owners()).toEqual([
        ["chopp-1", ANA, 60_000],
        ["chopp-1", BIA, 60_000],
      ]);
      expect(pendingEdits()).toEqual([]);
      expect(failures).toEqual([]);
    });

    it("holds one unit when the slow first write lands with its retry", async () => {
      seed(openBeers(2));
      const gate = holdNextWrite();
      addOne(ANA);
      setMember("chopp-1", BIA, true);
      useRoomStore.getState().install(structuredClone(server));
      await flush(15_000);
      resumeRoomEdits(ROOM_ID);
      gate.resolve();
      await flush();

      expect(owners()).toEqual([
        ["chopp-1", BIA, 120_000],
        ["chopp-2", ANA, 120_000],
      ]);
      expect(pendingEdits()).toEqual([]);
    });

    it("stays on the unit when someone joins it later", async () => {
      seed(openBeers(2));
      mocks.rpc.mockImplementationOnce(async (name: string, args: WriteArgs) => {
        const answer = await serve(name, args);
        setMember("chopp-1", BIA, true);
        useRoomStore.getState().install(structuredClone(server));
        return answer;
      });

      addOne(ANA);
      await flush();

      expect(owners()).toEqual([
        ["chopp-1", ANA, 60_000],
        ["chopp-1", BIA, 60_000],
      ]);
      expect(pendingEdits()).toEqual([]);
    });

    it("moves on when the room came back with the unit taken before the tap was sent", async () => {
      seed(openBeers(2));
      mocks.rpc.mockRejectedValueOnce(new RequestError("network"));
      addOne(ANA);
      await flush();

      setMember("chopp-1", BIA, true);
      useRoomStore.getState().install(structuredClone(server));
      resumeRoomEdits(ROOM_ID);
      await flush();

      expect(owners()).toEqual([
        ["chopp-1", BIA, 120_000],
        ["chopp-2", ANA, 120_000],
      ]);
    });

    it("moves on when the answer that showed the other person was lost", async () => {
      seed(openBeers(2));
      setMember("chopp-1", BIA, true);
      mocks.rpc.mockImplementationOnce(async (name: string, args: WriteArgs) => {
        await serve(name, args);
        throw new RequestError("network");
      });
      addOne(ANA);
      await flush();

      useRoomStore.getState().install(structuredClone(server));
      resumeRoomEdits(ROOM_ID);
      await flush();

      expect(owners()).toEqual([
        ["chopp-1", BIA, 120_000],
        ["chopp-2", ANA, 120_000],
      ]);
      expect(pendingEdits()).toEqual([]);
    });

    it("says the last unit was taken instead of sharing it", async () => {
      seed(openBeers(2), [{ itemId: "chopp-2", participantId: ANA, ticks: 120_000 }]);
      setMember("chopp-1", BIA, true);

      addOne(ANA);
      const settled = settleRoomEdits(ROOM_ID);
      await flush();

      expect(owners()).toEqual([
        ["chopp-1", BIA, 120_000],
        ["chopp-2", ANA, 120_000],
      ]);
      expect(failures).toMatchObject([{ itemId: "chopp-1", reason: "taken" }]);
      await expect(settled).resolves.toBe("refused");
      expect(pendingEdits()).toEqual([]);
    });

    it("shares the unit when the person picks it by its face", async () => {
      seed(openBeers(2));
      const gate = holdNextWrite();
      addOne(ANA);
      join("chopp-1", BIA);
      gate.resolve();
      await flush();

      expect(owners()).toEqual([
        ["chopp-1", ANA, 60_000],
        ["chopp-1", BIA, 60_000],
      ]);
      expect(failures).toEqual([]);
    });
  });

  it("tells a guest the item the host just made uneven was taken", async () => {
    seed([item("pizza")], [], "participant");
    server.room.items[0].splitMode = "per_unit";
    setClaim("pizza", BIA, 120_000);
    bump("pizza");
    mocks.rpc.mockImplementation(async (name: string, args: WriteArgs) => {
      if (name === "set_assignment_room_share_member") throw new RequestError("invalid_operation");
      return serve(name, args);
    });
    mocks.rpc.mockImplementationOnce(async () => {
      useRoomStore.getState().install(structuredClone(server));
      throw new RequestError("invalid_operation");
    });

    join("pizza", ANA);
    await flush();

    expect(failures).toMatchObject([{ reason: "taken" }]);
  });

  it("finishes an uneven split when the response to its mode write is lost", async () => {
    seed([item("pizza")], HALVES);
    mocks.rpc.mockImplementationOnce(async (name: string, args: WriteArgs) => {
      await serve(name, args);
      throw new RequestError("network");
    });
    adjust(84_000, 1);
    await flush(400);

    useRoomStore.getState().install(structuredClone(server));
    resumeRoomEdits(ROOM_ID);
    await flush();

    expect(server.room.claims).toEqual([
      { itemId: "pizza", participantId: ANA, ticks: 84_000 },
      { itemId: "pizza", participantId: BIA, ticks: 36_000 },
    ]);
    expect(failures).toEqual([]);
  });

  it("shows the offline banner when writes hang past the deadline", async () => {
    seed(["a", "b", "c", "d", "e"].map((id, ordinal) => item(id, { ordinal })));
    mocks.rpc.mockImplementation(() => new Promise(() => undefined));
    for (const id of ["a", "b", "c", "d", "e"]) join(id, ANA);

    await flush(15_000);

    expect(useRoomStore.getState().rooms[ROOM_ID].saveStalled).toBe(true);
    expect(mocks.rpc.mock.calls.length).toBeGreaterThan(4);
  });
});

describe("a second phone in the middle of a save", () => {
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

  const owners = () =>
    server.room.claims.map(({ itemId, participantId, ticks }) => [itemId, participantId, ticks]).sort();

  it("leaves alone a free unit somebody took before several people could", async () => {
    seed([item("suco-1", { description: "Suco" }), item("suco-2", { description: "Suco", ordinal: 1 })]);
    server.room.participants.push(participant("caio", 2));
    useRoomStore.getState().install(structuredClone(server));
    let taken = false;
    mocks.rpc.mockImplementation(async (name: string, args: WriteArgs & LeftoverArgs) => {
      if (name !== "split_assignment_room_leftovers") return serve(name, args);
      const [{ itemId, expectedItemRevision }] = args.p_items;
      if (itemId === "suco-2" && !taken) {
        taken = true;
        setClaim(itemId, "caio", 120_000);
        bump(itemId);
      }
      const target = server.room.items.find((candidate) => candidate.id === itemId);
      if (target?.revision !== expectedItemRevision) throw new RequestError("stale_version");
      for (const id of args.p_participant_ids) setClaim(itemId, id, 60_000);
      bump(itemId);
      return structuredClone(server);
    });
    const view = readShownRoom(ROOM_ID);
    if (!view) throw new Error("the room is not on screen");
    const picked = repeatOnLine(view, roomLines(view.room.items)[0], [ANA, BIA]);
    if (picked.kind !== "change") throw new Error("the repeat was refused");

    for (const change of picked.changes) editRoomItem({ roomId: ROOM_ID, ...change });
    await flush();

    expect(owners()).toEqual([
      ["suco-1", ANA, 60_000],
      ["suco-1", BIA, 60_000],
      ["suco-2", "caio", 120_000],
    ]);
    expect(failures).toMatchObject([{ itemId: "suco-2", reason: "taken" }]);
    expect(pendingEdits()).toEqual([]);
  });

  it("keeps the newer split when equal parts arrive late", async () => {
    seed(
      [item("pizza", { splitMode: "per_unit" })],
      [
        { itemId: "pizza", participantId: ANA, ticks: 84_000 },
        { itemId: "pizza", participantId: BIA, ticks: 36_000 },
      ],
    );
    mocks.rpc.mockImplementationOnce(async (name: string, args: WriteArgs) => {
      setClaim("pizza", ANA, 96_000);
      setClaim("pizza", BIA, 24_000);
      bump("pizza");
      return serve(name, args);
    });

    editRoomItem({ roomId: ROOM_ID, itemId: "pizza", edit: { kind: "members", changes: {}, expected: 1 } });
    await flush();

    expect(owners()).toEqual([
      ["pizza", ANA, 96_000],
      ["pizza", BIA, 24_000],
    ]);
    expect(failures).toMatchObject([{ itemId: "pizza", reason: "split_changed" }]);
    expect(pendingEdits()).toEqual([]);
  });

  it("keeps a tap made while a guarded change was on the way", async () => {
    seed(
      [item("pizza", { splitMode: "per_unit" })],
      [
        { itemId: "pizza", participantId: ANA, ticks: 84_000 },
        { itemId: "pizza", participantId: BIA, ticks: 36_000 },
      ],
    );
    server.room.participants.push(participant("caio", 2));
    useRoomStore.getState().install(structuredClone(server));
    const gate = Promise.withResolvers<void>();
    mocks.rpc.mockImplementationOnce(async (name: string, args: WriteArgs) => {
      await gate.promise;
      const answer = await serve(name, args);
      bump("pizza");
      useRoomStore.getState().install(structuredClone(server));
      return answer;
    });

    editRoomItem({ roomId: ROOM_ID, itemId: "pizza", edit: { kind: "members", changes: {}, expected: 1 } });
    await flush();
    join("pizza", "caio");
    gate.resolve();
    await flush();

    expect(server.room.claims.map((claim) => claim.participantId)).toContain("caio");
    expect(failures).toEqual([]);
    expect(pendingEdits()).toEqual([]);
  });

  const beerLeft = () => {
    seed([item("chopp", { splitMode: "per_unit", quantityMilliunits: 8_000 })]);
    server.room.participants.push(participant("caio", 2));
    setClaim("chopp", "caio", 840_000);
    useRoomStore.getState().install(structuredClone(server));
  };
  const halfEach = () =>
    editRoomItem({
      roomId: ROOM_ID,
      itemId: "chopp",
      edit: { kind: "units", steps: { [ANA]: 60_000, [BIA]: 60_000 } },
    });
  const caioTakesTheRest = () => {
    const held = server.room.claims.reduce((sum, claim) => sum + claim.ticks, 0);
    if (held === 960_000) return;
    setClaim("chopp", "caio", 840_000 + 960_000 - held);
    bump("chopp");
  };

  it("saves both halves of a step before anybody can take the second", async () => {
    beerLeft();
    mocks.rpc.mockImplementationOnce(async (name: string, args: WriteArgs) => {
      await serve(name, args);
      caioTakesTheRest();
      return structuredClone(server);
    });

    halfEach();
    await flush();

    expect(owners()).toEqual([
      ["chopp", ANA, 60_000],
      ["chopp", BIA, 60_000],
      ["chopp", "caio", 840_000],
    ]);
    expect(failures).toEqual([]);
  });

  it("saves neither half when somebody got there first", async () => {
    beerLeft();
    mocks.rpc.mockImplementationOnce(async (name: string, args: WriteArgs) => {
      setClaim("chopp", "caio", 900_000);
      bump("chopp");
      return serve(name, args);
    });

    halfEach();
    await flush();

    expect(owners()).toEqual([["chopp", "caio", 900_000]]);
    expect(failures).toMatchObject([{ reason: "taken" }]);
    expect(pendingEdits()).toEqual([]);
  });

  it("counts a step for two people once when its answer is lost", async () => {
    beerLeft();
    setClaim("chopp", "caio", 600_000);
    useRoomStore.getState().install(structuredClone(server));
    mocks.rpc.mockImplementationOnce(async (name: string, args: WriteArgs) => {
      await serve(name, args);
      throw new RequestError("network");
    });

    halfEach();
    await flush();
    useRoomStore.getState().install(structuredClone(server));
    await flush(1_000);

    expect(owners()).toEqual([
      ["chopp", ANA, 60_000],
      ["chopp", BIA, 60_000],
      ["chopp", "caio", 600_000],
    ]);
    expect(pendingEdits()).toEqual([]);
    expect(failures).toEqual([]);
  });
});
