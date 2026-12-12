import "fake-indexeddb/auto";
import { assert, expect, it, vi } from "vitest";
import { importAeadKey } from "@/lib/e2ee/aead";
import { generateEncryptionKeyPair, importDecryptionKey } from "@/lib/e2ee/hpke";
import { generateIdentityKeyPair, importSigningKey } from "@/lib/e2ee/identity";
import { createIdbStorage } from "@/lib/idb-storage";
import type { SealedGroupLedgerMetadata } from "@/lib/ledger/decode-group-overview";
import { openExpenseMoney, sealExpenseVersion } from "@/lib/ledger/facts/envelope";
import { foldGroupLedger } from "@/lib/ledger/facts/fold";
import type { ContentV1, DecryptedFact, DecryptedMembership, MoneyV1 } from "@/lib/ledger/facts/types";
import { getSupabaseStorageNamespace } from "@/lib/supabase/storage-namespace";
import { rpc } from "@/lib/sync/client";
import { publishLedgerOverlay, refreshLedgerProjection } from "@/lib/sync/encrypted-ledger-refresh";
import { currentEpochKey } from "@/lib/sync/keyring";
import { FOLD_VERSION, saveContents, saveGroupLedger, type CachedGroupLedger } from "@/lib/sync/ledger-cache";
import { stageLedgerFact } from "@/lib/sync/ledger-optimistic";
import { syncGroupLedger } from "@/lib/sync/ledger-read";
import { appendNewExpense } from "@/lib/sync/ledger-write";
import type * as SealedGroupProfileModule from "@/lib/sync/sealed-group-profile";
import type { ChatMessage, Me } from "@/types/ledger";
import { useAppStore } from "./app-store";
import { EMPTY_GROUP_MONEY, groupSnapshotOf, type OpenedGroupMetadata } from "./app-store-merge";
import { useKeyStore } from "./key-store";

vi.mock("@/lib/sync/client", () => ({
  rpc: vi.fn(),
  getAuthGeneration: () => 1,
  onAuthGenerationChange: vi.fn(),
  getSupabase: () => ({ auth: { getSession: async () => ({ data: { session: { user: { id: ME } } } }) } }),
}));
vi.mock("@/lib/sync/keyring", () => ({
  currentEpochKey: vi.fn(),
}));
vi.mock("@/lib/sync/keyring-rotation", () => ({
  withCurrentEpoch: (_groupId: string, write: () => Promise<unknown>) => write(),
}));
vi.mock("@/lib/sync/ledger-read", () => ({
  syncGroupLedger: vi.fn(), loadContentVersions: vi.fn(), loadExpenseHistory: vi.fn(),
}));

vi.mock("@/lib/sync/sealed-group-profile", async (importOriginal) => ({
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
  id: ME, name: "Ana", handle: "ana", avatarUrl: null, isBot: false, email: "ana@example.com",
  onboarded: true, notificationPreferences: {},
};
const peer = { id: PEER, name: "Bia", handle: "bia", avatarUrl: null, isBot: false };
const meta: OpenedGroupMetadata = {
  group: { id: GROUP, name: "Viagem", kind: "group", creatorId: ME, dmUserA: null, dmUserB: null, ledgerVersion: 3, createdAt: AT },
  dmCounterparty: null, dmState: "normal",
  members: [me, peer].map((user) => ({ groupId: GROUP, userId: user.id, status: "accepted", invitedBy: null, acceptedAt: AT, user })),
  lastEventId: 3, unreadCount: 0, lastMessage: null, lastActivityAt: AT, archivedAt: null,
  financialHistorySharedAt: null, formerMembers: [], overview: { avatar: { kind: "emoji", emoji: "🍕" } },
};
const sealedMeta: SealedGroupLedgerMetadata = {
  group: { id: GROUP, kind: "group", creatorId: ME, dmUserA: null, dmUserB: null, ledgerVersion: 3, createdAt: AT },
  dmCounterparty: null, dmState: "normal",
  members: [me, peer].map((user) => ({ groupId: GROUP, userId: user.id, status: "accepted", invitedBy: null, acceptedAt: AT, user })),
  lastEventId: 3, unreadCount: 0, lastMessage: null, lastActivityAt: AT, archivedAt: null,
  financialHistorySharedAt: null, formerMembers: [], profile: { epoch: 1, revision: 1, ct: "\\x0102" },
};
const money: MoneyV1 = {
  v: 1, expenseType: "single_amount", totalCents: 1000,
  participants: [{ kind: "user", userId: ME }, { kind: "user", userId: PEER }],
  shares: [500, 500], payers: [{ participantIndex: 1, amountCents: 1000 }], assignmentRoomId: null,
};
const content: ContentV1 = {
  v: 1, title: "Almoço", merchantName: null, occurredOn: "2026-11-02", serviceFeeBasisPoints: 0,
  fixedFeeCents: 0, items: [], itemAssignments: null, splitMethod: "equal",
};

async function seedConfirmedLedger(): Promise<CachedGroupLedger> {
  const [identity, encryption, key] = await Promise.all([
    generateIdentityKeyPair(), generateEncryptionKeyPair(), importAeadKey(new Uint8Array(32)),
  ]);
  const signingKey = await importSigningKey(identity.privatePkcs8);
  useKeyStore.getState().setAccount({
    userId: ME, generation: 1, signingKey, identityPublicRaw: identity.publicRaw,
    encryptionPublicRaw: encryption.publicRaw, decryptionKey: await importDecryptionKey(encryption.privatePkcs8),
    selfDataKey: key, receiptDigestKey: new Uint8Array(32),
    vendorDataKey: await importAeadKey(new Uint8Array(32).fill(3)),
  });
  const envelope = await sealExpenseVersion({
    metadata: {
      kind: "expense_version", seq: 3, groupId: GROUP, expenseId: CONFIRMED, versionNo: 1, lifecycle: "active",
      authorId: ME, authorGeneration: 1, epoch: 1, schemaVersion: 1,
      participantUserIds: [ME, PEER], guestIds: [], createdAt: AT,
    },
    money, content, signingKey, epochKey: key, prevHash: new Uint8Array(32),
  });
  const membership: DecryptedMembership[] = [ME, PEER].map((userId, index) => ({
    kind: "membership", seq: index + 1, groupId: GROUP, userId, change: "accepted", createdAt: AT,
  }));
  const verified = await openExpenseMoney(envelope, key, identity.publicRaw);
  const confirmedPayment: DecryptedFact = {
    kind: "settlement", seq: 4, groupId: GROUP, settlementId: CONFIRMED_PAYMENT, operationId: CONFIRMED_PAYMENT,
    fromKind: "user", fromId: ME, toUserId: PEER, authorId: ME, authorGeneration: 1, epoch: 1,
    schemaVersion: 1, allowOverpay: false, money: { v: 1, amountCents: 125, allowOverpay: false },
    signatureValid: true, createdAt: AT,
  };
  const state = foldGroupLedger(GROUP, [...membership, verified, confirmedPayment]);
  const confirmed = { foldVersion: FOLD_VERSION, groupId: GROUP, lastSeq: state.lastSeq, state, blockedAtSeq: null };
  await saveGroupLedger(confirmed, [...membership, { kind: "expense_version", envelope }]);
  await saveContents([{ groupId: GROUP, expenseId: CONFIRMED, versionNo: 1, content }]);
  vi.mocked(currentEpochKey).mockResolvedValue({ epoch: 1, key });
  vi.mocked(syncGroupLedger).mockResolvedValue(confirmed);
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
  await refreshLedgerProjection(GROUP);
  expect(useAppStore.getState().groups[GROUP]?.recentExpenses.map(({ id }) => id)).toEqual([CONFIRMED]);

  stageLedgerFact(GROUP, {
    kind: "settlement", seq: 5, groupId: GROUP, settlementId: PAYMENT, operationId: PAYMENT,
    fromKind: "user", fromId: ME, toUserId: PEER, authorId: ME, authorGeneration: 1, epoch: 1,
    schemaVersion: 1, allowOverpay: false, money: { v: 1, amountCents: 125, allowOverpay: false },
    signatureValid: true, createdAt: AT,
  });
  const append = appendNewExpense({
    groupId: GROUP, expenseId: PENDING, clientId: PENDING, assignmentRoomId: null, receiptAccessKey: null,
    header: {
      title: "Café", occurredOn: content.occurredOn, merchantName: null, expenseType: "single_amount",
      totalCents: 1000, serviceFeeBasisPoints: 0, fixedFeeCents: 0,
    },
    payload: {
      items: [], participants: [{ kind: "user", userId: ME }, { kind: "user", userId: PEER }],
      shares: money.shares, payers: money.payers, itemAssignments: null, splitMethod: "equal",
    },
  });
  await Promise.race([entered.promise, append]);
  await publishLedgerOverlay(GROUP, 1);
  const before = useAppStore.getState();
  expect(before.ledgerRead[GROUP]).toEqual({ kind: "ready", lastSeq: confirmed.lastSeq, pending: true });
  const settled = before.groups[GROUP]?.settlements.map(({ id }) => id);
  expect(settled).toHaveLength(2);
  expect(settled).toEqual(expect.arrayContaining([PAYMENT, CONFIRMED_PAYMENT]));
  expect(before.groups[GROUP]?.recentExpenses.map(({ id }) => id)).toEqual(expect.arrayContaining([PENDING, CONFIRMED]));
  expect(before.expenses[PENDING]?.title).toBe("Café");
  expect(before.groups[GROUP]?.balances).toContainEqual({ kind: "user", participantId: ME, netCents: -750 });

  const namespace = getSupabaseStorageNamespace();
  const raw = await createIdbStorage(`dividimos:${namespace}`, "app").getItem(`dividimos-app:${namespace}`);
  expect(raw).toContain('"version":13');
  expect(raw).not.toContain(PENDING);
  expect(raw).not.toContain(PAYMENT);

  // Reload the JS modules without clearing either IndexedDB store.
  vi.resetModules();
  const { LedgerError } = await import("@/lib/sync/errors");
  const network = new LedgerError("network");
  vi.mocked(rpc).mockRejectedValue(network);
  vi.mocked(syncGroupLedger).mockRejectedValue(network);
  const { useAppStore: reloaded } = await import("./app-store");
  const { selectAggregateMoneyRead, selectMoneyRead, selectMyDebts, selectPairEdgeCents } =
    await import("./app-selectors");
  const { optimisticLedgerState } = await import("@/lib/sync/ledger-optimistic");
  const { loadExpenseEnvelopes, loadGroupLedger } = await import("@/lib/sync/ledger-cache");
  const { refreshLedgerProjection: refreshOffline, paintCachedLedgers } =
    await import("@/lib/sync/encrypted-ledger-refresh");
  await reloaded.persist.rehydrate();

  const after = reloaded.getState();
  expect(after.hydrated).toBe(true);
  expect(after.groups[GROUP]).toMatchObject({
    group: { ...meta.group, name: "Grupo" }, overview: { avatar: { kind: "initials" }, spending: null },
    recentExpenses: [], settlements: [], balances: [],
  });
  expect(after.expenses).toEqual({});
  expect(after.expenseDetails).toEqual({});
  expect(after.ledgerRead).toEqual({});
  expect(selectMoneyRead(after, GROUP)).toBe("loading");
  expect(selectAggregateMoneyRead(after)).toBe("loading");
  expect(selectMyDebts(after)).toEqual([]);
  await paintCachedLedgers();
  const painted = reloaded.getState();
  expect(painted.ledgerRead[GROUP]).toEqual({ kind: "stale", lastSeq: confirmed.lastSeq });
  expect(painted.groups[GROUP]?.recentExpenses.map(({ id }) => id)).toEqual([CONFIRMED]);
  expect(painted.groups[GROUP]?.settlements.map(({ id }) => id)).toEqual([CONFIRMED_PAYMENT]);
  expect(painted.groups[GROUP]?.balances).toContainEqual({ kind: "user", participantId: ME, netCents: -375 });
  expect(painted.expenses[PENDING]).toBeUndefined();
  expect(selectMoneyRead(painted, GROUP)).toBe("loading");
  expect(selectMyDebts(painted)).toEqual([]);
  expect(selectPairEdgeCents(painted, GROUP, ME, PEER)).toBe(375);

  const retained = await loadGroupLedger(GROUP);
  expect(retained).toEqual(confirmed);
  assert(retained !== null);
  expect(optimisticLedgerState(retained.state)).toBe(retained.state);
  expect(await loadExpenseEnvelopes(CONFIRMED)).toHaveLength(1);
  expect(await loadExpenseEnvelopes(PENDING)).toEqual([]);
  await expect(refreshOffline(GROUP)).rejects.toBe(network);
  expect(selectMoneyRead(reloaded.getState(), GROUP)).toBe("error");
});

it("drops persisted Me pix key hints on hydration without touching identity or the owner marker", async () => {
  const namespace = getSupabaseStorageNamespace();
  const storage = createIdbStorage(`dividimos:${namespace}`, "app");
  const key = `dividimos-app:${namespace}`;
  await storage.setItem(
    key,
    JSON.stringify({
      version: 10,
      state: {
        me: {
          id: ME, name: "Ana", handle: "ana", avatarUrl: null, email: "ana@example.com",
          onboarded: true, notificationPreferences: {}, pixKeyType: "email", pixKeyHint: "an**@example.com",
        },
        lastBootstrappedAccountId: ME,
      },
    }),
  );
  vi.resetModules();
  const { useAppStore: reloaded } = await import("./app-store");
  await reloaded.persist.rehydrate();

  const live = reloaded.getState();
  expect(live.hydrated).toBe(true);
  expect(live.me).toEqual(me);
  expect(live.lastBootstrappedAccountId).toBe(ME);

  const raw = await storage.getItem(key);
  assert(raw !== null);
  expect(raw).toContain('"version":13');
  expect(raw).not.toContain("pixKeyType");
  expect(raw).not.toContain("pixKeyHint");
  const persisted = JSON.parse(raw) as { state: { me: unknown; lastBootstrappedAccountId: string | null } };
  expect(persisted.state.me).toEqual(me);
  expect(persisted.state.lastBootstrappedAccountId).toBe(ME);
});

it("keeps chat out of the durable snapshot and drops v11 chat text while keeping account preferences", async () => {
  const namespace = getSupabaseStorageNamespace();
  const storage = createIdbStorage(`dividimos:${namespace}`, "app");
  const key = `dividimos-app:${namespace}`;
  const account: Me = { ...me, notificationPreferences: { messages: false, nudges: true } };
  const cachedText = "Senha do wifi: churrasco";
  const preview = { senderId: PEER, createdAt: AT, sender: peer, erased: false, content: cachedText } as const;
  const cachedRow = { ...preview, id: CONFIRMED, clientId: CONFIRMED, groupId: GROUP };
  await storage.setItem(
    key,
    JSON.stringify({
      version: 11,
      state: {
        me: account,
        groups: {
          [GROUP]: groupSnapshotOf({
            meta: { ...meta, unreadCount: 4, lastMessage: preview }, money: EMPTY_GROUP_MONEY, viewerId: ME,
            moneyConfirmed: false,
          }),
        },
        groupOrder: [GROUP],
        activity: { readIds: [3], dismissedIds: [] },
        activityViewedAt: { [ME]: AT },
        conversations: {
          [GROUP]: {
            messages: [cachedRow], messageCursor: null, messagesComplete: true,
            events: [], eventCursor: null, eventsComplete: false, readWatermark: null,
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

  const live = reloaded.getState();
  expect(live.hydrated).toBe(true);
  expect(live.me).toEqual(account);
  expect(live.lastBootstrappedAccountId).toBe(ME);
  expect(live.groupOrder).toEqual([GROUP]);
  expect(live.groups[GROUP]).toMatchObject({
    group: { ...meta.group, name: "Grupo" }, members: meta.members, unreadCount: 4, lastMessage: null,
    overview: { avatar: { kind: "initials" } },
  });
  expect(live.activity.readIds).toEqual([3]);
  expect(live.activityViewedAt).toEqual({ [ME]: AT });
  expect(live.conversations).toEqual({});
  const migrated = await storage.getItem(key);
  assert(migrated !== null);
  expect(migrated).toContain('"version":13');
  expect(migrated).not.toContain(cachedText);

  const openedText = "Chego às oito";
  const opened: ChatMessage = { ...cachedRow, id: PENDING, clientId: PENDING, content: openedText };
  const locked: ChatMessage = { ...cachedRow, id: PAYMENT, clientId: PAYMENT, content: null, status: "locked" };
  live.applyLedgerMetadata([{ ...meta, unreadCount: 6, lastMessage: { ...preview, content: openedText } }]);
  live.applyConversation(GROUP, { kind: "broadcast", messages: [opened, locked], events: [] });
  expect(reloaded.getState().conversations[GROUP]?.messages).toHaveLength(2);

  const raw = await storage.getItem(key);
  assert(raw !== null);
  expect(raw).not.toContain(openedText);
  expect(raw).not.toContain(PAYMENT);
  const persisted = JSON.parse(raw) as { version: number; state: Record<string, unknown> };
  expect(persisted.version).toBe(13);
  expect(persisted.state).not.toHaveProperty("conversations");
  expect(persisted.state).toMatchObject({
    me: account,
    lastBootstrappedAccountId: ME,
    groups: { [GROUP]: { group: { ...meta.group, name: "Grupo" }, unreadCount: 6, lastMessage: null } },
  });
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
    group: { name: "Grupo" }, overview: { avatar: { kind: "initials" } },
  });
});
