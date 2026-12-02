import "fake-indexeddb/auto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildAssignmentRoomUrl } from "@/lib/assignment-room-qr";
import { ROOM_TICKS_PER_UNIT } from "@/lib/assignment-room-money";
import { decodeAssignmentRoomView } from "@/lib/ledger/decode-assignment-room";
import { toBase64Url } from "@/lib/e2ee/bytes";
import { randomBytes } from "@/lib/e2ee/hash";
import type * as Client from "@/lib/sync/client";
import type * as MutationOutcome from "@/lib/sync/mutation-outcome";
import {
  captureAssignmentRoomLink, claimRoomLedgerGuest, closeAssignmentRoom, createAssignmentRoom, finalizeAssignmentRoom,
  getAssignmentRoomJoinToken, joinAssignmentRoom, refreshRoomLedgerCompletion, rotateAssignmentRoomJoin, setAssignmentRoomItemClaims,
} from "@/lib/sync/encrypted-assignment-rooms";
import { deleteExpense, editExpense, restoreExpense } from "@/lib/sync/encrypted-expense-mutations";
import { syncGroupLedger } from "@/lib/sync/ledger-read";
import { useAssignmentRoomStore } from "@/stores/assignment-room-store";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { actorRpcValue, actorRpcVoid } from "@/test/e2ee-actor-rpc";
import { browserSession, enterBrowserAs } from "@/test/e2ee-browser";
import { acceptInvitation, createE2eeActor, createTestUsers, expectRpcError, type TestUser } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { Database } from "@/types/database";
import type { AssignmentGroupTarget } from "@/types/assignment-room";

const browser = vi.hoisted((): { auth: number; client: SupabaseClient<Database> | null } => ({ auth: 0, client: null }));

vi.mock("@/lib/sync/client", async (importOriginal) => {
  const original = await importOriginal<typeof Client>();
  const client = () => {
    if (!browser.client) throw new Error("No browser session");
    return browser.client;
  };
  return { ...original, getAuthGeneration: () => browser.auth, getSupabase: client,
    rpc: (async (name, args, decode) => actorRpcValue(await client().rpc(name, args), decode)) as typeof original.rpc,
    rpcVoid: (async (name, args) => actorRpcVoid(await client().rpc(name, args))) as typeof original.rpcVoid };
});

vi.mock("@/lib/sync/mutation-outcome", async (importOriginal) => ({
  ...await importOriginal<typeof MutationOutcome>(), notify: vi.fn(),
}));

function openBrowser() {
  let location = new URL("http://localhost:3100");
  const items = new Map<string, string>();
  const localStorage: Storage = {
    get length() { return items.size; },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => { items.delete(key); },
    setItem: (key, value) => { items.set(key, value); },
  };
  const window = {
    localStorage, get location() { return location; },
    history: { state: null, replaceState: (_state: unknown, _title: string, url: string) => { location = new URL(url, location); } },
  };
  vi.stubGlobal("window", window);
  return window;
}

async function signIn(user: TestUser) {
  browser.auth++;
  browser.client = await browserSession(user);
  useAssignmentRoomStore.getState().reset();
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
    const groupTarget: AssignmentGroupTarget = kind === "new" ? { kind, name: "Viagem" }
      : { kind, groupId: await createKeyedGroup({ owner: ana, accepted: [bruno] }) };
    const host = await signIn(ana);
    const draft = await createAssignmentRoom({ groupTarget,
      header: { title: "Pizza", occurredOn: "2026-11-27", serviceFeeBasisPoints: 0, fixedFeeCents: 2 },
      items: [{ description: "Pizza", quantityMilliunits: 1_000, unitPriceCents: 6_000, totalPriceCents: 6_000 }],
      participants: [{ id: crypto.randomUUID(), displayName: ana.name, userId: ana.id }],
    });
    const roomId = draft.room.id;
    hostWindow.localStorage.clear();
    await rotateAssignmentRoomJoin(roomId);
    const fragment = getAssignmentRoomJoinToken(roomId);
    if (!fragment) throw new Error("No room invite");
    const guestWindow = openBrowser();
    const anon = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
      { auth: { persistSession: false, autoRefreshToken: false } });
    browser.client = anon;
    guestWindow.history.replaceState(null, "", buildAssignmentRoomUrl(roomId, fragment));
    const joinToken = captureAssignmentRoomLink(roomId);
    if (!joinToken) throw new Error("Room link not captured");
    expect(guestWindow.location.hash).toBe("");
    expect(captureAssignmentRoomLink(roomId)).toBe(joinToken);
    await expect(joinAssignmentRoom({ roomId, joinToken, displayName: "x".repeat(81) })).rejects.toMatchObject({ code: "invalid_argument" });
    const guest = await joinAssignmentRoom({ roomId, joinToken, displayName: "Dani" });
    const memberToken = `armm1_${toBase64Url(randomBytes(32))}`;
    const accountView = actorRpcValue(await member.client.rpc("join_assignment_room", {
      p_room_id: roomId, p_join_token: joinToken, p_member_token: memberToken, p_display_name: "",
    }), decodeAssignmentRoomView);
    vi.stubGlobal("window", hostWindow);
    await signIn(ana);
    const [item] = draft.room.items;
    const claimed = await setAssignmentRoomItemClaims({ roomId, itemId: item.id, expectedItemRevision: item.revision,
      shares: [draft, guest, accountView].map(({ room }) => ({ participantId: room.selfParticipantId, ticks: ROOM_TICKS_PER_UNIT / 3 })),
    });
    const closed = await closeAssignmentRoom({ roomId, expectedRevision: claimed.room.revision });
    if (closed.role !== "host") throw new Error("No host view");
    const planned = await host.prepareRoomFinalize({ view: closed, roomKey: await host.openRoomKey(roomId),
      payers: [{ participantIndex: 2, amountCents: 6_002 }] });
    const input = { roomId, expectedRevision: closed.room.revision, payload: { ...planned.payload,
      payers: [{ participantIndex: 2, amountCents: 6_002 }] } };
    hostWindow.localStorage.clear();
    hostWindow.history.replaceState(null, "", `/room/${roomId}#${joinToken}~${toBase64Url(randomBytes(32))}`);
    captureAssignmentRoomLink(roomId);
    const { ack } = await finalizeAssignmentRoom(input);
    const groupId = ack.groupId;
    expect(ack).toMatchObject({ expenseId: roomId, versionNo: 1 });
    expect((await finalizeAssignmentRoom(input)).ack).toEqual({ ...ack, eventId: null });
    expect(await expectRpcError(anon.rpc("get_assignment_room_initial_bill", { p_room_id: roomId }))).toMatch(/permission denied/i);
    expect(await expectRpcError(member.client.rpc("get_assignment_room_initial_bill", { p_room_id: roomId }))).toBe("room_host_required");
    if (kind === "new") await acceptInvitation(bruno, groupId);
    vi.stubGlobal("window", guestWindow);
    browser.auth++;
    browser.client = anon;
    useAssignmentRoomStore.getState().reset();
    const completion = await refreshRoomLedgerCompletion(roomId);
    expect(completion).toMatchObject({ action: { kind: "sign_in" }, selfParticipantIndex: 2, bill: planned.bill });
    const claimant = await signIn(carla);
    expect(await claimRoomLedgerGuest(roomId)).toMatchObject({ groupId, expenseId: roomId });
    expect((await syncGroupLedger(groupId)).blockedAtSeq).toBeNull();
    expect((await refreshRoomLedgerCompletion(roomId)).action).toMatchObject({ kind: "view_expense", groupId });
    await expectActorsAgree([host, member, claimant], groupId);

    vi.stubGlobal("window", hostWindow);
    await signIn(ana);
    const first = (await host.history(roomId)).versions[0].money;
    if (!first) throw new Error("No opened expense");
    await editExpense({ expenseId: roomId, expectedVersionNo: 1, header: { ...planned.header, title: "Pizza e amigos" },
      payload: { ...planned.payload, participants: first.participants } });
    expect((await refreshRoomLedgerCompletion(roomId)).bill).toMatchObject({ versionNo: 2, title: "Pizza e amigos" });
    await deleteExpense(roomId);
    expect(await refreshRoomLedgerCompletion(roomId)).toMatchObject({ selfParticipantIndex: null,
      bill: { status: "deleted", versionNo: 3, participants: [], shares: [], totalCents: 0 } });
    await restoreExpense(roomId);
    vi.stubGlobal("window", guestWindow);
    browser.client = anon;
    const restored = await refreshRoomLedgerCompletion(roomId);
    expect(restored).toMatchObject({ selfParticipantIndex: 2, bill: { ...planned.bill, title: "Pizza e amigos", versionNo: 4 } });
    expect((await expectActorsAgree([host, member, claimant], groupId)).expenses[0].versionNo).toBe(4);
  });
});
