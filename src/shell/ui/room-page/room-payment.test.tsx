import "fake-indexeddb/auto";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createClient } from "@supabase/supabase-js";
import { beforeEach, expect, it, vi } from "vitest";
import { useKeyStore } from "@/keys/application/keys-store";
import { wipeKeystore } from "@/keys/infrastructure/key-database";
import { loadAccount, saveAccountBundle } from "@/keys/infrastructure/key-storage";
import { hpkeSeal } from "@/keys/infrastructure/key-wrapping";
import { accountBundleBytes, KEYRING_WRAP_INFO, keyringWrapAad } from "@/keys/infrastructure/labels";
import type { ExpenseDetail, Participant } from "@/ledger/domain/expense-record";
import { startNewSession } from "@/shared/backend/session";
import { toPgBytea, utf8 } from "@/shared/kernel/bytes";
import { useAppStore } from "@/store/app-store";
import { expenseReadKey } from "@/store/read-keys";
import { G1, keyRow, makeKeys, ME, OTHER, signedProofRow, VENDOR_SEED } from "@/test/keys-test-fixtures";
import { RealtimeServer } from "@/test/realtime-server";
import { balance, me, member, namedMember, readyReads, snapshot } from "@/test/store-fixtures";
import { RoomPayment } from "./room-payment";

const TOPIC = `realtime:group:${G1}`;
const PAY = { name: /^Pagar R\$\s42,00 pra Caio$/ };
const NOT_HERE_YET = "As chaves deste grupo ainda não chegaram.";

const realtime = new RealtimeServer();
const server = {
  keyringReads: 0,
  limited: false,
  wraps: [] as unknown[],
  epochs: [] as unknown[],
  directory: [] as unknown[],
};
const mocks = vi.hoisted(() => ({ loadExpense: vi.fn(), loadGroup: vi.fn() }));

vi.mock("@/expenses/application/load-expenses", () => ({ loadExpense: mocks.loadExpense }));
vi.mock("@/groups/application/load-group", () => ({ loadGroup: mocks.loadGroup }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn(), push: vi.fn() }) }));

function answer(name: string) {
  const reply = (data: unknown) => ({ data, error: null, status: 200 });
  if (name === "get_my_keyring_state") {
    server.keyringReads += 1;
    const groups = [{ groupId: G1, currentEpoch: 1, rotationRequiredAt: null }];
    return reply({ groups, wraps: server.wraps, pending: [], epochs: server.epochs });
  }
  if (name === "get_account_keys") {
    if (server.limited) return { data: null, error: { message: "keys_rate_limited", code: "P0001" }, status: 400 };
    return reply(server.directory);
  }
  return reply(null);
}

vi.mock("@supabase/ssr", () => ({
  createBrowserClient: () => {
    const client = createClient("http://localhost:54321", "test-anon-key", {
      accessToken: async () => "session-token",
      realtime: { transport: realtime.transport },
    });
    return {
      rpc: (name: string) => {
        const reply = Promise.resolve().then(() => answer(name));
        return Object.assign(reply, { abortSignal: () => reply });
      },
      channel: client.channel.bind(client),
      removeChannel: client.removeChannel.bind(client),
      realtime: client.realtime,
      auth: { getSession: async () => ({ data: { session: { user: { id: ME } } }, error: null }) },
    };
  },
}));

function person(participantIndex: number, id: string, name: string, paidCents: number): Participant {
  const user = { id, handle: `${id}-handle`, name, avatarUrl: null, isBot: false };
  return { participantIndex, kind: "user", paidCents, shareCents: 4200, user, guest: null };
}

const detail: ExpenseDetail = {
  expense: {
    id: "exp-1",
    groupId: G1,
    creatorId: "caio",
    status: "active",
    currentVersionNo: 1,
    lastRecordedVersionNo: 1,
    occurredOn: "2026-09-19",
    createdAt: "2026-09-19T12:00:00Z",
    deletedAt: null,
    deletedBy: null,
  },
  current: {
    expenseId: "exp-1",
    versionNo: 1,
    authorId: "caio",
    createdAt: "2026-09-19T12:00:00Z",
    payload: { items: [], participants: [], shares: [], payers: [], itemAssignments: null },
    changeSummary: null,
    occurredOn: "2026-09-19",
    title: "Bar da esquina",
    merchantName: null,
    expenseType: "single_amount",
    totalCents: 8400,
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    discountCents: 0,
  },
  versions: [],
  participants: [person(0, me.id, me.name, 0), person(1, "caio", "Caio Lima", 8400)],
  group: { id: G1, name: "Viagem", kind: "group" },
};

async function sealedCopyFrom(creatorId: string) {
  const mine = await makeKeys();
  const creator = creatorId === ME ? mine : await makeKeys();
  const raw = utf8("0123456789abcdef0123456789abcdef");
  const bundle = accountBundleBytes(ME, 1, mine.identity.privatePkcs8, mine.encryption.privatePkcs8, VENDOR_SEED);
  await saveAccountBundle({ userId: ME, generation: 1, bundle });
  const account = await loadAccount(ME);
  if (account === null) throw new Error("the test account did not load");
  useKeyStore.getState().setAccount(account);
  server.epochs = [await signedProofRow(creator, { groupId: G1, epoch: 1, creatorId, raw })];
  server.directory = [keyRow({ userId: creatorId, generation: 1, keys: creator })];
  const sealed = await hpkeSeal({
    recipientPublicRaw: mine.encryption.publicRaw,
    info: utf8(KEYRING_WRAP_INFO),
    aad: keyringWrapAad(G1, 1, ME, 1),
    plaintext: raw,
  });
  return { groupId: G1, epoch: 1, sealed: toPgBytea(sealed) };
}

beforeEach(async () => {
  vi.clearAllMocks();
  startNewSession();
  useKeyStore.getState().reset();
  await wipeKeystore(ME);
  Object.assign(server, { keyringReads: 0, limited: false, wraps: [], epochs: [], directory: [] });
  mocks.loadExpense.mockResolvedValue(undefined);
  mocks.loadGroup.mockResolvedValue(undefined);
  useAppStore.getState().reset();
  useAppStore.setState({
    me,
    expenseDetails: { "exp-1": detail },
    groups: {
      [G1]: snapshot(G1, {
        members: [member(me.id, "accepted"), namedMember("caio", "accepted", "Caio Lima")],
        balances: [balance(me.id, -4200), balance("caio", 4200)],
      }),
    },
    groupOrder: [G1],
    ledgerRead: readyReads(G1),
  });
});

it("offers another try while the group's key has no copy for this phone", async () => {
  const copy = await sealedCopyFrom(ME);
  render(<RoomPayment expenseId="exp-1" groupId={G1} versionNo={1} />);

  expect(await screen.findByRole("alert")).toHaveTextContent(NOT_HERE_YET);
  expect(mocks.loadExpense).not.toHaveBeenCalled();
  await waitFor(() => expect(server.keyringReads).toBe(2));
  server.wraps = [copy];
  fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));

  expect(await screen.findByRole("button", PAY)).toBeInTheDocument();
});

it("shows the pay button by itself when somebody hands the key over", async () => {
  const copy = await sealedCopyFrom(ME);
  render(<RoomPayment expenseId="exp-1" groupId={G1} versionNo={1} />);
  expect(await screen.findByRole("alert")).toHaveTextContent(NOT_HERE_YET);
  await waitFor(() => expect(server.keyringReads).toBe(2));

  server.wraps = [copy];
  realtime.broadcast(TOPIC, "keyring", { group_id: G1 });

  expect(await screen.findByRole("button", PAY)).toBeInTheDocument();
  expect(server.keyringReads).toBe(3);
});

it("says when too many key reads are the reason", async () => {
  server.wraps = [await sealedCopyFrom(OTHER)];
  server.limited = true;
  render(<RoomPayment expenseId="exp-1" groupId={G1} versionNo={1} />);

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Você fez muitas operações de chaves em pouco tempo. Espere um pouco e tente de novo.",
  );
});

it("offers another try when the bill still needs a key, and asks for the keys again", async () => {
  server.wraps = [await sealedCopyFrom(ME)];
  useAppStore.setState({
    expenseDetails: {},
    reads: { [expenseReadKey("exp-1")]: { status: "error", code: "group_locked" } },
  });
  render(<RoomPayment expenseId="exp-1" groupId={G1} versionNo={1} />);
  expect(await screen.findByRole("alert")).toHaveTextContent(NOT_HERE_YET);
  expect(server.keyringReads).toBe(1);

  fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));

  await waitFor(() => expect(server.keyringReads).toBe(2));
  expect(mocks.loadExpense).toHaveBeenCalledTimes(2);
});
