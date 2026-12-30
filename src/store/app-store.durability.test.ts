import "fake-indexeddb/auto";
import { assert, expect, it, vi } from "vitest";
import "@/account/application/connect-contexts";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { generateEncryptionKeyPair, importDecryptionKey } from "@/keys/infrastructure/key-wrapping";
import { generateIdentityKeyPair, importSigningKey } from "@/keys/infrastructure/signing";
import { createIdbStorage } from "@/shared/device/idb-storage";
import type { SealedGroupLedgerMetadata } from "@/groups/infrastructure/group-metadata-wire";
import { openExpenseMoney, sealExpenseVersion } from "@/ledger/infrastructure/fact-envelope";
import { foldGroupLedger, type CachedGroupLedger } from "@/ledger/domain/fold";
import type { ContentV1, DecryptedFact, DecryptedMembership, MoneyV1 } from "@/ledger/domain/facts";
import { getSupabaseStorageNamespace } from "@/shared/backend/storage-namespace";
import { rpc } from "@/shared/backend/rpc";
import { showPendingFacts, readGroup } from "@/groups/application/read-group";
import { currentEpochKey } from "@/keys/application/load-group-keys";
import { FOLD_VERSION, writeCachedContents, writeCachedLedger } from "@/ledger/infrastructure/ledger-cache";
import { stageLedgerFact } from "@/ledger/application/pending-facts";
import { loadLedger } from "@/ledger/application/load-ledger";
import { appendNewExpense } from "@/expenses/application/append-expense";
import type * as SealedGroupProfileModule from "@/groups/application/group-profile";
import type { ChatMessage } from "@/groups/domain/message";
import type { Me } from "@/people/domain/person";
import { useAppStore } from "./app-store";
import { EMPTY_GROUP_MONEY, groupSnapshotOf, type OpenedGroupMetadata } from "@/groups/domain/group-snapshot";
import { useKeyStore } from "@/keys/application/keys-store";
import { currentSession } from "@/shared/backend/session";

vi.mock("@/shared/backend/rpc", () => ({
  rpc: vi.fn(),
  getSupabase: () => ({ auth: { getSession: async () => ({ data: { session: { user: { id: ME } } } }) } }),
}));
vi.mock("@/keys/application/load-group-keys", () => ({
  currentEpochKey: vi.fn(),
}));
vi.mock("@/keys/application/rotate-group-key", () => ({
  withCurrentEpoch: (_groupId: string, write: () => Promise<unknown>) => write(),
}));
vi.mock("@/ledger/application/load-ledger", () => ({
  loadContentVersions: vi.fn(),
  loadExpenseHistory: vi.fn(),
  loadLedger: vi.fn(),
}));

vi.mock("@/groups/application/group-profile", async (importOriginal) => ({
  ...(await importOriginal<typeof SealedGroupProfileModule>()),
  openGroupProfileWire: vi.fn(async () => ({ v: 1, name: "Viagem", avatar: { kind: "emoji", emoji: "🍕" } })),
}));

const ME = "11111111-1111-4111-8111-111111111111";
const PEER = "22222222-2222-4222-8222-222222222222";
const GROUP = "33333333-3333-4333-8333-333333333333";
const CONFIRMED = "44444444-4444-4444-8444-444444444444";
const PENDING = "55555555-5555-4555-8555-555555555555";
const PAYMENT = "66666666-6666-4666-8666-666666666666";
const CONFIRMED_PAYMENT = "77777777-7777-4777-8777-777777777777";
const AT = "2026-11-02T12:00:00.000Z";
const me: Me = {
  id: ME,
  name: "Ana",
  handle: "ana",
  avatarUrl: null,
  isBot: false,
  email: "ana@example.com",
  onboarded: true,
  notificationPreferences: {},
};
const peer = { id: PEER, name: "Bia", handle: "bia", avatarUrl: null, isBot: false };
const meta: OpenedGroupMetadata = {
  group: {
    id: GROUP,
    name: "Viagem",
    kind: "group",
    creatorId: ME,
    dmUserA: null,
    dmUserB: null,
    ledgerVersion: 3,
    createdAt: AT,
  },
  dmCounterparty: null,
  dmState: "normal",
  members: [me, peer].map((user) => ({
    groupId: GROUP,
    userId: user.id,
    status: "accepted",
    invitedBy: null,
    acceptedAt: AT,
    user,
  })),
  lastEventId: 3,
  unreadCount: 0,
  lastMessage: null,
  lastActivityAt: AT,
  archivedAt: null,
  financialHistorySharedAt: null,
  formerMembers: [],
  overview: { avatar: { kind: "emoji", emoji: "🍕" } },
};
const sealedMeta: SealedGroupLedgerMetadata = {
  group: { id: GROUP, kind: "group", creatorId: ME, dmUserA: null, dmUserB: null, ledgerVersion: 3, createdAt: AT },
  dmCounterparty: null,
  dmState: "normal",
  members: [me, peer].map((user) => ({
    groupId: GROUP,
    userId: user.id,
    status: "accepted",
    invitedBy: null,
    acceptedAt: AT,
    user,
  })),
  lastEventId: 3,
  unreadCount: 0,
  lastMessage: null,
  lastActivityAt: AT,
  archivedAt: null,
  financialHistorySharedAt: null,
  formerMembers: [],
  profile: { epoch: 1, revision: 1, ct: "\\x0102" },
};
const money: MoneyV1 = {
  v: 1,
  expenseType: "single_amount",
  totalCents: 1000,
  participants: [
    { kind: "user", userId: ME },
    { kind: "user", userId: PEER },
  ],
  shares: [500, 500],
  payers: [{ participantIndex: 1, amountCents: 1000 }],
  assignmentRoomId: null,
};
const content: ContentV1 = {
  v: 1,
  title: "Almoço",
  merchantName: null,
  occurredOn: "2026-11-02",
  serviceFeeBasisPoints: 0,
  fixedFeeCents: 0,
  items: [],
  itemAssignments: null,
  splitMethod: "equal",
};

async function seedConfirmedLedger(): Promise<CachedGroupLedger> {
  const [identity, encryption, key] = await Promise.all([
    generateIdentityKeyPair(),
    generateEncryptionKeyPair(),
    importAeadKey(new Uint8Array(32)),
  ]);
  const signingKey = await importSigningKey(identity.privatePkcs8);
  useKeyStore.getState().setAccount({
    userId: ME,
    generation: 1,
    signingKey,
    identityPublicRaw: identity.publicRaw,
    encryptionPublicRaw: encryption.publicRaw,
    decryptionKey: await importDecryptionKey(encryption.privatePkcs8),
    selfDataKey: key,
    receiptDigestKey: new Uint8Array(32),
    vendorDataKey: await importAeadKey(new Uint8Array(32).fill(3)),
  });
  const envelope = await sealExpenseVersion({
    metadata: {
      kind: "expense_version",
      seq: 3,
      groupId: GROUP,
      expenseId: CONFIRMED,
      versionNo: 1,
      lifecycle: "active",
      authorId: ME,
      authorGeneration: 1,
      epoch: 1,
      schemaVersion: 1,
      participantUserIds: [ME, PEER],
      guestIds: [],
      createdAt: AT,
    },
    money,
    content,
    signingKey,
    epochKey: key,
    prevHash: new Uint8Array(32),
  });
  const membership: DecryptedMembership[] = [ME, PEER].map((userId, index) => ({
    kind: "membership",
    seq: index + 1,
    groupId: GROUP,
    userId,
    change: "accepted",
    createdAt: AT,
  }));
  const verified = await openExpenseMoney(envelope, key, identity.publicRaw);
  const confirmedPayment: DecryptedFact = {
    kind: "settlement",
    seq: 4,
    groupId: GROUP,
    settlementId: CONFIRMED_PAYMENT,
    operationId: CONFIRMED_PAYMENT,
    fromKind: "user",
    fromId: ME,
    toUserId: PEER,
    authorId: ME,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    allowOverpay: false,
    money: { v: 1, amountCents: 125, allowOverpay: false },
    signatureValid: true,
    createdAt: AT,
  };
  const state = foldGroupLedger(GROUP, [...membership, verified, confirmedPayment]);
  const confirmed = { foldVersion: FOLD_VERSION, groupId: GROUP, lastSeq: state.lastSeq, state, blockedAtSeq: null };
  await writeCachedLedger(confirmed, [...membership, { kind: "expense_version", envelope }]);
  await writeCachedContents([{ groupId: GROUP, expenseId: CONFIRMED, versionNo: 1, content }]);
  vi.mocked(currentEpochKey).mockResolvedValue({ epoch: 1, key });
  vi.mocked(loadLedger).mockResolvedValue(confirmed);
  return confirmed;
}

it("paints only the confirmed fold after an offline reload, without pending facts", async () => {
  const confirmed = await seedConfirmedLedger();
  const entered = Promise.withResolvers<void>();
  const heldAppend = new Promise<never>(() => {});
  vi.mocked(rpc).mockImplementation(async (name, args) => {
    if (name === "get_group_ledger_metadata") return sealedMeta;
    if (name === "append_expense_version") {
      expect(args).toMatchObject({ p_group_id: GROUP, p_expense_id: PENDING, p_version_no: 1 });
      entered.resolve();
      return heldAppend;
    }
    throw new Error(`Unexpected RPC: ${String(name)}`);
  });
  useAppStore.getState().applyLedgerBootstrap({ me, groups: [meta], serverTime: AT });
  await readGroup(GROUP);
  expect(useAppStore.getState().groups[GROUP]?.recentExpenses.map(({ id }) => id)).toEqual([CONFIRMED]);

  stageLedgerFact(GROUP, {
    kind: "settlement",
    seq: 5,
    groupId: GROUP,
    settlementId: PAYMENT,
    operationId: PAYMENT,
    fromKind: "user",
    fromId: ME,
    toUserId: PEER,
    authorId: ME,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    allowOverpay: false,
    money: { v: 1, amountCents: 125, allowOverpay: false },
    signatureValid: true,
    createdAt: AT,
  });
  const append = appendNewExpense({
    groupId: GROUP,
    expenseId: PENDING,
    clientId: PENDING,
    assignmentRoomId: null,
    receiptAccessKey: null,
    header: {
      title: "Café",
      occurredOn: content.occurredOn,
      merchantName: null,
      expenseType: "single_amount",
      totalCents: 1000,
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
      discountCents: 0,
    },
    payload: {
      items: [],
      participants: [
        { kind: "user", userId: ME },
        { kind: "user", userId: PEER },
      ],
      shares: money.shares,
      payers: money.payers,
      itemAssignments: null,
      splitMethod: "equal",
    },
  });
  await Promise.race([entered.promise, append]);
  await showPendingFacts(GROUP, currentSession());
  const before = useAppStore.getState();
  expect(before.ledgerRead[GROUP]).toEqual({ kind: "ready", lastSeq: confirmed.lastSeq, pending: true });
  const settled = before.groups[GROUP]?.settlements.map(({ id }) => id);
  expect(settled).toHaveLength(2);
  expect(settled).toEqual(expect.arrayContaining([PAYMENT, CONFIRMED_PAYMENT]));
  expect(before.groups[GROUP]?.recentExpenses.map(({ id }) => id)).toEqual(
    expect.arrayContaining([PENDING, CONFIRMED]),
  );
  expect(before.expenses[PENDING]?.title).toBe("Café");
  expect(before.groups[GROUP]?.balances).toContainEqual({ kind: "user", participantId: ME, netCents: -750 });

  const namespace = getSupabaseStorageNamespace();
  const raw = await createIdbStorage(`dividimos:${namespace}`, "app").getItem(`dividimos-app:${namespace}`);
  expect(raw).toContain('"version":13');
  expect(raw).not.toContain(PENDING);
  expect(raw).not.toContain(PAYMENT);

  // Reload the JS modules without clearing either IndexedDB store.
  vi.resetModules();
  const { RequestError } = await import("@/shared/kernel/request-error");
  const network = new RequestError("network");
  vi.mocked(rpc).mockRejectedValue(network);
  vi.mocked(loadLedger).mockRejectedValue(network);
  const { useAppStore: reloaded } = await import("./app-store");
  const { selectAggregateMoneyRead, selectMoneyRead } = await import("@/groups/application/money-read");
  const { selectPairEdgeCents } = await import("@/settlements/application/amount-owed");
  const { optimisticLedgerState } = await import("@/ledger/application/pending-facts");
  const { readCachedEnvelopes, readCachedLedger } = await import("@/ledger/infrastructure/ledger-cache");
  const { readGroup: refreshOffline, showCachedGroups } = await import("@/groups/application/read-group");
  await reloaded.persist.rehydrate();

  const after = reloaded.getState();
  expect(after.hydrated).toBe(true);
  expect(after.groups[GROUP]).toMatchObject({
    group: { ...meta.group, name: "Grupo" },
    overview: { avatar: { kind: "initials" }, spending: null },
    recentExpenses: [],
    settlements: [],
    balances: [],
  });
  expect(after.expenses).toEqual({});
  expect(after.expenseDetails).toEqual({});
  expect(after.ledgerRead).toEqual({});
  expect(selectMoneyRead(after, GROUP)).toBe("loading");
  expect(selectAggregateMoneyRead(after)).toBe("loading");
  await showCachedGroups();
  const painted = reloaded.getState();
  expect(painted.ledgerRead[GROUP]).toEqual({ kind: "stale", lastSeq: confirmed.lastSeq });
  expect(painted.groups[GROUP]?.recentExpenses.map(({ id }) => id)).toEqual([CONFIRMED]);
  expect(painted.groups[GROUP]?.settlements.map(({ id }) => id)).toEqual([CONFIRMED_PAYMENT]);
  expect(painted.groups[GROUP]?.balances).toContainEqual({ kind: "user", participantId: ME, netCents: -375 });
  expect(painted.expenses[PENDING]).toBeUndefined();
  expect(selectMoneyRead(painted, GROUP)).toBe("loading");
  expect(selectPairEdgeCents(painted, GROUP, ME, PEER)).toBe(375);

  const retained = await readCachedLedger(GROUP);
  expect(retained).toEqual(confirmed);
  assert(retained !== null);
  expect(optimisticLedgerState(retained.state)).toBe(retained.state);
  expect(await readCachedEnvelopes(CONFIRMED)).toHaveLength(1);
  expect(await readCachedEnvelopes(PENDING)).toEqual([]);
  await expect(refreshOffline(GROUP)).rejects.toBe(network);
  expect(selectMoneyRead(reloaded.getState(), GROUP)).toBe("error");
});

// Re-imported after vi.resetModules() so hydration reads the IndexedDB row, as on a cold start.
it("discards a v11 cache with its chat text and leaves none of it on disk", async () => {
  const namespace = getSupabaseStorageNamespace();
  const storage = createIdbStorage(`dividimos:${namespace}`, "app");
  const key = `dividimos-app:${namespace}`;
  const cachedText = "Senha do wifi: churrasco";
  const preview = { senderId: PEER, createdAt: AT, sender: peer, erased: false, content: cachedText } as const;
  const cachedRow = { ...preview, id: CONFIRMED, clientId: CONFIRMED, groupId: GROUP };
  await storage.setItem(
    key,
    JSON.stringify({
      version: 11,
      state: {
        me,
        groups: {
          [GROUP]: groupSnapshotOf({
            meta: { ...meta, unreadCount: 4, lastMessage: preview },
            money: EMPTY_GROUP_MONEY,
            viewerId: ME,
            moneyConfirmed: false,
          }),
        },
        groupOrder: [GROUP],
        activity: { readIds: [3], dismissedIds: [] },
        activityViewedAt: { [ME]: AT },
        conversations: {
          [GROUP]: {
            messages: [cachedRow],
            messageCursor: null,
            messagesComplete: true,
            events: [],
            eventCursor: null,
            eventsComplete: false,
            readWatermark: null,
            reconcile: { status: "idle", readableThroughMessageId: CONFIRMED },
          },
        },
        lastBootstrappedAccountId: ME,
      },
    }),
  );
  vi.resetModules();
  const { useAppStore: reloaded } = await import("./app-store");
  await reloaded.persist.rehydrate();

  expect(reloaded.getState()).toEqual({ ...reloaded.getInitialState(), hydrated: true });
  const raw = await storage.getItem(key);
  assert(raw !== null);
  expect(raw).toContain('"version":13');
  expect(raw).not.toContain(cachedText);
});

it("keeps chat out of the durable snapshot", async () => {
  const namespace = getSupabaseStorageNamespace();
  const storage = createIdbStorage(`dividimos:${namespace}`, "app");
  const key = `dividimos-app:${namespace}`;
  vi.resetModules();
  const { useAppStore: reloaded } = await import("./app-store");
  await reloaded.persist.rehydrate();
  reloaded.setState({ me, lastBootstrappedAccountId: ME });

  const openedText = "Chego às oito";
  const preview = { senderId: PEER, createdAt: AT, sender: peer, erased: false, content: openedText } as const;
  const opened: ChatMessage = { ...preview, id: PENDING, clientId: PENDING, groupId: GROUP };
  const locked: ChatMessage = {
    ...preview,
    id: PAYMENT,
    clientId: PAYMENT,
    groupId: GROUP,
    content: null,
    status: "locked",
  };
  reloaded.getState().applyLedgerMetadata([{ ...meta, unreadCount: 6, lastMessage: preview }]);
  reloaded.getState().applyConversation(GROUP, { kind: "broadcast", messages: [opened, locked], events: [] });
  expect(reloaded.getState().conversations[GROUP]?.messages).toHaveLength(2);

  const raw = await storage.getItem(key);
  assert(raw !== null);
  expect(raw).not.toContain(openedText);
  expect(raw).not.toContain(PAYMENT);
  const persisted = JSON.parse(raw) as { version: number; state: Record<string, unknown> };
  expect(persisted.version).toBe(13);
  expect(persisted.state).not.toHaveProperty("conversations");
  expect(persisted.state).toMatchObject({
    me,
    lastBootstrappedAccountId: ME,
    groups: { [GROUP]: { group: { ...meta.group, name: "Grupo" }, unreadCount: 6, lastMessage: null } },
  });
});

it("never writes the amount of a payment to the device", async () => {
  const namespace = getSupabaseStorageNamespace();
  const storage = createIdbStorage(`dividimos:${namespace}`, "app");
  vi.resetModules();
  const { useAppStore: reloaded } = await import("./app-store");
  await reloaded.persist.rehydrate();
  const snapshot = groupSnapshotOf({
    meta,
    money: {
      ...EMPTY_GROUP_MONEY,
      payments: [{ id: PAYMENT, expenseId: CONFIRMED, fromId: ME, toUserId: PEER, amountCents: 45_319, createdAt: AT }],
    },
    viewerId: ME,
    moneyConfirmed: true,
  });

  reloaded.setState({ me, groups: { [GROUP]: snapshot }, groupOrder: [GROUP] });

  const raw = await storage.getItem(`dividimos-app:${namespace}`);
  assert(raw !== null);
  expect(raw).toContain(GROUP);
  expect(raw).not.toContain("45319");
});

it("remembers a copied Pix for three days and never its amount", async () => {
  const namespace = getSupabaseStorageNamespace();
  const storage = createIdbStorage(`dividimos:${namespace}`, "app");
  const key = `dividimos-app:${namespace}`;
  vi.resetModules();
  const { useAppStore: reloaded } = await import("./app-store");
  await reloaded.persist.rehydrate();
  const fresh = { groupId: GROUP, counterpartyId: PEER, copiedAt: new Date().toISOString() };
  const old = { groupId: GROUP, counterpartyId: ME, copiedAt: new Date(Date.now() - 4 * 86_400_000).toISOString() };
  reloaded.getState().noteCopiedPix({ ...old, cents: 41_873 });
  reloaded.getState().noteCopiedPix({ ...fresh, cents: 41_873 });

  const raw = await storage.getItem(key);
  assert(raw !== null);
  expect(raw).not.toContain("41873");

  await reloaded.persist.rehydrate();
  expect(reloaded.getState().copiedPix).toEqual([fresh]);
});

it("keeps a copied Pix amount sealed through an app restart", async () => {
  const namespace = getSupabaseStorageNamespace();
  const storage = createIdbStorage(`dividimos:${namespace}`, "app");
  vi.resetModules();
  const { useAppStore: before } = await import("./app-store");
  const { rememberCopiedPix } = await import("@/settlements/ui/pay/remember-copied-pix");
  await before.persist.rehydrate();
  before.setState({ me, copiedPix: [] });
  await rememberCopiedPix({ groupId: GROUP, counterpartyId: PEER, cents: 17_238, copiedAt: new Date().toISOString() });
  const raw = await storage.getItem(`dividimos-app:${namespace}`);
  assert(raw !== null);
  expect(raw).not.toContain("17238");

  vi.resetModules();
  const { useAppStore: after } = await import("./app-store");
  const { openCopiedCents } = await import("@/settlements/infrastructure/copied-amount");
  await after.persist.rehydrate();
  const [copy] = after.getState().copiedPix;
  expect(copy.cents).toBeUndefined();
  assert(copy.sealedCents !== undefined);
  await expect(openCopiedCents(me.id, { ...copy, sealedCents: copy.sealedCents })).resolves.toBe(17_238);
});

it("keeps the bill of a copied Pix through an app restart", async () => {
  vi.resetModules();
  const { useAppStore: before } = await import("./app-store");
  await before.persist.rehydrate();
  const copy = {
    groupId: GROUP,
    counterpartyId: PEER,
    copiedAt: new Date().toISOString(),
    billExpenseId: "bill-1",
    countedIds: ["first-half"],
  };
  before.setState({ me, copiedPix: [] });
  before.getState().noteCopiedPix({ ...copy, cents: 17_238 });

  vi.resetModules();
  const { useAppStore: after } = await import("./app-store");
  await after.persist.rehydrate();
  expect(after.getState().copiedPix).toEqual([copy]);
});

it("persists each group without its opened name or photo", async () => {
  const namespace = getSupabaseStorageNamespace();
  const storage = createIdbStorage(`dividimos:${namespace}`, "app");
  const key = `dividimos-app:${namespace}`;
  vi.resetModules();
  const { useAppStore: reloaded } = await import("./app-store");
  await reloaded.persist.rehydrate();

  reloaded.getState().applyLedgerMetadata([meta]);

  const raw = await storage.getItem(key);
  assert(raw !== null);
  expect(raw).not.toContain("Viagem");
  expect(raw).not.toContain("🍕");
  const persisted = JSON.parse(raw) as { state: { groups: Record<string, unknown> } };
  expect(persisted.state.groups[GROUP]).toMatchObject({
    group: { name: "Grupo" },
    overview: { avatar: { kind: "initials" } },
  });
});
