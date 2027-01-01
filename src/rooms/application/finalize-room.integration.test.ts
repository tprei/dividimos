import "fake-indexeddb/auto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildRoomUrl } from "@/rooms/domain/room-link";
import { ROOM_TICKS_PER_UNIT } from "../domain/claim-ticks";
import { decodeSealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { registerGeneration } from "@/test/rpc-group-keyring-test-support";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { fromPgBytea, toBase64Url, toPgBytea } from "@/shared/kernel/bytes";
import { randomBytes } from "@/keys/infrastructure/hash";
import { advancePin } from "@/keys/infrastructure/key-pin-storage";
import { sealRoomPerson } from "@/rooms/infrastructure/room-draft-format";
import { openRoomView } from "@/rooms/application/load-room";
import { closeRoom } from "@/rooms/application/close-room";
import { joinRoom } from "@/rooms/application/join-room";
import { setRoomItemClaims, setRoomShareMember } from "@/rooms/application/claim-item";
import type * as Client from "@/shared/backend/rpc";
import type * as MutationOutcome from "@/notifications/application/announce-event";
import { roomGuestsOf } from "@/rooms/domain/room-guests";
import { guestLook } from "@/people/domain/guest-look";
import { useAppStore } from "@/store/app-store";
import { finalizeRoom, readRoomFinalizationRoutes } from "./finalize-room";
import { loadRoomGroup } from "./load-room-group";
import { rotateRoomJoin } from "@/rooms/application/rotate-invite";
import { createRoom } from "@/rooms/application/open-room";
import { claimRoomGuest } from "./claim-room-guest";
import { loadRoomCompletion } from "./load-room-completion";
import { captureRoomLink, getRoomJoinToken } from "./room-invite";
import { createExpense, deleteExpense, editExpense, restoreExpense } from "@/expenses/application/save-expense";
import { loadLedger } from "@/ledger/application/load-ledger";
import { newDeleteIntent, newEditIntent, newRestoreIntent } from "@/ledger/application/write-intent";
import { guestsOf } from "@/ledger/domain/ledger-views";
import { readRoomKey } from "./read-room-key";
import { useRoomStore } from "@/rooms/application/room-store";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, splitExpense } from "@/test/e2ee-actor-fixtures";
import { actorRpcValue, actorRpcVoid } from "@/test/e2ee-actor-rpc";
import { browserSession, enterBrowserAs } from "@/test/e2ee-browser";
import { anonymousVisitor, closedActorRoom, openActorRoom } from "@/test/e2ee-actor-room";
import {
  createE2eeActor,
  createTestUsers,
  expectRpcError,
  inviteArgs,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { Database } from "@/shared/backend/database";
import type { AssignmentGroupTarget } from "@/rooms/domain/room";
import { startNewSession } from "@/shared/backend/session";

const browser = vi.hoisted((): { client: SupabaseClient<Database> | null } => ({ client: null }));

vi.mock("@/shared/backend/rpc", async (importOriginal) => {
  const original = await importOriginal<typeof Client>();
  const client = () => {
    if (!browser.client) throw new Error("No browser session");
    return browser.client;
  };
  return {
    ...original,
    getSupabase: client,
    rpc: (async (name, args, decode) => actorRpcValue(await client().rpc(name, args), decode)) as typeof original.rpc,
    rpcVoid: (async (name, args) => actorRpcVoid(await client().rpc(name, args))) as typeof original.rpcVoid,
  };
});

vi.mock("@/notifications/application/announce-event", async (importOriginal) => ({
  ...(await importOriginal<typeof MutationOutcome>()),
  notify: vi.fn(),
}));

function openBrowser() {
  let location = new URL("http://localhost:3100");
  const items = new Map<string, string>();
  const localStorage: Storage = {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => {
      items.delete(key);
    },
    setItem: (key, value) => {
      items.set(key, value);
    },
  };
  const window = {
    localStorage,
    get location() {
      return location;
    },
    history: {
      state: null,
      replaceState: (_state: unknown, _title: string, url: string) => {
        location = new URL(url, location);
      },
    },
  };
  vi.stubGlobal("window", window);
  return window;
}

async function signIn(user: TestUser) {
  startNewSession();
  browser.client = await browserSession(user);
  useRoomStore.getState().reset();
  const actor = await createE2eeActor(user);
  await enterBrowserAs(actor);
  return actor;
}

afterEach(() => vi.unstubAllGlobals());

describe.skipIf(!isIntegrationTestReady)("staged encrypted room client", () => {
  it.each(["new", "existing"] as const)("finalizes a %s group room, claims and reads later capsules", async (kind) => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const hostWindow = openBrowser();
    const member = await createE2eeActor(bruno);
    const groupTarget: AssignmentGroupTarget =
      kind === "new"
        ? { kind, name: "Viagem" }
        : { kind, groupId: await createKeyedGroup({ owner: ana, accepted: [bruno] }) };
    const host = await signIn(ana);
    const draft = await createRoom(
      {
        groupTarget,
        header: {
          title: "Pizza",
          occurredOn: "2026-11-27",
          serviceFeeBasisPoints: 0,
          fixedFeeCents: 2,
          discountCents: 0,
        },
        items: [
          {
            description: "Pizza",
            quantityMilliunits: 1_000,
            unitPriceCents: 6_000,
            totalPriceCents: 6_000,
            splitMode: "per_unit",
          },
        ],
        participants: [{ id: crypto.randomUUID(), displayName: ana.name, userId: ana.id }],
      },
      "receipt-1",
    );
    const roomId = draft.room.id;
    hostWindow.localStorage.clear();
    await rotateRoomJoin(roomId);
    const fragment = getRoomJoinToken(roomId);
    if (!fragment) throw new Error("No room invite");
    const guestWindow = openBrowser();
    const anon = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    browser.client = anon;
    guestWindow.history.replaceState(null, "", buildRoomUrl(roomId, fragment));
    const joinToken = captureRoomLink(roomId);
    if (!joinToken) throw new Error("Room link not captured");
    expect(guestWindow.location.hash).toBe("");
    expect(captureRoomLink(roomId)).toBe(joinToken);
    await expect(joinRoom({ roomId, joinToken, displayName: "x".repeat(81) })).rejects.toMatchObject({
      code: "invalid_argument",
    });
    const guest = await joinRoom({ roomId, joinToken, displayName: "Dani" });
    const memberToken = `armm1_${toBase64Url(randomBytes(32))}`;
    const roomKey = await host.openRoomKey(roomId);
    const participantId = crypto.randomUUID();
    const personCt = await sealRoomPerson({
      roomId,
      slotId: participantId,
      key: await importAeadKey(roomKey),
      person: { v: 1, displayName: bruno.name, avatarUrl: null },
    });
    const accountWire = actorRpcValue(
      await member.client.rpc("join_assignment_room", {
        p_room_id: roomId,
        p_join_token: joinToken,
        p_member_token: memberToken,
        p_participant_id: participantId,
        p_person_ct: toPgBytea(personCt),
      }),
      decodeSealedRoomView,
    );
    const accountView = await openRoomView(roomId, accountWire, roomKey);
    vi.stubGlobal("window", hostWindow);
    await signIn(ana);
    const [item] = draft.room.items;
    const claimed = await setRoomItemClaims({
      roomId,
      itemId: item.id,
      expectedItemRevision: item.revision,
      shares: [draft, guest, accountView].map(({ room }) => ({
        participantId: room.selfParticipantId,
        ticks: ROOM_TICKS_PER_UNIT / 3,
      })),
    });
    const closed = await closeRoom({ roomId, expectedRevision: claimed.room.revision });
    if (closed.role !== "host") throw new Error("No host view");
    const planned = await host.prepareRoomFinalize({
      view: closed,
      roomKey,
      payers: [{ participantIndex: 2, amountCents: 6_002 }],
    });
    const input = {
      roomId,
      expectedRevision: closed.room.revision,
      payload: { ...planned.payload, payers: [{ participantIndex: 2, amountCents: 6_002 }] },
    };
    hostWindow.localStorage.clear();
    hostWindow.history.replaceState(null, "", `/room/${roomId}#${joinToken}~${toBase64Url(roomKey)}`);
    captureRoomLink(roomId);
    startNewSession();
    const { ack } = await finalizeRoom(input);
    const groupId = ack.groupId;
    expect(ack).toMatchObject({ expenseId: roomId, versionNo: 1 });
    expect((await finalizeRoom(input)).ack).toEqual({ ...ack, eventId: null });
    expect(await expectRpcError(anon.rpc("get_assignment_room_initial_bill", { p_room_id: roomId }))).toMatch(
      /permission denied/i,
    );
    expect(await expectRpcError(member.client.rpc("get_assignment_room_initial_bill", { p_room_id: roomId }))).toBe(
      "room_host_required",
    );
    vi.stubGlobal("window", guestWindow);
    startNewSession();
    browser.client = anon;
    useRoomStore.getState().reset();
    const completion = await loadRoomCompletion(roomId);
    expect(completion).toMatchObject({ action: { kind: "sign_in" }, selfParticipantIndex: 2, bill: planned.bill });
    const claimant = await signIn(carla);
    expect(await claimRoomGuest(roomId)).toMatchObject({ groupId, expenseId: roomId });
    expect((await loadLedger(groupId)).blockedAtSeq).toBeNull();
    expect((await loadRoomCompletion(roomId)).action).toMatchObject({ kind: "view_expense", groupId });
    await expectActorsAgree([host, member, claimant], groupId);
    openBrowser();
    await signIn(bruno);
    expect(await readRoomKey(roomId, "participant")).toEqual(roomKey);

    vi.stubGlobal("window", hostWindow);
    await signIn(ana);
    const first = (await host.history(roomId)).versions[0].money;
    if (!first) throw new Error("No opened expense");
    await editExpense(
      newEditIntent({
        groupId,
        expenseId: roomId,
        expectedVersionNo: 1,
        header: { ...planned.header, title: "Pizza e amigos" },
        payload: { ...planned.payload, participants: first.participants },
      }),
    );
    expect((await loadRoomCompletion(roomId)).bill).toMatchObject({ versionNo: 2, title: "Pizza e amigos" });
    await deleteExpense(newDeleteIntent({ groupId, expenseId: roomId }));
    expect(await loadRoomCompletion(roomId)).toMatchObject({
      selfParticipantIndex: null,
      bill: { status: "deleted", versionNo: 3, participants: [], shares: [], totalCents: 0 },
    });
    await restoreExpense(newRestoreIntent({ groupId, expenseId: roomId }));
    vi.stubGlobal("window", guestWindow);
    browser.client = anon;
    const restored = await loadRoomCompletion(roomId);
    expect(restored).toMatchObject({
      selfParticipantIndex: 2,
      bill: { ...planned.bill, title: "Pizza e amigos", versionNo: 4 },
    });
    expect((await expectActorsAgree([host, member, claimant], groupId)).expenses[0].versionNo).toBe(4);
  });

  it.each(["new", "existing"] as const)(
    "finalizes a %s group room for a joiner who replaced their account keys",
    async (kind) => {
      const [ana, bruno] = await createTestUsers(2);
      openBrowser();
      const joiner = await createE2eeActor(bruno);
      const groupTarget: AssignmentGroupTarget =
        kind === "new"
          ? { kind, name: "Hot pot" }
          : { kind, groupId: await createKeyedGroup({ owner: ana, accepted: [] }) };
      const host = await signIn(ana);
      const draft = await createRoom(
        {
          groupTarget,
          header: {
            title: "Hot pot",
            occurredOn: "2026-12-21",
            serviceFeeBasisPoints: 0,
            fixedFeeCents: 0,
            discountCents: 0,
          },
          items: [
            {
              description: "Hot pot",
              quantityMilliunits: 1_000,
              unitPriceCents: 15_352,
              totalPriceCents: 15_352,
              splitMode: "shared",
            },
          ],
          participants: [{ id: crypto.randomUUID(), displayName: ana.name, userId: ana.id }],
        },
        "receipt-1",
      );
      const roomId = draft.room.id;
      const { rows: pinned } = await withPg((db) =>
        db.query<{ key: string }>(
          "select '\\x' || encode(identity_public_key, 'hex') as key from public.account_keys where user_id = $1",
          [bruno.id],
        ),
      );
      await advancePin(ana.id, { userId: bruno.id, generation: 1, identityPublicRaw: fromPgBytea(pinned[0].key) });
      await registerGeneration(bruno, 2, "Outro aparelho");

      const fragment = getRoomJoinToken(roomId);
      if (!fragment) throw new Error("No room invite");
      const [joinToken] = fragment.replace("#", "").split("~");
      const participantId = crypto.randomUUID();
      const personCt = await sealRoomPerson({
        roomId,
        slotId: participantId,
        key: await importAeadKey(await host.openRoomKey(roomId)),
        person: { v: 1, displayName: bruno.name, avatarUrl: null },
      });
      actorRpcValue(
        await joiner.client.rpc("join_assignment_room", {
          p_room_id: roomId,
          p_join_token: joinToken,
          p_member_token: `armm1_${toBase64Url(randomBytes(32))}`,
          p_participant_id: participantId,
          p_person_ct: toPgBytea(personCt),
        }),
        decodeSealedRoomView,
      );

      const [item] = draft.room.items;
      await setRoomShareMember({ roomId, itemId: item.id, participantId: draft.room.selfParticipantId, member: true });
      const shared = await setRoomShareMember({ roomId, itemId: item.id, participantId, member: true });
      const closed = await closeRoom({ roomId, expectedRevision: shared.room.revision });
      if (closed.role !== "host") throw new Error("No host view");
      const payers = [
        { participantIndex: 0, amountCents: 5_490 },
        { participantIndex: 1, amountCents: 9_862 },
      ];
      const planned = await host.prepareRoomFinalize({ view: closed, roomKey: await host.openRoomKey(roomId), payers });

      const { ack } = await finalizeRoom({ roomId, expectedRevision: closed.room.revision, payload: planned.payload });

      expect(ack).toMatchObject({ expenseId: roomId, versionNo: 1 });
      const { rows } = await withPg((db) =>
        db.query<{ status: string; wraps: number }>(
          `select gm.status::text, (select count(*)::int from public.keyring_wraps w
         where w.group_id = gm.group_id and w.recipient_id = gm.user_id) as wraps
       from public.group_members gm where gm.group_id = $1 and gm.user_id = $2`,
          [ack.groupId, bruno.id],
        ),
      );
      expect(rows).toEqual([{ status: "accepted", wraps: 1 }]);
    },
  );

  it.each([
    ["left the group", false],
    ["left the group and has a new invite", true],
  ] as const)("records the bill for a joiner who %s", async (_label, invitedAgain) => {
    const [ana, bruno] = await createTestUsers(2);
    openBrowser();
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [owner, joiner] = await Promise.all([ana, bruno].map(createE2eeActor));
    expect((await joiner.client.rpc("leave_group", { p_group_id: groupId })).error).toBeNull();
    expect(await owner.rotate(groupId)).toBe(2);
    if (invitedAgain) {
      expect((await owner.client.rpc("invite_member", await inviteArgs(ana, groupId, bruno.id))).error).toBeNull();
    }
    const host = await signIn(ana);
    const room = await openActorRoom(host, {
      hostName: ana.name,
      groupTarget: { kind: "existing", groupId },
      header: {
        title: "Pizza",
        occurredOn: "2026-12-25",
        serviceFeeBasisPoints: 0,
        fixedFeeCents: 0,
        discountCents: 0,
      },
      items: [
        {
          description: "Pizza",
          quantityMilliunits: 1_000,
          unitPriceCents: 6_000,
          totalPriceCents: 6_000,
          splitMode: "per_unit",
        },
      ],
    });
    const joined = await room.join(joiner.client, bruno.name);
    await room.claim(
      0,
      [room.hostParticipantId, joined.participantId].map((participantId) => ({
        participantId,
        ticks: ROOM_TICKS_PER_UNIT / 2,
      })),
    );
    const closed = await room.close();
    const { payload } = await host.prepareRoomFinalize({
      view: closed,
      roomKey: room.roomKey,
      payers: [{ participantIndex: 0, amountCents: 6_000 }],
    });

    const { ack } = await finalizeRoom({ roomId: room.roomId, expectedRevision: closed.room.revision, payload });

    expect(ack).toMatchObject({ groupId, expenseId: room.roomId, versionNo: 1 });
    const { balances } = await expectActorsAgree([host, joiner], groupId);
    expect(new Map(balances.map(({ participantId, netCents }) => [participantId, netCents]))).toEqual(
      new Map([
        [ana.id, 3_000],
        [bruno.id, -3_000],
      ]),
    );
    const { rows } = await withPg((db) =>
      db.query<{ status: string }>(
        "select status::text from public.group_members where group_id = $1 and user_id = $2",
        [groupId, bruno.id],
      ),
    );
    expect(rows).toEqual([{ status: "accepted" }]);
  });

  it("records somebody the host tied to a guest of the group as that guest", async () => {
    const [ana] = await createTestUsers(1);
    openBrowser();
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const host = await signIn(ana);
    await createExpense({
      groupId,
      clientId: crypto.randomUUID(),
      header: {
        title: "Barco",
        merchantName: null,
        occurredOn: "2026-12-26",
        expenseType: "single_amount",
        totalCents: 10_000,
        serviceFeeBasisPoints: 0,
        fixedFeeCents: 0,
        discountCents: 0,
      },
      payload: {
        items: [],
        itemAssignments: null,
        shares: [5_000, 5_000],
        payers: [{ participantIndex: 0, amountCents: 10_000 }],
        participants: [
          { kind: "user", userId: ana.id },
          { kind: "guest", guestId: null, displayName: "João" },
        ],
      },
    });
    const [joao] = guestsOf((await loadLedger(groupId)).state);
    const { roomId, roomKey, view } = await closedActorRoom(host, {
      hostName: ana.name,
      groupTarget: { kind: "existing", groupId },
      accounts: [],
      guests: ["Jô"],
      anon: anonymousVisitor(),
    });
    const { payload } = await host.prepareRoomFinalize({
      view,
      roomKey,
      payers: [{ participantIndex: 0, amountCents: 6_000 }],
    });
    const seats = view.room.participants.filter(({ isGuest }) => isGuest).map(({ id }) => id);

    await finalizeRoom({
      roomId,
      expectedRevision: view.room.revision,
      payload,
      knownGuests: new Map([[seats[0], { ...joao, claimed: false }]]),
    });

    expect(guestsOf((await loadLedger(groupId)).state)).toMatchObject([
      { id: joao.id, displayName: "João", billCount: 2 },
    ]);
    const { balances } = await expectActorsAgree([host], groupId);
    expect(new Map(balances.map(({ participantId, netCents }) => [participantId, netCents]))).toEqual(
      new Map([
        [ana.id, 8_000],
        [joao.id, -8_000],
      ]),
    );
  });

  it("makes another Ana when the host only records the bill, and leaves the first one as she was", async () => {
    const [bia, carla, diego] = await createTestUsers(3);
    openBrowser();
    const groupId = await createKeyedGroup({ owner: bia, accepted: [] });
    const host = await signIn(bia);
    const ana = { guestId: crypto.randomUUID(), displayName: "Ana" };
    await host.createExpense(splitExpense(groupId, [bia.id, ana], [5_000, 5_000]));
    const link = await (
      await prepareActorClaim(host, {
        groupId,
        guestId: ana.guestId,
        versionNo: 1,
        epoch: 1,
        preview: { displayName: "Ana", expenseTitle: "Barco", shareCents: 5_000 },
      })
    ).send();
    const { roomId, roomKey, memberTokens, view } = await closedActorRoom(host, {
      hostName: bia.name,
      groupTarget: { kind: "existing", groupId },
      accounts: [],
      guests: ["Ana"],
      anon: anonymousVisitor(),
    });
    await loadRoomGroup(groupId);
    const people = roomGuestsOf(
      {
        participants: view.room.participants,
        routes: await readRoomFinalizationRoutes(roomId, view.room.revision),
        group: useAppStore.getState().groups[groupId],
      },
      new Map(),
    );
    expect(people).toMatchObject([{ newName: "Ana 2", place: { kind: "new" } }]);
    const { payload } = await host.prepareRoomFinalize({
      view,
      roomKey,
      payers: [{ participantIndex: 0, amountCents: 6_000 }],
    });

    await finalizeRoom({ roomId, expectedRevision: view.room.revision, payload, knownGuests: new Map() });

    const guests = guestsOf((await loadLedger(groupId)).state).toSorted((a, b) =>
      a.displayName.localeCompare(b.displayName),
    );
    expect(guests).toHaveLength(2);
    const [first, second] = guests;
    expect(first).toMatchObject({ id: ana.guestId, displayName: "Ana", billCount: 1 });
    expect(second).toMatchObject({ displayName: "Ana 2", billCount: 1 });
    expect(guestLook(second.id).animal).not.toBe(guestLook(first.id).animal);
    const balancesOf = async (people: Awaited<ReturnType<typeof createE2eeActor>>[]) =>
      new Map(
        (await expectActorsAgree(people, groupId)).balances.map(({ participantId, netCents }) => [
          participantId,
          netCents,
        ]),
      );
    expect(await balancesOf([host])).toEqual(
      new Map([
        [bia.id, 8_000],
        [first.id, -5_000],
        [second.id, -3_000],
      ]),
    );

    const secondAna = await createE2eeActor(diego);
    await secondAna.redeemRoomLedgerGuest({ roomId, memberToken: memberTokens[0], roomKey });
    expect(await balancesOf([host, secondAna])).toEqual(
      new Map([
        [bia.id, 8_000],
        [first.id, -5_000],
        [diego.id, -3_000],
      ]),
    );
    const firstAna = await createE2eeActor(carla);
    await firstAna.claimGuest(link);
    expect(await balancesOf([host, secondAna, firstAna])).toEqual(
      new Map([
        [bia.id, 8_000],
        [carla.id, -5_000],
        [diego.id, -3_000],
      ]),
    );
  });

  it("numbers somebody new after a guest another phone added while the review was open", async () => {
    const [bia] = await createTestUsers(1);
    openBrowser();
    const groupId = await createKeyedGroup({ owner: bia, accepted: [] });
    const host = await signIn(bia);
    const ana = { guestId: crypto.randomUUID(), displayName: "Ana" };
    await host.createExpense(splitExpense(groupId, [bia.id, ana], [5_000, 5_000]));
    const { roomId, roomKey, view } = await closedActorRoom(host, {
      hostName: bia.name,
      groupTarget: { kind: "existing", groupId },
      accounts: [],
      guests: ["Ana"],
      anon: anonymousVisitor(),
    });
    await loadRoomGroup(groupId);
    const { payload } = await host.prepareRoomFinalize({
      view,
      roomKey,
      payers: [{ participantIndex: 0, amountCents: 6_000 }],
    });
    const second = { guestId: crypto.randomUUID(), displayName: "Ana 2" };
    await host.createExpense(splitExpense(groupId, [bia.id, second], [1_000, 1_000]));
    expect(useAppStore.getState().groups[groupId].guests).toHaveLength(1);

    await finalizeRoom({ roomId, expectedRevision: view.room.revision, payload, knownGuests: new Map() });

    const names = guestsOf((await loadLedger(groupId)).state).map(({ displayName }) => displayName);
    expect(names.toSorted()).toEqual(["Ana", "Ana 2", "Ana 3"]);
  });

  it("records nothing when the picked guest makes an account first, and then on that account once the host says so", async () => {
    const [ana, carla] = await createTestUsers(2);
    openBrowser();
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const host = await signIn(ana);
    const joao = { guestId: crypto.randomUUID(), displayName: "João" };
    await host.createExpense(splitExpense(groupId, [ana.id, joao], [5_000, 5_000]));
    const link = await (
      await prepareActorClaim(host, {
        groupId,
        guestId: joao.guestId,
        versionNo: 1,
        epoch: 1,
        preview: { displayName: "João", expenseTitle: "Barco", shareCents: 5_000 },
      })
    ).send();
    const { roomId, roomKey, view } = await closedActorRoom(host, {
      hostName: ana.name,
      groupTarget: { kind: "existing", groupId },
      accounts: [],
      guests: ["joao"],
      anon: anonymousVisitor(),
    });
    await loadLedger(groupId);
    const { payload } = await host.prepareRoomFinalize({
      view,
      roomKey,
      payers: [{ participantIndex: 0, amountCents: 6_000 }],
    });
    const seat = view.room.participants.find(({ isGuest }) => isGuest)?.id ?? "";
    const claimant = await createE2eeActor(carla);
    await claimant.claimGuest(link);

    const recordAs = (claimed: boolean) =>
      finalizeRoom({
        roomId,
        expectedRevision: view.room.revision,
        payload,
        knownGuests: new Map([[seat, { id: joao.guestId, displayName: "João", claimed }]]),
      });
    await expect(recordAs(false)).rejects.toMatchObject({ code: "guest_already_claimed" });
    expect((await loadLedger(groupId)).state.expenses.has(roomId)).toBe(false);
    await recordAs(true);

    expect(guestsOf((await loadLedger(groupId)).state)).toEqual([]);
    const { balances } = await expectActorsAgree([host, claimant], groupId);
    expect(new Map(balances.map(({ participantId, netCents }) => [participantId, netCents]))).toEqual(
      new Map([
        [ana.id, 8_000],
        [carla.id, -8_000],
      ]),
    );
  });

  it("gives an accepted member who replaced their keys the whole history once another member syncs", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    openBrowser();
    await registerGeneration(bruno, 2, "Outro navegador");
    await signIn(ana);

    await vi.waitFor(
      async () => {
        const { rows } = await withPg((db) =>
          db.query<{ epoch: number }>(
            "select epoch from public.keyring_wraps where group_id = $1 and recipient_id = $2 and recipient_generation = 2",
            [groupId, bruno.id],
          ),
        );
        expect(rows).toEqual([{ epoch: 1 }]);
      },
      { timeout: 10_000 },
    );
  });
});
