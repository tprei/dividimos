import "fake-indexeddb/auto";
import { assert, expect, it, vi } from "vitest";
import { importAeadKey } from "@/lib/e2ee/aead";
import { generateEncryptionKeyPair, importDecryptionKey } from "@/lib/e2ee/hpke";
import { generateIdentityKeyPair, importSigningKey } from "@/lib/e2ee/identity";
import { createIdbStorage } from "@/lib/idb-storage";
import { openExpenseMoney, sealExpenseVersion } from "@/lib/ledger/facts/envelope";
import { foldGroupLedger } from "@/lib/ledger/facts/fold";
import type { ContentV1, DecryptedFact, DecryptedMembership, MoneyV1 } from "@/lib/ledger/facts/types";
import { getSupabaseStorageNamespace } from "@/lib/supabase/client";
import { rpc } from "@/lib/sync/client";
import { publishLedgerOverlay, refreshLedgerProjection } from "@/lib/sync/encrypted-ledger-refresh";
import { currentEpochKey } from "@/lib/sync/keys";
import { FOLD_VERSION, saveContents, saveGroupLedger, type CachedGroupLedger } from "@/lib/sync/ledger-cache";
import { stageLedgerFact } from "@/lib/sync/ledger-optimistic";
import { syncGroupLedger } from "@/lib/sync/ledger-read";
import { appendNewExpense } from "@/lib/sync/ledger-write";
import type { GroupLedgerMetadata, Me } from "@/types/ledger";
import { useAppStore } from "./app-store";
import { useKeyStore } from "./key-store";

vi.mock("@/lib/sync/client", () => ({ rpc: vi.fn(), getAuthGeneration: () => 1 }));
vi.mock("@/lib/sync/keys", () => ({
  currentEpochKey: vi.fn(),
  withCurrentEpoch: (_groupId: string, write: () => Promise<unknown>) => write(),
}));
vi.mock("@/lib/sync/ledger-read", () => ({
  syncGroupLedger: vi.fn(), loadContentVersions: vi.fn(), loadExpenseHistory: vi.fn(),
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
  pixKeyType: null, pixKeyHint: null, onboarded: true, notificationPreferences: {},
};
const peer = { id: PEER, name: "Bia", handle: "bia", avatarUrl: null, isBot: false };
const meta: GroupLedgerMetadata = {
  group: { id: GROUP, name: "Viagem", kind: "group", creatorId: ME, dmUserA: null, dmUserB: null, ledgerVersion: 3, createdAt: AT },
  dmCounterparty: null, dmState: "normal",
  members: [me, peer].map((user) => ({ groupId: GROUP, userId: user.id, status: "accepted", invitedBy: null, acceptedAt: AT, user })),
  lastEventId: 3, unreadCount: 0, lastMessage: null, lastActivityAt: AT, archivedAt: null,
  financialHistorySharedAt: null, formerMembers: [], avatar: { kind: "emoji", emoji: "🍉" },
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
    if (name === "get_group_ledger_metadata") return meta;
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
  expect(before.ledgerRead[GROUP]).toEqual({ kind: "ready", lastSeq: confirmed.lastSeq });
  const settled = before.groups[GROUP]?.settlements.map(({ id }) => id);
  expect(settled).toHaveLength(2);
  expect(settled).toEqual(expect.arrayContaining([PAYMENT, CONFIRMED_PAYMENT]));
  expect(before.groups[GROUP]?.recentExpenses.map(({ id }) => id)).toEqual(expect.arrayContaining([PENDING, CONFIRMED]));
  expect(before.expenses[PENDING]?.title).toBe("Café");
  expect(before.groups[GROUP]?.balances).toContainEqual({ kind: "user", participantId: ME, netCents: -750 });

  const namespace = getSupabaseStorageNamespace();
  const raw = await createIdbStorage(`dividimos:${namespace}`, "app").getItem(`dividimos-app:${namespace}`);
  expect(raw).toContain('"version":10');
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
    group: meta.group, overview: { avatar: meta.avatar, spending: null },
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
  expect(painted.ledgerRead[GROUP]).toEqual({ kind: "ready", lastSeq: confirmed.lastSeq });
  expect(painted.groups[GROUP]?.recentExpenses.map(({ id }) => id)).toEqual([CONFIRMED]);
  expect(painted.groups[GROUP]?.settlements.map(({ id }) => id)).toEqual([CONFIRMED_PAYMENT]);
  expect(painted.groups[GROUP]?.balances).toContainEqual({ kind: "user", participantId: ME, netCents: -375 });
  expect(painted.expenses[PENDING]).toBeUndefined();
  expect(selectMoneyRead(painted, GROUP)).toBe("ready");
  expect(selectMyDebts(painted).map(({ groupId }) => groupId)).toEqual([GROUP]);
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