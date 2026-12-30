import "fake-indexeddb/auto";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ExpenseDetail } from "@/expenses/ui/detail/expense-detail";
import { useKeyStore } from "@/keys/application/keys-store";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { saveEpochKey } from "@/keys/infrastructure/epoch-key-storage";
import { wipeKeystore } from "@/keys/infrastructure/key-database";
import { loadAccount, saveAccountBundle } from "@/keys/infrastructure/key-storage";
import { accountBundleBytes } from "@/keys/infrastructure/labels";
import type { Me } from "@/people/domain/person";
import { resetRoomRuntime } from "@/rooms/application/reset-rooms";
import type { AssignmentBillBreakdown } from "@/rooms/domain/room";
import { sealRoomBill } from "@/rooms/infrastructure/room-bill-format";
import { writeCredentials } from "@/rooms/infrastructure/room-credentials";
import { sealRoomGroupKey } from "@/rooms/infrastructure/room-key";
import { sealCreateRoomDraft } from "@/rooms/infrastructure/room-write-args";
import { startNewSession } from "@/shared/backend/session";
import { toPgBytea } from "@/shared/kernel/bytes";
import { useAppStore } from "@/store/app-store";
import { makeExpenseDetail, makeUserParticipant } from "@/test/fixtures";
import { keyRow, makeKeys, signedProofRow, VENDOR_SEED } from "@/test/keys-test-fixtures";
import { RoomPageClient } from "./room-page-client";

const ROOM_ID = "63452093-8634-4520-9386-345209386345";
const GROUP_ID = "63452093-8634-4520-9386-3452093863a1";
const NALVA_ID = "63452093-8634-4520-9386-3452093863b1";
const SEVERINO_ID = "63452093-8634-4520-9386-3452093863b2";
const SEVERINO_SEAT = "63452093-8634-4520-9386-3452093863c1";
const NALVA_SEAT = "63452093-8634-4520-9386-3452093863c2";
const ROOM_KEY = new Uint8Array(32).fill(63);
const EPOCH_KEY = new Uint8Array(32).fill(45);
const TOKEN_FROM_THAT_NIGHT = `armm1_${"N".repeat(43)}`;
const WITHIN = { timeout: 5_000 };

const nalva = { id: NALVA_ID, handle: "nalva", name: "Nalva Teles", avatarUrl: null, isBot: false };
const nalvasAccount: Me = { ...nalva, email: "nalva@example.com", onboarded: true, notificationPreferences: {} };
const severino = { id: SEVERINO_ID, handle: "severino", name: "Severino Brito", avatarUrl: null, isBot: false };

const nothing: () => unknown = () => null;
const server = {
  nalvaIsInTheRoom: true,
  seatToken: "",
  answersToLose: 0,
  held: Promise.resolve(),
  entries: 0,
  view: nothing,
  roomKey: nothing,
  keyring: nothing,
  directory: nothing,
  completion: nothing,
};

const router = vi.hoisted(() => ({
  push: vi.fn<(path: string) => void>(),
  back: vi.fn(),
  replace: vi.fn(),
  prefetch: vi.fn(),
}));
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));

function accept(data: unknown) {
  return { data, error: null, status: 200 };
}

function refuse(message: string) {
  return { data: null, error: { message }, status: 400 };
}

async function answer(name: string, args: Record<string, unknown>) {
  switch (name) {
    case "get_ledger_expense_context":
      return Promise.withResolvers<never>().promise;
    case "get_assignment_room":
      if (!args.p_member_token) return refuse("not_a_member");
      return args.p_member_token === server.seatToken ? accept(server.view()) : refuse("invalid_token");
    case "refresh_assignment_room_member":
      return args.p_member_token === server.seatToken ? accept(server.view()) : refuse("invalid_token");
    case "get_assignment_room_key":
      return server.nalvaIsInTheRoom ? accept(server.roomKey()) : refuse("room_closed");
    case "enter_group_assignment_room":
      server.entries += 1;
      await server.held;
      if (server.answersToLose > 0) {
        server.answersToLose -= 1;
        return { data: null, error: { message: "TypeError: Failed to fetch" }, status: 0 };
      }
      server.seatToken = String(args.p_member_token);
      return accept(server.view());
    case "get_assignment_room_ledger_completion":
      return args.p_member_token === server.seatToken ? accept(server.completion()) : refuse("invalid_token");
    case "get_group_keyring_state":
      return accept(server.keyring());
    case "get_account_keys":
      return accept(server.directory());
    default:
      throw new Error(`unexpected rpc ${name}`);
  }
}

function openChannel() {
  const channel = {
    on: () => channel,
    subscribe: (report: (status: string) => void) => {
      queueMicrotask(() => report("SUBSCRIBED"));
      return channel;
    },
  };
  return channel;
}

vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("react-hot-toast", () => ({ default: toast }));
vi.mock("@supabase/ssr", () => ({
  createBrowserClient: () => ({
    rpc: (name: string, args: Record<string, unknown>) => {
      const reply = answer(name, args);
      return Object.assign(reply, { abortSignal: () => reply });
    },
    channel: openChannel,
    removeChannel: () => Promise.resolve("ok"),
    realtime: { isDisconnecting: () => false },
    auth: {
      getSession: () => Promise.resolve({ data: { session: { user: { id: NALVA_ID } } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
    },
  }),
}));

const BILL: AssignmentBillBreakdown = {
  status: "active",
  versionNo: 1,
  title: "Quiosque do Nenê",
  occurredOn: "2026-11-14",
  items: [
    { description: "Casquinha de siri", quantityMilliunits: 1_000, unitPriceCents: 6_345, totalPriceCents: 6_345 },
    { description: "Batida de coco", quantityMilliunits: 1_000, unitPriceCents: 2_093, totalPriceCents: 2_093 },
  ],
  itemAssignments: [
    { itemIndex: 0, participantIndex: 1, amountCents: 6_345 },
    { itemIndex: 1, participantIndex: 0, amountCents: 2_093 },
  ],
  participants: [
    { participantIndex: 0, displayName: "Severino Brito", avatarUrl: null, isGuest: false, erased: false },
    { participantIndex: 1, displayName: "Nalva Teles", avatarUrl: null, isGuest: false, erased: false },
  ],
  shares: [2_093, 6_345],
  payers: [{ participantIndex: 0, amountCents: 8_438 }],
  totalCents: 8_438,
  serviceFeeBasisPoints: 0,
  fixedFeeCents: 0,
  discountCents: 0,
};

async function recordTheRoom() {
  const draft = await sealCreateRoomDraft(
    {
      groupTarget: { kind: "existing", groupId: GROUP_ID },
      header: {
        title: BILL.title,
        occurredOn: BILL.occurredOn,
        serviceFeeBasisPoints: 0,
        fixedFeeCents: 0,
        discountCents: 0,
      },
      items: BILL.items.map((item) => ({ ...item, splitMode: "shared" as const })),
      participants: [
        { id: SEVERINO_SEAT, displayName: severino.name, userId: SEVERINO_ID },
        { id: NALVA_SEAT, displayName: nalva.name, userId: NALVA_ID },
      ],
    },
    ROOM_ID,
    ROOM_KEY,
  );
  const [casquinha, batida] = draft.items;
  server.view = () => ({
    role: "participant",
    room: {
      id: ROOM_ID,
      revision: 6,
      status: "finalized",
      headerCt: toPgBytea(draft.headerCt),
      summaryCt: toPgBytea(draft.summaryCt),
      selfParticipantId: NALVA_SEAT,
      items: draft.items.map(({ id, ct }, ordinal) => ({
        id,
        ordinal,
        revision: 2,
        quantityMilliunits: 1_000,
        ct: toPgBytea(ct),
        splitMode: "shared",
      })),
      participants: draft.people.map(({ id, ct }, ordinal) => ({
        id,
        ordinal,
        isGuest: false,
        removed: false,
        erased: false,
        done: false,
        personCt: toPgBytea(ct),
      })),
      claims: [
        { itemId: casquinha.id, participantId: NALVA_SEAT, ticks: 120_000 },
        { itemId: batida.id, participantId: SEVERINO_SEAT, ticks: 120_000 },
      ],
      topic: `assignment:${ROOM_ID}:one`,
    },
  });
  const roomKeyCt = await sealRoomGroupKey({
    roomId: ROOM_ID,
    groupId: GROUP_ID,
    epoch: 1,
    roomKey: ROOM_KEY,
    epochKey: await importAeadKey(EPOCH_KEY),
  });
  server.roomKey = () => ({ kind: "group", groupId: GROUP_ID, epoch: 1, ct: toPgBytea(roomKeyCt) });
  const billCt = await sealRoomBill({
    roomId: ROOM_ID,
    key: await importAeadKey(ROOM_KEY),
    bill: BILL,
    participantIndexes: [
      { roomParticipantId: SEVERINO_SEAT, index: 0 },
      { roomParticipantId: NALVA_SEAT, index: 1 },
    ],
  });
  server.completion = () => ({
    roomId: ROOM_ID,
    versionNo: 1,
    lifecycle: "active",
    billCt: toPgBytea(billCt),
    action: { kind: "view_expense", expenseId: ROOM_ID, groupId: GROUP_ID },
  });
}

async function unlockNalvasPhone() {
  await wipeKeystore(NALVA_ID);
  const keys = await makeKeys();
  await saveAccountBundle({
    userId: NALVA_ID,
    generation: 1,
    bundle: accountBundleBytes(NALVA_ID, 1, keys.identity.privatePkcs8, keys.encryption.privatePkcs8, VENDOR_SEED),
  });
  useKeyStore.getState().reset();
  useKeyStore.getState().setUserId(NALVA_ID);
  useKeyStore.getState().setAccount(await loadAccount(NALVA_ID));
  useKeyStore.getState().setStatus("ready");
  await saveEpochKey({ ownerId: NALVA_ID, groupId: GROUP_ID, epoch: 1, raw: EPOCH_KEY });
  const proof = await signedProofRow(keys, { groupId: GROUP_ID, epoch: 1, creatorId: NALVA_ID, raw: EPOCH_KEY });
  server.keyring = () => ({
    currentEpoch: 1,
    rotationRequiredAt: null,
    members: [],
    pending: [],
    myWraps: [],
    epochs: [proof],
  });
  server.directory = () => [keyRow({ userId: NALVA_ID, generation: 1, keys })];
}

function showTheBill() {
  const detail = makeExpenseDetail({
    expense: { id: ROOM_ID, groupId: GROUP_ID, creatorId: SEVERINO_ID, occurredOn: BILL.occurredOn },
    current: {
      authorId: SEVERINO_ID,
      occurredOn: BILL.occurredOn,
      title: BILL.title,
      totalCents: 8_438,
      serviceFeeBasisPoints: 0,
      payload: {
        items: BILL.items,
        participants: [
          { kind: "user", userId: SEVERINO_ID },
          { kind: "user", userId: NALVA_ID },
        ],
        shares: BILL.shares,
        payers: BILL.payers,
        itemAssignments: BILL.itemAssignments,
      },
    },
    participants: [makeUserParticipant(0, 2_093, 8_438, severino), makeUserParticipant(1, 6_345, 0, nalva)],
  });
  useAppStore.setState({
    hydrated: true,
    me: nalvasAccount,
    expenseDetails: { [ROOM_ID]: { ...detail, group: { id: GROUP_ID, name: "Praia do Futuro", kind: "group" } } },
    assignmentRoomsByExpenseId: { [ROOM_ID]: { id: ROOM_ID, hostUserId: SEVERINO_ID } },
  });
  return render(<ExpenseDetail expenseId={ROOM_ID} onDelete={vi.fn()} />);
}

async function tapVerSala(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: "Mais opções" }));
  await user.click(await screen.findByRole("button", { name: "Ver sala" }));
}

async function followTheApp() {
  await vi.waitFor(() => expect(router.push).toHaveBeenCalledTimes(1), WITHIN);
  const [path] = router.push.mock.calls[0];
  expect(path).toBe(`/room/${ROOM_ID}`);
  cleanup();
  resetRoomRuntime();
  window.history.replaceState(null, "", path);
  render(<RoomPageClient roomId={ROOM_ID} />);
}

async function expectTheFinishedRoom() {
  await vi.waitFor(
    () => expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Severino encerrou a sala"),
    WITHIN,
  );
  expect(screen.getByRole("region", { name: "Sua parte" })).toHaveTextContent(/R\$\s63,45/);
}

describe("Ver sala, for someone who took part in a room opened in their group", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    localStorage.clear();
    startNewSession();
    resetRoomRuntime();
    useAppStore.getState().reset();
    Object.assign(server, {
      nalvaIsInTheRoom: true,
      seatToken: TOKEN_FROM_THAT_NIGHT,
      answersToLose: 0,
      held: Promise.resolve(),
      entries: 0,
    });
    await Promise.all([recordTheRoom(), unlockNalvasPhone()]);
  });

  it("opens the room on a phone that was not used in it", async () => {
    const user = userEvent.setup();
    showTheBill();

    await tapVerSala(user);

    await followTheApp();
    await expectTheFinishedRoom();
  });

  it("opens the room after this phone's access to it ran out", async () => {
    writeCredentials(ROOM_ID, { memberToken: TOKEN_FROM_THAT_NIGHT });
    server.seatToken = "";
    const user = userEvent.setup();
    showTheBill();

    await tapVerSala(user);

    await followTheApp();
    await expectTheFinishedRoom();
  });

  it("keeps the access this phone already has", async () => {
    writeCredentials(ROOM_ID, { memberToken: TOKEN_FROM_THAT_NIGHT });
    const user = userEvent.setup();
    showTheBill();

    await tapVerSala(user);

    await followTheApp();
    await expectTheFinishedRoom();
    expect(server.entries).toBe(0);
    expect(server.seatToken).toBe(TOKEN_FROM_THAT_NIGHT);
  });

  it("shows the wait, stays on the bill when the answer is lost, and opens on the next tap", async () => {
    const answered = Promise.withResolvers<void>();
    Object.assign(server, { answersToLose: 1, held: answered.promise });
    const user = userEvent.setup();
    showTheBill();

    await tapVerSala(user);
    expect(await screen.findByRole("button", { name: "Abrindo…" })).toBeDisabled();
    expect(router.push).not.toHaveBeenCalled();

    answered.resolve();
    await vi.waitFor(
      () => expect(toast.error.mock.calls).toEqual([["Não deu para falar com o servidor. Tente de novo."]]),
      WITHIN,
    );
    expect(router.push).not.toHaveBeenCalled();

    await user.click(await screen.findByRole("button", { name: "Ver sala" }));
    await followTheApp();
    await expectTheFinishedRoom();
  });

  it("does not pull someone back who left the bill while the room was opening", async () => {
    const answered = Promise.withResolvers<void>();
    server.held = answered.promise;
    const user = userEvent.setup();
    const { unmount } = showTheBill();
    await tapVerSala(user);
    await vi.waitFor(() => expect(server.entries).toBe(1), WITHIN);

    unmount();
    answered.resolve();

    await vi.waitFor(() => expect(useAppStore.getState().assignmentRoomAccess[ROOM_ID]).toBe("joined"), WITHIN);
    expect(router.push).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("stays on the bill when the menu is closed while the room was opening", async () => {
    const answered = Promise.withResolvers<void>();
    server.held = answered.promise;
    const user = userEvent.setup();
    showTheBill();
    await tapVerSala(user);
    await vi.waitFor(() => expect(server.entries).toBe(1), WITHIN);

    await user.keyboard("{Escape}");
    await vi.waitFor(() => expect(screen.queryByText("Opções da conta")).not.toBeInTheDocument(), WITHIN);
    answered.resolve();

    await vi.waitFor(() => expect(useAppStore.getState().assignmentRoomAccess[ROOM_ID]).toBe("joined"), WITHIN);
    expect(router.push).not.toHaveBeenCalled();
    await tapVerSala(user);
    await followTheApp();
    await expectTheFinishedRoom();
    expect(server.entries).toBe(1);
  });

  it("tells a group member who was not in the room why it does not open", async () => {
    server.nalvaIsInTheRoom = false;
    const user = userEvent.setup();
    showTheBill();

    await tapVerSala(user);

    await vi.waitFor(() => expect(toast.error.mock.calls).toEqual([["A escolha de itens já foi encerrada."]]), WITHIN);
    expect(router.push).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Ver sala" })).toBeEnabled();
  });
});
