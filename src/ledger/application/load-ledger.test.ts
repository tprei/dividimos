import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { fromPgBytea, toPgBytea } from "@/shared/kernel/bytes";
import { generateEncryptionKeyPair, importDecryptionKey } from "@/keys/infrastructure/key-wrapping";
import { generateIdentityKeyPair, importSigningKey, type KeyPairBytes } from "@/keys/infrastructure/signing";
import { saveAccountBundle, type UnlockedAccount } from "@/keys/infrastructure/key-storage";
import { accountBundleBytes } from "@/keys/infrastructure/labels";
import { getVerificationPin, setVerificationPin } from "@/keys/infrastructure/key-pin-storage";
import { wipeKeystore } from "@/keys/infrastructure/key-database";
import {
  openExpenseMoney,
  openSettlement,
  sealExpenseVersion,
  sealSettlement,
  type ExpenseVersionMetadata,
  type SealedExpenseVersion,
  type StoredSettlementEnvelope,
  type SettlementMetadata,
} from "@/ledger/infrastructure/fact-envelope";
import { foldGroupLedger, type GroupLedgerState } from "@/ledger/domain/fold";
import { balancesOf } from "../domain/group-balances";
import type { ContentV1, MoneyV1 } from "@/ledger/domain/facts";
import { rpc } from "@/shared/backend/rpc";
import { useKeyStore } from "@/keys/application/keys-store";
import { RequestError } from "@/shared/kernel/request-error";
import { epochKey } from "@/keys/application/epoch-keys";
import { readCachedContents, readCachedLedger, wipeLedgerCache } from "@/ledger/infrastructure/ledger-cache";
import { decodeDirectoryKeyRows } from "@/keys/infrastructure/key-directory-wire";
import {
  loadContentVersions,
  loadExpenseHistory,
  savePrefetchedContents,
  loadLedger,
  loadLedgerFrom,
  loadLedgerThrough,
} from "./load-ledger";
import { decodeLedgerSince } from "@/ledger/infrastructure/ledger-wire";
import { startNewSession } from "@/shared/backend/session";


vi.mock("@/shared/backend/rpc", () => ({
  rpc: vi.fn(),
  rpcVoid: vi.fn(),
  getSupabase: () => ({
    auth: { getSession: async () => ({ data: { session: { user: { id: ME } } } }) },
  }),
}));

const directoryFetch = vi.hoisted(() => ({
  rows: async (userIds: readonly string[]): Promise<unknown[]> => userIds.slice(0, 0),
}));

vi.mock("@/keys/application/epoch-keys", () => ({
  epochKey: vi.fn(),
}));
vi.mock("@/keys/application/trusted-keys", () => ({
  fetchDirectoryRows: (userIds: readonly string[]) => directoryFetch.rows(userIds),
}));

const uid = (n: number): string => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const gid = (n: number): string => `10000000-0000-0000-0000-${String(n).padStart(12, "0")}`;

const ME = uid(1);
const OTHER = uid(2);
const GROUP = gid(1);
const EXPENSE_A = gid(2);
const EXPENSE_B = gid(3);
const SETTLEMENT_ID = gid(4);
const OPERATION_ID = gid(5);
const CREATED_AT = "2026-11-02T12:00:00.000Z";

type DecodeFn = (raw: unknown) => { ok: true; value: unknown } | { ok: false; issue: unknown };

type IdentityEntry = { identity: KeyPairBytes; signingKey: CryptoKey };

// Every fixture in this file is a wire fact, and wire facts always carry seq.
type WireFactFixture = Record<string, unknown> & { seq: number };

let identities: Map<string, IdentityEntry>;
let directory: Set<string>;
let epochKeys: Map<string, CryptoKey>;
let sealEpochKey: CryptoKey;
let wireFacts: WireFactFixture[];
let sealedExpenseA: SealedExpenseVersion;
let sealedSettlement: StoredSettlementEnvelope | null;
let contentRows: Record<string, unknown>[];
let historyRows: Record<string, unknown>[];
let ledgerAfterSeqs: number[];
let contentArgs: unknown[];
let onLedgerPage: ((afterSeq: number) => void | Promise<void>) | null;
let onLedgerAnswer: (() => Promise<void>) | null;
let ownerAccount: UnlockedAccount;

function unlockOwner(): void {
  useKeyStore.setState({ account: ownerAccount });
}

vi.mocked(rpc).mockImplementation(async (name: string, args: unknown, decode: DecodeFn) => {
  switch (name) {
    case "get_ledger_since": {
      // The request shapes below are produced by this file's own callers.
      const request = args as { p_after_seq: number };
      ledgerAfterSeqs.push(request.p_after_seq);
      if (onLedgerPage !== null) await onLedgerPage(request.p_after_seq);
      const rest = wireFacts.filter((fact) => fact.seq > request.p_after_seq);
      const page = rest.slice(0, 2);
      const watermark = wireFacts.reduce((max, fact) => Math.max(max, fact.seq), 0);
      const decoded = decode({ facts: page, ledgerVersion: watermark, hasMore: rest.length > page.length });
      if (!decoded.ok) throw new RequestError("invalid_wire");
      if (onLedgerAnswer !== null) await onLedgerAnswer();
      return decoded.value;
    }
    case "get_account_keys": {
      const request = args as { p_user_ids: string[] };
      const rows = request.p_user_ids.flatMap((userId) => {
        const identity = identities.get(userId);
        if (!identity || !directory.has(userId)) return [];
        return [
          {
            userId,
            generation: 1,
            identityPublicKey: toPgBytea(identity.identity.publicRaw),
            encryptionPublicKey: toPgBytea(new Uint8Array(32).fill(9)),
            endorsement: null,
            createdAt: CREATED_AT,
            supersededAt: null,
          },
        ];
      });
      const decoded = decode(rows);
      if (!decoded.ok) throw new RequestError("invalid_wire");
      return decoded.value;
    }
    case "get_expense_content_versions": {
      contentArgs.push(args);
      const decoded = decode(contentRows);
      if (!decoded.ok) throw new RequestError("invalid_wire");
      return decoded.value;
    }
    case "get_expense_history": {
      const decoded = decode(historyRows);
      if (!decoded.ok) throw new RequestError("invalid_wire");
      return decoded.value;
    }
    default:
      throw new RequestError("unknown", { message: `unexpected rpc: ${name}` });
  }
});

vi.mocked(epochKey).mockImplementation(async (groupId: string, epoch: number) => {
  return epochKeys.get(`${groupId}:${epoch}`) ?? null;
});

function membershipWire(change: "invited" | "accepted" | "departed", seq: number, userId: string): WireFactFixture {
  return { kind: "membership", seq, groupId: GROUP, userId, change, createdAt: CREATED_AT };
}

function moneyFor(shares: number[], payerIndex: number): MoneyV1 {
  return {
    v: 1,
    expenseType: "itemized",
    totalCents: 1000,
    participants: [
      { kind: "user", userId: ME },
      { kind: "user", userId: OTHER },
    ],
    shares,
    payers: [{ participantIndex: payerIndex, amountCents: 1000 }],
    assignmentRoomId: null,
  };
}

function contentFor(title: string): ContentV1 {
  return {
    v: 1,
    title,
    merchantName: "Restaurante Bom",
    occurredOn: "2026-11-01",
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    items: [
      {
        description: "Prato feito",
        quantityMilliunits: 2000,
        unitPriceCents: 400,
        totalPriceCents: 800,
        icon: null,
      },
    ],
    itemAssignments: null,
    splitMethod: "equal",
  };
}

async function sealExpense(input: {
  expenseId: string;
  seq: number;
  versionNo: number;
  authorId: string;
  prevHash: Uint8Array;
  money: MoneyV1;
  content: ContentV1;
}): Promise<SealedExpenseVersion> {
  const metadata: ExpenseVersionMetadata = {
    kind: "expense_version",
    seq: input.seq,
    groupId: GROUP,
    expenseId: input.expenseId,
    versionNo: input.versionNo,
    authorId: input.authorId,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    lifecycle: "active",
    participantUserIds: [ME, OTHER],
    guestIds: [],
    createdAt: CREATED_AT,
  };
  return sealExpenseVersion({
    metadata,
    money: input.money,
    content: input.content,
    epochKey: sealEpochKey,
    signingKey: identities.get(input.authorId)!.signingKey,
    prevHash: input.prevHash,
  });
}

async function sealSettlementFact(seq: number): Promise<StoredSettlementEnvelope> {
  const metadata: SettlementMetadata = {
    kind: "settlement",
    seq,
    groupId: GROUP,
    settlementId: SETTLEMENT_ID,
    operationId: OPERATION_ID,
    fromKind: "user",
    fromId: OTHER,
    toUserId: ME,
    authorId: OTHER,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    createdAt: CREATED_AT,
  };
  const sealed = await sealSettlement({
    metadata,
    money: { v: 1, amountCents: 300, allowOverpay: false },
    epochKey: sealEpochKey,
    signingKey: identities.get(OTHER)!.signingKey,
  });
  return { ...sealed, allowOverpay: false, bill: null };
}

function expenseWireFact(sealed: SealedExpenseVersion): WireFactFixture {
  return {
    kind: "expense_version",
    seq: sealed.seq,
    groupId: sealed.groupId,
    expenseId: sealed.expenseId,
    versionNo: sealed.versionNo,
    authorId: sealed.authorId,
    authorGeneration: sealed.authorGeneration,
    epoch: sealed.epoch,
    schemaVersion: sealed.schemaVersion,
    lifecycle: sealed.lifecycle,
    participantUserIds: sealed.participantUserIds,
    guestIds: sealed.guestIds,
    createdAt: sealed.createdAt,
    moneyCt: toPgBytea(sealed.moneyCt),
    contentHash: toPgBytea(sealed.contentHash),
    prevHash: toPgBytea(sealed.prevHash),
    signature: toPgBytea(sealed.signature),
  };
}

function historyWireRow(sealed: SealedExpenseVersion): Record<string, unknown> {
  const fields = expenseWireFact(sealed);
  delete fields.kind;
  return { ...fields, contentCt: toPgBytea(sealed.contentCt) };
}

function settlementWireFact(sealed: StoredSettlementEnvelope): WireFactFixture {
  return {
    ...sealed,
    moneyCt: toPgBytea(sealed.moneyCt),
    signature: toPgBytea(sealed.signature),
  };
}

function flipSignature(wire: WireFactFixture): WireFactFixture {
  const encoded = wire.signature;
  if (typeof encoded !== "string") throw new Error("fixture fact has no signature");
  const signature = fromPgBytea(encoded);
  signature[signature.length - 1] ^= 0xff;
  return { ...wire, signature: toPgBytea(signature) };
}

async function buildMembershipFacts(): Promise<WireFactFixture[]> {
  return [
    membershipWire("invited", 1, ME),
    membershipWire("accepted", 2, ME),
    membershipWire("invited", 3, OTHER),
    membershipWire("accepted", 4, OTHER),
  ];
}

async function buildExpenseAFact(): Promise<WireFactFixture> {
  sealedExpenseA = await sealExpense({
    expenseId: EXPENSE_A,
    seq: 5,
    versionNo: 1,
    authorId: ME,
    prevHash: new Uint8Array(32),
    money: moneyFor([400, 600], 0),
    content: contentFor("Almoço de equipe"),
  });
  return expenseWireFact(sealedExpenseA);
}

async function appendSettlementFact(): Promise<void> {
  sealedSettlement = await sealSettlementFact(6);
  wireFacts.push(settlementWireFact(sealedSettlement));
}

async function unlockEpoch(): Promise<void> {
  epochKeys.set(`${GROUP}:1`, sealEpochKey);
}

async function storeOwnerKeysUnopened(): Promise<void> {
  const encryption = await generateEncryptionKeyPair();
  await saveAccountBundle({
    userId: ME,
    generation: 1,
    bundle: accountBundleBytes(
      ME, 1, identities.get(ME)!.identity.privatePkcs8, encryption.privatePkcs8, generateSymmetricKeyBytes(),
    ),
  });
  useKeyStore.getState().reset();
}

function holdLedgerPage(afterSeq: number) {
  const reached = Promise.withResolvers<void>();
  const response = Promise.withResolvers<void>();
  onLedgerPage = (cursor) => {
    if (cursor !== afterSeq) return;
    onLedgerPage = null;
    reached.resolve();
    return response.promise;
  };
  return { reached: reached.promise, reject: response.reject };
}

function stateJson(state: GroupLedgerState): Record<string, unknown> {
  return {
    lastSeq: state.lastSeq,
    members: Object.fromEntries(state.members),
    departedUserIds: [...state.departedUserIds],
    expenses: Object.fromEntries(state.expenses),
    settlements: Object.fromEntries(state.settlements),
    voidVerdicts: Object.fromEntries(state.voidVerdicts),
    guestOwners: Object.fromEntries(state.guestOwners),
    guestClaims: Object.fromEntries(state.guestClaims),
    guestLabels: Object.fromEntries(state.guestLabels),
    rawNets: Object.fromEntries(state.rawNets),
  };
}

describe("ledger read", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    startNewSession();
    identities = new Map();
    directory = new Set();
    directoryFetch.rows = (userIds) =>
      rpc("get_account_keys", { p_user_ids: [...userIds] }, decodeDirectoryKeyRows);
    epochKeys = new Map();
    wireFacts = [];
    sealedSettlement = null;
    contentRows = [];
    historyRows = [];
    ledgerAfterSeqs = [];
    contentArgs = [];
    onLedgerPage = null;
    onLedgerAnswer = null;
    sealEpochKey = await importAeadKey(generateSymmetricKeyBytes());
    await wipeKeystore(ME);
    await wipeLedgerCache();
    for (const userId of [ME, OTHER]) {
      const identity = await generateIdentityKeyPair();
      identities.set(userId, { identity, signingKey: await importSigningKey(identity.privatePkcs8) });
      directory.add(userId);
    }
    useKeyStore.getState().reset();
    const ownerEncryption = await generateEncryptionKeyPair();
    ownerAccount = {
      userId: ME,
      generation: 1,
      identityPublicRaw: identities.get(ME)!.identity.publicRaw,
      encryptionPublicRaw: ownerEncryption.publicRaw,
      signingKey: identities.get(ME)!.signingKey,
      decryptionKey: await importDecryptionKey(ownerEncryption.privatePkcs8),
      selfDataKey: await importAeadKey(generateSymmetricKeyBytes()),
      receiptDigestKey: new Uint8Array(32),
      vendorDataKey: await importAeadKey(generateSymmetricKeyBytes()),
    };
    useKeyStore.setState({ account: ownerAccount });
  });

  it("folds a prefetched page at the cache cursor without reading the stream", async () => {
    await unlockEpoch();
    const facts = [...(await buildMembershipFacts()), await buildExpenseAFact()];
    const page = decodeLedgerSince({ facts, ledgerVersion: 5, hasMore: false });
    if (!page.ok) throw new Error("invalid ledger fixture");

    const result = await loadLedgerFrom(GROUP, { afterSeq: 0, page: page.value });

    expect(ledgerAfterSeqs).toEqual([]);
    expect(result.lastSeq).toBe(5);
    expect(result.state.expenses.get(EXPENSE_A)?.current?.versionNo).toBe(1);
  });

  describe("with a page asked for before another read moved the phone's position to 4", () => {
    async function readFrom(prefetched: { afterSeq: number; facts: WireFactFixture[]; ledgerVersion: number; hasMore: boolean }) {
      await unlockEpoch();
      wireFacts = await buildMembershipFacts();
      await loadLedger(GROUP);
      ledgerAfterSeqs.length = 0;
      wireFacts.push(await buildExpenseAFact());
      const { afterSeq, ...raw } = prefetched;
      const page = decodeLedgerSince(raw);
      if (!page.ok) throw new Error("invalid ledger fixture");
      return loadLedgerFrom(GROUP, { afterSeq, page: page.value });
    }

    it("folds only the facts after that position, without a request", async () => {
      const facts = [...(await buildMembershipFacts()), await buildExpenseAFact()];

      const result = await readFrom({ afterSeq: 0, facts, ledgerVersion: 5, hasMore: false });

      expect(ledgerAfterSeqs).toEqual([]);
      expect(result.lastSeq).toBe(5);
      expect(result.state.expenses.get(EXPENSE_A)?.current?.versionNo).toBe(1);
      expect(stateJson((await readCachedLedger(GROUP))!.state)).toEqual(stateJson(result.state));
    });

    it("sends no request when the page ends at that position", async () => {
      const facts = await buildMembershipFacts();

      const result = await readFrom({ afterSeq: 0, facts, ledgerVersion: 4, hasMore: false });

      expect(ledgerAfterSeqs).toEqual([]);
      expect(result.lastSeq).toBe(4);
    });

    it.each([
      ["it ends before that position", { afterSeq: 0, kept: 2, ledgerVersion: 2, hasMore: false }],
      ["it stops short of that position with more to come", { afterSeq: 0, kept: 2, ledgerVersion: 5, hasMore: true }],
      ["it starts after that position", { afterSeq: 5, kept: 0, ledgerVersion: 5, hasMore: false }],
    ])("reads from that position when %s", async (_why, { kept, ...page }) => {
      const facts = (await buildMembershipFacts()).slice(0, kept);

      const result = await readFrom({ ...page, facts });

      expect(ledgerAfterSeqs).toEqual([4]);
      expect(result.lastSeq).toBe(5);
    });
  });

  it("caches prefetched content only when the matching envelope can open it", async () => {
    await unlockEpoch();
    wireFacts = [...(await buildMembershipFacts()), await buildExpenseAFact()];
    await loadLedger(GROUP);
    const row = {
      expenseId: EXPENSE_A,
      versionNo: 1,
      epoch: 1,
      contentCt: sealedExpenseA.contentCt,
      createdAt: CREATED_AT,
    };

    await savePrefetchedContents(GROUP, [row, { ...row, expenseId: EXPENSE_B }]);

    const cached = await readCachedContents([EXPENSE_A, EXPENSE_B]);
    expect(cached.get(EXPENSE_A)?.get(1)).toEqual(contentFor("Almoço de equipe"));
    expect(cached.has(EXPENSE_B)).toBe(false);
    expect(contentArgs).toEqual([]);
  });

  it("folds a multi-page sync to the expected balances", async () => {
    await unlockEpoch();
    wireFacts = [...(await buildMembershipFacts()), await buildExpenseAFact()];
    await appendSettlementFact();
    const result = await loadLedger(GROUP);
    expect(ledgerAfterSeqs).toEqual([0, 2, 4]);
    expect(result.lastSeq).toBe(6);
    expect(result.blockedAtSeq).toBeNull();
    expect(balancesOf(result.state)).toEqual([
      { kind: "user", participantId: ME, netCents: 300 },
      { kind: "user", participantId: OTHER, netCents: -300 },
    ]);
    expect(result.state.settlements.get(SETTLEMENT_ID)?.valid).toBe(true);
    expect(result.state.settlements.get(SETTLEMENT_ID)?.voided).toBe(false);
    expect(result.state.expenses.get(EXPENSE_A)?.current?.versionNo).toBe(1);
    const cached = await readCachedLedger(GROUP);
    expect(cached!.lastSeq).toBe(6);
    expect(cached!.blockedAtSeq).toBeNull();
    expect(stateJson(cached!.state)).toEqual(stateJson(result.state));
  });

  it("keeps a forged signature fact invalid without blocking", async () => {
    await unlockEpoch();
    wireFacts = [...(await buildMembershipFacts()), flipSignature(await buildExpenseAFact())];
    await appendSettlementFact();
    const result = await loadLedger(GROUP);
    expect(result.blockedAtSeq).toBeNull();
    expect(result.lastSeq).toBe(6);
    const expense = result.state.expenses.get(EXPENSE_A);
    expect(expense?.versions[0]?.valid).toBe(false);
    expect(expense?.invalidLatest).toBe(true);
    expect(expense?.creatorId).toBeNull();
    expect(balancesOf(result.state)).toEqual([]);
  });

  it("blocks on a missing epoch key and resumes into the same state as an unblocked phone", async () => {
    wireFacts = [...(await buildMembershipFacts()), await buildExpenseAFact()];
    await appendSettlementFact();
    const blocked = await loadLedger(GROUP);
    expect(blocked.blockedAtSeq).toBe(5);
    expect(blocked.lastSeq).toBe(4);
    expect(blocked.state.members.get(ME)).toBe("accepted");
    expect(blocked.state.expenses.has(EXPENSE_A)).toBe(false);
    expect(ledgerAfterSeqs).toEqual([0, 2, 4]);

    await unlockEpoch();
    const resumed = await loadLedger(GROUP);
    expect(resumed.blockedAtSeq).toBeNull();
    expect(resumed.lastSeq).toBe(6);
    expect(ledgerAfterSeqs).toEqual([0, 2, 4, 4]);
    const expected = foldGroupLedger(GROUP, [
      { kind: "membership", seq: 1, groupId: GROUP, userId: ME, change: "invited", createdAt: CREATED_AT },
      { kind: "membership", seq: 2, groupId: GROUP, userId: ME, change: "accepted", createdAt: CREATED_AT },
      { kind: "membership", seq: 3, groupId: GROUP, userId: OTHER, change: "invited", createdAt: CREATED_AT },
      { kind: "membership", seq: 4, groupId: GROUP, userId: OTHER, change: "accepted", createdAt: CREATED_AT },
      await openExpenseMoney(sealedExpenseA, sealEpochKey, identities.get(ME)!.identity.publicRaw),
      await openSettlement(sealedSettlement!, sealEpochKey, identities.get(OTHER)!.identity.publicRaw),
    ]);
    expect(stateJson(resumed.state)).toEqual(stateJson(expected));
  });

  it("declines author pinning until an account is unlocked and resumes after", async () => {
    await unlockEpoch();
    wireFacts = [...(await buildMembershipFacts()), await buildExpenseAFact()];
    await appendSettlementFact();
    useKeyStore.setState({ account: null, status: "needs_unlock" });

    const declined = await loadLedger(GROUP);
    expect(declined.blockedAtSeq).toBe(5);
    expect(declined.lastSeq).toBe(4);
    expect(await getVerificationPin(ME, ME, 1)).toBeNull();

    unlockOwner();
    const resumed = await loadLedger(GROUP);
    expect(resumed.blockedAtSeq).toBeNull();
    expect(resumed.lastSeq).toBe(6);
    expect((await getVerificationPin(ME, ME, 1))?.identityPublicRaw).toEqual(identities.get(ME)?.identity.publicRaw);
  });

  it("opens every fact when the read starts before this device's keys are loaded", async () => {
    await unlockEpoch();
    wireFacts = [...(await buildMembershipFacts()), await buildExpenseAFact()];
    await storeOwnerKeysUnopened();

    const entry = await loadLedger(GROUP);

    expect(entry.blockedAtSeq).toBeNull();
    expect(entry.lastSeq).toBe(5);
  });

  it("verifies a bill's history when the read starts before this device's keys are loaded", async () => {
    await unlockEpoch();
    await buildExpenseAFact();
    historyRows = [historyWireRow(sealedExpenseA)];
    await storeOwnerKeysUnopened();

    const history = await loadExpenseHistory(EXPENSE_A);

    expect(history.versions.map(({ signatureValid }) => signatureValid)).toEqual([true]);
    expect(history.contents.get(1)?.title).toBe("Almoço de equipe");
  });

  it("reports a bill as locked, never as unreadable, on a phone without its keys", async () => {
    await unlockEpoch();
    await buildExpenseAFact();
    historyRows = [historyWireRow(sealedExpenseA)];
    useKeyStore.setState({ account: null, status: "needs_unlock" });

    await expect(loadExpenseHistory(EXPENSE_A)).rejects.toMatchObject({ code: "group_locked" });
  });

  it("reports a blocked ack differently from a group-version gap with no fact", async () => {
    wireFacts = [...(await buildMembershipFacts()), await buildExpenseAFact()];
    await expect(loadLedgerThrough(GROUP, 5)).rejects.toMatchObject({ code: "group_locked" });
    await unlockEpoch();
    await expect(loadLedgerThrough(GROUP, 6)).rejects.toMatchObject({ code: "invalid_wire" });
    await expect(loadLedgerThrough(GROUP, 5)).resolves.toMatchObject({ lastSeq: 5 });
  });

  it("blocks facts signed by a key that contradicts this device's pin for that generation", async () => {
    await unlockEpoch();
    wireFacts = [...(await buildMembershipFacts()), await buildExpenseAFact()];
    const stranger = await generateIdentityKeyPair();
    await setVerificationPin(ME, { userId: ME, generation: 1, identityPublicRaw: stranger.publicRaw });

    const blocked = await loadLedger(GROUP);
    expect(blocked.blockedAtSeq).toBe(5);
    expect(blocked.lastSeq).toBe(4);
    expect(blocked.state.expenses.has(EXPENSE_A)).toBe(false);

    const again = await loadLedger(GROUP);
    expect(again.blockedAtSeq).toBe(5);
  });

  it.each([
    ["opens its facts without asking the directory", (fact: WireFactFixture) => fact, []],
    ["folds a forged fact as invalid once the directory confirms the pin", flipSignature, ["get_account_keys"]],
  ])("trusts the key it pinned for an author: %s", async (_label, change, lookups) => {
    await unlockEpoch();
    wireFacts = [...(await buildMembershipFacts()), change(await buildExpenseAFact())];
    await setVerificationPin(ME, {
      userId: ME, generation: 1, identityPublicRaw: identities.get(ME)!.identity.publicRaw,
    });

    const read = await loadLedger(GROUP);

    expect(read.blockedAtSeq).toBeNull();
    expect(read.state.expenses.get(EXPENSE_A)?.versions[0]?.valid).toBe(lookups.length === 0);
    expect(vi.mocked(rpc).mock.calls.map(([name]) => name).filter((name) => name === "get_account_keys")).toEqual(lookups);
  });

  it("pins an author's key on first sight", async () => {
    await unlockEpoch();
    wireFacts = [...(await buildMembershipFacts()), await buildExpenseAFact()];
    const first = await loadLedger(GROUP);
    expect(first.blockedAtSeq).toBeNull();
    expect((await getVerificationPin(ME, ME, 1))?.identityPublicRaw).toEqual(identities.get(ME)?.identity.publicRaw);
  });

  it("verifies contents against the cached envelope and rejects a swapped ciphertext", async () => {
    await unlockEpoch();
    wireFacts = [...(await buildMembershipFacts()), await buildExpenseAFact()];
    const expenseB = await sealExpense({
      expenseId: EXPENSE_B,
      seq: 6,
      versionNo: 1,
      authorId: ME,
      prevHash: new Uint8Array(32),
      money: moneyFor([500, 500], 1),
      content: contentFor("Jantar de equipe"),
    });
    const coffee = {
      expenseId: gid(6),
      seq: 7,
      versionNo: 1,
      authorId: ME,
      prevHash: new Uint8Array(32),
      money: moneyFor([500, 500], 1),
    };
    const expenseC = await sealExpense({ ...coffee, content: contentFor("Café") });
    const rewrittenC = await sealExpense({ ...coffee, content: contentFor("Outro título") });
    wireFacts.push(expenseWireFact(expenseB), expenseWireFact(expenseC));
    await loadLedger(GROUP);
    const row = { versionNo: 1, epoch: 1, contentCt: toPgBytea(sealedExpenseA.contentCt), createdAt: CREATED_AT };
    contentRows = [
      { ...row, expenseId: EXPENSE_A },
      { ...row, expenseId: EXPENSE_B },
      { ...row, expenseId: gid(6), contentCt: toPgBytea(rewrittenC.contentCt) },
      { ...row, expenseId: gid(7) },
    ];
    const versions = contentRows.map(({ expenseId }) => ({ expenseId: String(expenseId), versionNo: 1 }));

    const opened = await loadContentVersions(GROUP, versions);

    expect(opened).toEqual([
      { groupId: GROUP, expenseId: EXPENSE_A, versionNo: 1, content: contentFor("Almoço de equipe") },
    ]);
    expect(contentArgs).toEqual([{ p_group_id: GROUP, p_versions: versions }]);
    const persisted = await readCachedContents([EXPENSE_A, EXPENSE_B, gid(6)]);
    expect([...persisted.keys()]).toEqual([EXPENSE_A]);
  });

  it("builds history and detects a missing version in the chain", async () => {
    await unlockEpoch();
    const epochKeyValue = sealEpochKey;
    const signingKey = identities.get(ME)!.signingKey;
    const sealed = [] as SealedExpenseVersion[];
    const titles = ["Primeira", "Segunda", "Terceira"];
    let prevHash: Uint8Array = new Uint8Array(32);
    for (let versionNo = 1; versionNo <= 3; versionNo++) {
      const version = await sealExpenseVersion({
        metadata: {
          kind: "expense_version",
          seq: 4 + versionNo,
          groupId: GROUP,
          expenseId: EXPENSE_A,
          versionNo,
          authorId: ME,
          authorGeneration: 1,
          epoch: 1,
          schemaVersion: 1,
          lifecycle: "active",
          participantUserIds: [ME, OTHER],
          guestIds: [],
          createdAt: CREATED_AT,
        },
        money: moneyFor([400, 600], 0),
        content: contentFor(titles[versionNo - 1]),
        epochKey: epochKeyValue,
        signingKey,
        prevHash,
      });
      sealed.push(version);
      prevHash = version.versionHash;
    }
    historyRows = sealed.map(historyWireRow);
    const full = await loadExpenseHistory(EXPENSE_A);
    expect(full.chainValid).toBe(true);
    expect(full.versions).toHaveLength(3);
    expect(full.versions[0].signatureValid).toBe(true);
    expect(full.versions[0].money?.totalCents).toBe(1000);
    expect(full.contents.size).toBe(3);
    expect(full.contents.get(2)?.title).toBe("Segunda");

    historyRows = [historyWireRow(sealed[0]), historyWireRow(sealed[2])];
    const broken = await loadExpenseHistory(EXPENSE_A);
    expect(broken.chainValid).toBe(false);
    expect(broken.versions).toHaveLength(2);
    expect(broken.versions.map((version) => version.versionNo)).toEqual([1, 3]);
    expect(broken.contents.get(3)?.title).toBe("Terceira");
  });

  it("writes nothing when the auth generation changes mid-sync", async () => {
    await unlockEpoch();
    wireFacts = [...(await buildMembershipFacts()), await buildExpenseAFact()];
    onLedgerPage = () => {
      startNewSession();
    };
    const result = await loadLedger(GROUP);
    expect(await readCachedLedger(GROUP)).toBeNull();
    expect(result.state.lastSeq).toBe(0);
  });

  it("lets queued triggers finish a sync after a held page fails", async () => {
    await unlockEpoch();
    wireFacts = [...(await buildMembershipFacts()), await buildExpenseAFact()];
    await appendSettlementFact();
    const held = holdLedgerPage(2);
    const first = loadLedger(GROUP);
    await held.reached;
    const confirm = loadLedgerThrough(GROUP, 6);
    const refresh = loadLedger(GROUP);
    expect(ledgerAfterSeqs).toEqual([0, 2]);

    const failed = expect(first).rejects.toMatchObject({ code: "network" });
    held.reject(new RequestError("network"));
    await failed;
    const [confirmed, refreshed] = await Promise.all([confirm, refresh]);
    expect(ledgerAfterSeqs).toEqual([0, 2, 2, 4]);
    expect(refreshed).toBe(confirmed);
    expect(confirmed).toMatchObject({ lastSeq: 6, blockedAtSeq: null });
    expect(balancesOf(confirmed.state)).toEqual([
      { kind: "user", participantId: ME, netCents: 300 },
      { kind: "user", participantId: OTHER, netCents: -300 },
    ]);
    expect(await readCachedLedger(GROUP)).toEqual(confirmed);
  });

  it("does not start a retired auth's queued read after its predecessor fails", async () => {
    wireFacts = await buildMembershipFacts();
    const held = holdLedgerPage(0);
    const first = loadLedger(GROUP);
    await held.reached;
    const retired = loadLedgerThrough(GROUP, 4);
    startNewSession();
    const current = await loadLedger(GROUP);
    expect(current.lastSeq).toBe(4);

    const failed = expect(first).rejects.toMatchObject({ code: "network" });
    const retiredResult = expect(retired).rejects.toMatchObject({ code: "unauthenticated" });
    held.reject(new RequestError("network"));
    await Promise.all([failed, retiredResult]);
    expect(ledgerAfterSeqs).toEqual([0, 0, 2]);
    expect(await readCachedLedger(GROUP)).toEqual(current);
  });

  it("advances for a higher minimum sequence and shares it with a lower one", async () => {
    wireFacts = [...(await buildMembershipFacts()), await buildExpenseAFact()];
    const [first, higher, lower] = await Promise.all([
      loadLedgerThrough(GROUP, 2),
      loadLedgerThrough(GROUP, 4),
      loadLedgerThrough(GROUP, 3),
    ]);
    expect(first.lastSeq).toBe(2);
    expect(higher.lastSeq).toBe(4);
    expect(lower).toBe(higher);
    expect(ledgerAfterSeqs).toEqual([0, 2]);
  });

  it("clears a cache whose watermark the server has rolled back and refolds the server ledger", async () => {
    wireFacts = [...(await buildMembershipFacts()), await buildExpenseAFact()];
    await loadLedger(GROUP);
    wireFacts = wireFacts.slice(0, 1);
    const entry = await loadLedger(GROUP);
    expect(entry.lastSeq).toBe(wireFacts[0].seq);
  });

  it("keeps the cache when a single read reports a lower watermark than a later read", async () => {
    await unlockEpoch();
    wireFacts = [...(await buildMembershipFacts()), await buildExpenseAFact()];
    const full = wireFacts;
    const cachedSeq = full[full.length - 1].seq;
    await loadLedger(GROUP);
    let reads = 0;
    onLedgerPage = () => {
      reads += 1;
      wireFacts = reads === 1 ? full.slice(0, 1) : full;
    };
    const before = ledgerAfterSeqs.length;
    try {
      const entry = await loadLedger(GROUP);
      expect(entry.lastSeq).toBe(cachedSeq);
      expect(ledgerAfterSeqs.slice(before)).toEqual([cachedSeq, cachedSeq]);
    } finally {
      onLedgerPage = null;
    }
  });

  it("coalesces concurrent syncs for the same group", async () => {
    await unlockEpoch();
    wireFacts = [...(await buildMembershipFacts()), await buildExpenseAFact()];
    await appendSettlementFact();
    const [first, second] = await Promise.all([loadLedger(GROUP), loadLedger(GROUP)]);
    expect(ledgerAfterSeqs).toEqual([0, 2, 4]);
    expect(second).toBe(first);
    expect(first.lastSeq).toBe(6);
  });

  it("asks again for a caller that arrived after the last page was asked, and shares that read with the ones queued", async () => {
    await unlockEpoch();
    wireFacts = await buildMembershipFacts();
    await loadLedger(GROUP);
    ledgerAfterSeqs.length = 0;
    const reached = Promise.withResolvers<void>();
    const arrival = Promise.withResolvers<void>();
    onLedgerAnswer = () => {
      onLedgerAnswer = null;
      reached.resolve();
      return arrival.promise;
    };

    const first = loadLedger(GROUP);
    await reached.promise;
    wireFacts.push(await buildExpenseAFact());
    const second = loadLedger(GROUP);
    const third = loadLedger(GROUP);
    arrival.resolve();

    expect((await first).lastSeq).toBe(4);
    expect((await second).lastSeq).toBe(5);
    expect(await third).toBe(await second);
    expect(ledgerAfterSeqs).toEqual([4, 4]);
  });
});
