import { type DecodeFn, EMPTY_GROUP_STATE, resetKeysTest } from "@/test/keys-test-support";
import "@/account/application/connect-contexts";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadLockedGroups } from "@/conversations/application/load-locked-groups";
import type { SealedGroupLedgerMetadata } from "@/groups/infrastructure/group-metadata-wire";
import { useKeyStore } from "@/keys/application/keys-store";
import { startWithoutBackup, unlockAccountKeys } from "@/keys/application/unlock-account";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { hpkeSeal } from "@/keys/infrastructure/key-wrapping";
import type { DirectoryKeyRow } from "@/keys/infrastructure/key-directory-wire";
import { KEYRING_WRAP_INFO, keyringWrapAad } from "@/keys/infrastructure/labels";
import { importSigningKey } from "@/keys/infrastructure/signing";
import { type ExpenseVersionMetadata, sealExpenseVersion } from "@/ledger/infrastructure/fact-envelope";
import { wipeLedgerCache } from "@/ledger/infrastructure/ledger-cache";
import type { Me } from "@/people/domain/person";
import { rpc } from "@/shared/backend/rpc";
import { fromPgBytea, toPgBytea, utf8 } from "@/shared/kernel/bytes";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { MY_EXPENSES_READ_KEY } from "@/store/read-keys";
import { invalidateReadAttempts } from "@/store/read-status";
import {
  DEVICE_ID,
  G1,
  G2,
  type Generated,
  keyRow,
  makeKeys,
  ME,
  OTHER,
  signedProofRow,
} from "@/test/keys-test-fixtures";
import { HistoryContent } from "./history-content";

vi.mock("next/navigation", () => ({
  usePathname: () => "/app/bills",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));

const OTAVIO = OTHER;
const JONAS = "77777777-7777-4777-8777-777777777777";
const REPUBLICA = G1;
const TRILHA = G2;
const AT = "2026-11-02T10:00:00.000Z";
const NEW_GENERATION = 2;

const livia: Me = {
  id: ME,
  handle: "livia",
  name: "Lívia Prado",
  avatarUrl: null,
  isBot: false,
  email: "livia@example.com",
  onboarded: true,
  notificationPreferences: {},
};

type ServerGroup = {
  friendId: string;
  friendKeys: Generated;
  key: Uint8Array;
  facts: Record<string, unknown>[];
  contents: { expenseId: string; versionNo: number; epoch: number; contentCt: string; createdAt: string }[];
};

/** What the server holds: sealed bills of both groups, and only the group keys somebody already released. */
let server: {
  slowTitles: { groupId: string; until: Promise<void> } | null;
  groups: Record<string, ServerGroup>;
  directory: DirectoryKeyRow[];
  newPhoneKey: Uint8Array | null;
  released: { groupId: string; epoch: number; sealed: string }[];
};

async function groupWith(friendId: string, groupId: string, key: string): Promise<void> {
  const friendKeys = await makeKeys();
  server.directory.push(keyRow({ userId: friendId, generation: 1, keys: friendKeys }));
  server.groups[groupId] = {
    friendId,
    friendKeys,
    key: utf8(key),
    contents: [],
    facts: [ME, friendId].map((userId, index) => ({
      kind: "membership",
      seq: index + 1,
      groupId,
      userId,
      change: "accepted",
      createdAt: AT,
    })),
  };
}

async function friendRecords(
  groupId: string,
  bill: {
    id: number;
    title: string;
    totalCents: number;
    liviaPays?: boolean;
    shares: [livia: number, friend: number];
  },
): Promise<void> {
  const group = server.groups[groupId];
  const metadata: ExpenseVersionMetadata = {
    kind: "expense_version",
    seq: group.facts.length + 1,
    groupId,
    expenseId: `99999999-9999-4999-8999-${String(bill.id).padStart(12, "0")}`,
    versionNo: 1,
    authorId: group.friendId,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    lifecycle: "active",
    participantUserIds: [ME, group.friendId],
    guestIds: [],
    createdAt: new Date(Date.parse(AT) + bill.id * 60_000).toISOString(),
  };
  const sealed = await sealExpenseVersion({
    metadata,
    money: {
      v: 1,
      expenseType: "single_amount",
      totalCents: bill.totalCents,
      participants: [
        { kind: "user", userId: ME },
        { kind: "user", userId: group.friendId },
      ],
      shares: bill.shares,
      payers: [{ participantIndex: bill.liviaPays ? 0 : 1, amountCents: bill.totalCents }],
      assignmentRoomId: null,
    },
    content: {
      v: 1,
      title: bill.title,
      merchantName: null,
      occurredOn: "2026-11-01",
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
      items: [],
      itemAssignments: null,
      splitMethod: "equal",
    },
    epochKey: await importAeadKey(group.key),
    signingKey: await importSigningKey(group.friendKeys.identity.privatePkcs8),
    prevHash: new Uint8Array(32),
  });
  group.facts.push({
    ...metadata,
    moneyCt: toPgBytea(sealed.moneyCt),
    contentHash: toPgBytea(sealed.contentHash),
    prevHash: toPgBytea(sealed.prevHash),
    signature: toPgBytea(sealed.signature),
  });
  const { expenseId, versionNo, epoch, createdAt } = metadata;
  group.contents.push({ expenseId, versionNo, epoch, createdAt, contentCt: toPgBytea(sealed.contentCt) });
}

/** The friend opened the app, which seals the group key to Lívia's new phone. */
async function friendOpensTheApp(groupId: string): Promise<void> {
  if (server.newPhoneKey === null) throw new Error("the new phone has no keys yet");
  const sealed = await hpkeSeal({
    recipientPublicRaw: server.newPhoneKey,
    info: utf8(KEYRING_WRAP_INFO),
    aad: keyringWrapAad(groupId, 1, ME, NEW_GENERATION),
    plaintext: server.groups[groupId].key,
  });
  server.released.push({ groupId, epoch: 1, sealed: toPgBytea(sealed) });
  await act(() => loadLockedGroups());
}

function metadataOf(groupId: string): SealedGroupLedgerMetadata {
  const { friendId, facts } = server.groups[groupId];
  const friend = {
    id: friendId,
    handle: friendId.slice(0, 4),
    name: friendId.slice(0, 4),
    avatarUrl: null,
    isBot: false,
  };
  return {
    group: {
      id: groupId,
      kind: "group",
      creatorId: friendId,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: facts.length,
      createdAt: AT,
    },
    dmCounterparty: null,
    dmState: "normal",
    members: [livia, friend].map(({ id, handle, name, avatarUrl, isBot }) => ({
      groupId,
      userId: id,
      status: "accepted",
      invitedBy: null,
      acceptedAt: AT,
      user: { id, handle, name, avatarUrl, isBot },
    })),
    lastEventId: facts.length,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: AT,
    archivedAt: null,
    financialHistorySharedAt: null,
    formerMembers: [],
    profile: null,
  };
}

async function proofsOf(groupIds: string[]) {
  return Promise.all(
    groupIds.map((groupId) => {
      const { friendId, friendKeys, key } = server.groups[groupId];
      return signedProofRow(friendKeys, { groupId, epoch: 1, creatorId: friendId, raw: key });
    }),
  );
}

type Args = {
  p_group_id: string;
  p_after_seq: number;
  p_user_ids: string[];
  p_identity_public_key: string;
  p_encryption_public_key: string;
  p_versions: { expenseId: string; versionNo: number }[];
  p_known: { groupId: string; afterSeq: number }[];
};

async function answer(name: string, args: Args): Promise<unknown> {
  switch (name) {
    case "get_account_keys":
      return server.directory.filter(({ userId }) => args.p_user_ids.includes(userId));
    case "register_account_keys":
      server.newPhoneKey = fromPgBytea(args.p_encryption_public_key);
      return { generation: NEW_GENERATION, deviceId: DEVICE_ID };
    case "get_my_keyring_state":
      return {
        groups: Object.keys(server.groups).map((groupId) => ({ groupId, currentEpoch: 1, rotationRequiredAt: null })),
        wraps: server.released,
        pending: [],
        epochs: await proofsOf(Object.keys(server.groups)),
      };
    case "get_group_keyring_state":
      return { ...EMPTY_GROUP_STATE, epochs: await proofsOf([args.p_group_id]) };
    case "get_ledger_portfolio_since":
      return {
        groups: await Promise.all(
          args.p_known.map(async ({ groupId, afterSeq }) => ({
            groupId,
            digest: "0".repeat(32),
            currentEpoch: 1,
            metadata: metadataOf(groupId),
            contents: [],
            ledger: await answer("get_ledger_since", { ...args, p_group_id: groupId, p_after_seq: afterSeq }),
          })),
        ),
      };
    case "get_group_ledger_metadata":
      return metadataOf(args.p_group_id);
    case "get_ledger_since": {
      const { facts } = server.groups[args.p_group_id];
      return { facts: facts.slice(args.p_after_seq), ledgerVersion: facts.length, hasMore: false };
    }
    case "get_expense_content_versions": {
      if (server.slowTitles?.groupId === args.p_group_id) await server.slowTitles.until;
      const asked = new Set(args.p_versions.map(({ expenseId }) => expenseId));
      return server.groups[args.p_group_id].contents.filter(({ expenseId }) => asked.has(expenseId));
    }
    default:
      throw new RequestError("unknown", { message: `unexpected rpc: ${name}` });
  }
}

/** Lívia signs in on the phone she just bought and taps "Continuar sem backup". */
async function startOnTheNewPhone(): Promise<void> {
  useAppStore.setState({ me: livia, hydrated: true });
  useAppStore.getState().applyLedgerMetadata(
    Object.keys(server.groups).map((groupId) => {
      const { group, ...meta } = metadataOf(groupId);
      return {
        ...meta,
        lastMessage: null,
        overview: { avatar: { kind: "initials" } },
        group: { ...group, name: groupId === REPUBLICA ? "República" : "Trilha do Itatiaia" },
      };
    }),
  );
  await unlockAccountKeys(ME);
  expect(useKeyStore.getState().status).toBe("needs_unlock");
  await startWithoutBackup();
  await loadLockedGroups();
  expect(useAppStore.getState().ledgerRead[TRILHA]).toMatchObject({ kind: "locked" });
}

beforeEach(async () => {
  await resetKeysTest();
  await wipeLedgerCache();
  invalidateReadAttempts();
  useAppStore.getState().reset();
  server = { slowTitles: null, groups: {}, directory: [], newPhoneKey: null, released: [] };
  server.directory.push(keyRow({ userId: ME, generation: 1, keys: await makeKeys() }));
  await groupWith(OTAVIO, REPUBLICA, "republica-key-republica-key-1001");
  await groupWith(JONAS, TRILHA, "trilha-key-trilha-key-1413238-00");
  await friendRecords(TRILHA, { id: 2, title: "Van pro Itatiaia", totalCents: 32_480, shares: [16_240, 16_240] });
  vi.mocked(rpc).mockImplementation(async (name: string, args: unknown, decode: DecodeFn) => {
    const decoded = decode(await answer(name, args as Args));
    if (!decoded.ok) throw new RequestError("invalid_wire", { cause: decoded.issue });
    return decoded.value;
  });
});

async function republicaHasTwoBills(): Promise<void> {
  await friendRecords(REPUBLICA, { id: 1, title: "Feira da quarta", totalCents: 10_014, shares: [5_007, 5_007] });
  await friendRecords(REPUBLICA, {
    id: 3,
    title: "Conta de luz",
    totalCents: 41_323,
    liviaPays: true,
    shares: [20_662, 20_661],
  });
}

describe("Contas on a new phone while a group is still locked", () => {
  it("lists the bills of the group that opened, then the other group's once its key arrives", async () => {
    await republicaHasTwoBills();
    await startOnTheNewPhone();
    await friendOpensTheApp(REPUBLICA);
    expect(useAppStore.getState().ledgerRead).toMatchObject({
      [REPUBLICA]: { kind: "ready" },
      [TRILHA]: { kind: "locked" },
    });

    render(<HistoryContent />);

    await waitFor(() => expect(useAppStore.getState().reads[MY_EXPENSES_READ_KEY]).toEqual({ status: "ready" }));
    const light = await screen.findByRole("link", { name: /Conta de luz/ });
    expect(light).toHaveTextContent(/R\$\s413,23/);
    expect(light).toHaveTextContent(/você adiantou R\$\s206,61/);
    const market = screen.getByRole("link", { name: /Feira da quarta/ });
    expect(market).toHaveTextContent(/R\$\s100,14/);
    expect(market).toHaveTextContent(/sua parte R\$\s50,07/);
    expect(screen.getAllByRole("link")).toEqual([light, market]);
    expect(screen.getByText("Alguns grupos não abriram")).toBeInTheDocument();
    expect(screen.queryByText(/no total/)).not.toBeInTheDocument();

    await friendOpensTheApp(TRILHA);

    expect(await screen.findByRole("link", { name: /Van pro Itatiaia/ })).toHaveTextContent(/sua parte R\$\s162,40/);
    expect(screen.getByText("3 contas no total")).toBeInTheDocument();
    expect(screen.queryByText("Alguns grupos não abriram")).not.toBeInTheDocument();
  });

  it("does not say a search found nothing in every bill", async () => {
    await republicaHasTwoBills();
    await startOnTheNewPhone();
    await friendOpensTheApp(REPUBLICA);
    render(<HistoryContent />);
    await screen.findByRole("link", { name: /Conta de luz/ });

    await userEvent.type(screen.getByRole("textbox", { name: "Buscar contas" }), "Van");

    expect(screen.getByText("Nada com “Van” nas contas carregadas.")).toBeInTheDocument();
  });

  it("still reaches the bills of a group that opens while older ones are loading", async () => {
    for (let id = 11; id <= 62; id += 1) {
      await friendRecords(REPUBLICA, { id, title: `Feira ${id}`, totalCents: 10_014, shares: [5_007, 5_007] });
    }
    await startOnTheNewPhone();
    await friendOpensTheApp(REPUBLICA);
    render(<HistoryContent />);
    await screen.findByRole("link", { name: /Feira 62/ });
    expect(screen.queryByRole("link", { name: /Feira 12/ })).not.toBeInTheDocument();

    const titles = Promise.withResolvers<void>();
    server.slowTitles = { groupId: REPUBLICA, until: titles.promise };
    await userEvent.click(screen.getByRole("button", { name: "Carregar mais" }));
    await friendOpensTheApp(TRILHA);
    expect(await screen.findByText("53 contas no total")).toBeInTheDocument();
    await act(async () => titles.resolve());

    await userEvent.click(await screen.findByRole("button", { name: "Carregar mais" }));
    expect(await screen.findByRole("link", { name: /Van pro Itatiaia/ })).toHaveTextContent(/R\$\s324,80/);
    expect(screen.getAllByRole("link")).toHaveLength(53);
  });

  it("never shows an empty history while the only bills are in the locked group", async () => {
    await startOnTheNewPhone();
    await friendOpensTheApp(REPUBLICA);

    render(<HistoryContent />);

    await waitFor(() => expect(useAppStore.getState().reads[MY_EXPENSES_READ_KEY]?.status).toBe("error"));
    expect(screen.getByText("As chaves deste grupo ainda não chegaram.")).toBeInTheDocument();
    expect(screen.queryByText("Nenhuma conta por aqui")).not.toBeInTheDocument();
  });
});
