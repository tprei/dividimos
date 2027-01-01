import "fake-indexeddb/auto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { editExpense } from "@/expenses/application/save-expense";
import { readGroup } from "@/groups/application/read-group";
import { newEditIntent } from "@/ledger/application/write-intent";
import { guestsOf } from "@/ledger/domain/ledger-views";
import { transfersFromBalances } from "@/ledger/domain/transfers";
import type * as Announcements from "@/notifications/application/announce-event";
import { finalizeRoom, readRoomFinalizationRoutes } from "@/rooms/application/finalize-room";
import { loadRoomGroup } from "@/rooms/application/load-room-group";
import { roomGuestsOf } from "@/rooms/domain/room-guests";
import { receiveFromGuest } from "@/settlements/application/receive-from-guest";
import { agreedCorrections, guestRefunds } from "@/settlements/domain/guest-refund";
import type { Database } from "@/shared/backend/database";
import type * as Backend from "@/shared/backend/rpc";
import { startNewSession } from "@/shared/backend/session";
import { useAppStore } from "@/store/app-store";
import type { E2eeActor } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, payment, splitExpense } from "@/test/e2ee-actor-fixtures";
import { anonymousVisitor, closedActorRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue, actorRpcVoid } from "@/test/e2ee-actor-rpc";
import { browserSession, enterBrowserAs } from "@/test/e2ee-browser";
import { createE2eeActor, createTestUsers, type TestUser } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { assertLedgerInvariants } from "@/test/ledger-invariants";

const browser = vi.hoisted((): { client: SupabaseClient<Database> | null } => ({ client: null }));

vi.mock("@/shared/backend/rpc", async (importOriginal) => {
  const original = await importOriginal<typeof Backend>();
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
  ...(await importOriginal<typeof Announcements>()),
  notify: vi.fn(),
}));

/** The app itself runs as this person. Everybody else is an actor with their own keys. */
async function openAppAs(user: TestUser): Promise<E2eeActor> {
  const items = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: {
      get length() {
        return items.size;
      },
      clear: () => items.clear(),
      getItem: (key: string) => items.get(key) ?? null,
      key: (index: number) => [...items.keys()][index] ?? null,
      removeItem: (key: string) => {
        items.delete(key);
      },
      setItem: (key: string, value: string) => {
        items.set(key, value);
      },
    } satisfies Storage,
    location: new URL("http://localhost:3100"),
  });
  startNewSession();
  browser.client = await browserSession(user);
  const actor = await createE2eeActor(user);
  await enterBrowserAs(actor);
  return actor;
}

afterEach(() => vi.unstubAllGlobals());

describe.skipIf(!isIntegrationTestReady)("a trip with somebody who has no account", () => {
  it("keeps João as one person, from his first bill to his own account", async () => {
    const [marinaUser, caioUser, joaoUser] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: marinaUser, accepted: [caioUser] });
    const marina = await openAppAs(marinaUser);
    const caio = await createE2eeActor(caioUser);
    const joao = { guestId: crypto.randomUUID(), displayName: "João" };
    const netOf = async (personId: string, people = [marina, caio]) =>
      (await expectActorsAgree(people, groupId)).balances.find(({ participantId }) => participantId === personId)
        ?.netCents ?? 0;

    const house = splitExpense(groupId, [marina.userId, caio.userId, joao], [3_000, 3_000, 3_000]);
    await marina.createExpense(house);
    await caio.createExpense(splitExpense(groupId, [caio.userId, marina.userId, joao], [2_000, 2_000, 2_000]));
    const link = await (
      await prepareActorClaim(marina, {
        groupId,
        guestId: joao.guestId,
        versionNo: 1,
        epoch: 1,
        preview: { displayName: "João", expenseTitle: "Casa", shareCents: 3_000 },
      })
    ).send();
    expect(await netOf(joao.guestId)).toBe(-5_000);

    // At the bar he types his name his own way, next to somebody nobody knows yet.
    const room = await closedActorRoom(marina, {
      hostName: marinaUser.name,
      groupTarget: { kind: "existing", groupId },
      accounts: [],
      guests: ["joao", "Léo"],
      anon: anonymousVisitor(),
    });
    // The room is reviewed on a page of its own, which starts without the keys of the groups.
    startNewSession();
    await loadRoomGroup(groupId);
    const { participants } = room.view.room;
    const inRoom = {
      participants,
      routes: await readRoomFinalizationRoutes(room.roomId, room.view.room.revision),
      group: useAppStore.getState().groups[groupId],
    };
    const [him] = roomGuestsOf(inRoom, new Map());
    expect(him).toMatchObject({ newName: "joao 2", place: { kind: "new" } });
    const picks = new Map([[him.participantId, { guestId: joao.guestId, claimed: false }]]);
    const guests = roomGuestsOf(inRoom, picks);
    expect(guests.map(({ place }) => place)).toMatchObject([
      { kind: "known", guest: { id: joao.guestId } },
      { kind: "new" },
    ]);
    const { payload } = await marina.prepareRoomFinalize({
      view: room.view,
      roomKey: room.roomKey,
      payers: [{ participantIndex: 0, amountCents: 6_000 }],
    });
    await finalizeRoom({
      roomId: room.roomId,
      expectedRevision: room.view.room.revision,
      payload,
      knownGuests: new Map(
        guests.flatMap(({ participantId, place }) =>
          place.kind === "known" ? [[participantId, { ...place.guest, claimed: false }]] : [],
        ),
      ),
    });
    expect(
      guestsOf(await marina.sync(groupId))
        .map(({ displayName }) => displayName)
        .sort(),
    ).toEqual(["João", "Léo"]);
    expect(await netOf(joao.guestId)).toBe(-7_000);

    // He pays it all to Marina. Then the house gets cheaper, and part of the money has to go back.
    await readGroup(groupId);
    await receiveFromGuest({
      groupId,
      guestId: joao.guestId,
      creditorId: marina.userId,
      amountCents: 7_000,
      allowOverpay: true,
    });
    await readGroup(groupId);
    const lowered = { expenseId: house.expenseId, shares: new Map([[joao.guestId, 1_000]]) };
    const refunds = guestRefunds(useAppStore.getState().groups[groupId], marina.userId, lowered);
    expect(refunds).toMatchObject([
      { guestId: joao.guestId, paidCents: 7_000, refundCents: 2_000, correction: { keptCents: 5_000 } },
    ]);
    const cheaper = {
      groupId,
      expenseId: house.expenseId,
      expectedVersionNo: 1,
      header: { ...house.header, totalCents: 7_000 },
      payload: {
        ...house.payload,
        shares: [3_000, 3_000, 1_000],
        payers: [{ participantIndex: 0, amountCents: 7_000 }],
      },
    };
    await expect(editExpense(newEditIntent(cheaper))).rejects.toMatchObject({ code: "guest_would_be_owed" });
    await editExpense(newEditIntent({ ...cheaper, corrections: agreedCorrections(refunds, marina.userId, lowered) }));
    expect(await netOf(joao.guestId)).toBe(0);
    await assertLedgerInvariants([marina, caio], groupId);

    // The link from the first day still works, and takes everything that is his to his account.
    const person = await createE2eeActor(joaoUser);
    await person.claimGuest(link);
    const people = [marina, caio, person];
    expect(await netOf(person.userId, people)).toBe(0);

    // From here on he is anybody: he says he paid for Marina's house, and is owed for it.
    const accounts = [marina.userId, caio.userId, person.userId].map((userId) => ({ kind: "user" as const, userId }));
    await person.editExpense({
      ...house,
      expectedVersionNo: 2,
      header: { ...house.header, totalCents: 7_000 },
      payload: {
        ...house.payload,
        participants: accounts,
        shares: [3_000, 3_000, 1_000],
        payers: [{ participantIndex: 2, amountCents: 7_000 }],
      },
    });
    expect(await netOf(person.userId, people)).toBe(7_000);

    // Paying what the app suggests leaves nobody owing. Léo still has no account, so whoever he pays records it.
    const actors = new Map(people.map((actor) => [actor.userId, actor]));
    const { balances } = await expectActorsAgree(people, groupId);
    for (const { fromKind, fromId, toId, amountCents } of transfersFromBalances(balances)) {
      const author = actors.get(fromKind === "guest" ? toId : fromId);
      await author?.recordSettlement(payment({ groupId, fromKind, fromId, toUserId: toId, amountCents }));
    }
    expect((await expectActorsAgree(people, groupId)).balances).toEqual([]);
  });
});
