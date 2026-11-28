import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { importAeadKey } from "@/lib/e2ee/aead";
import { encodeMoneyV1 } from "@/lib/ledger/facts/codec";
import { foldGroupLedger } from "@/lib/ledger/facts/fold";
import type {
  ContentV1, DecryptedExpenseVersion, DecryptedFact, DecryptedGuestClaim, MoneyV1,
} from "@/lib/ledger/facts/types";
import {
  conversationReadKey, expensePageReadKey, expenseReadKey, groupReadKey,
  openAssignmentRoomsReadKey, settlementReadKey, useAppStore,
} from "@/stores/app-store";
import type { AssignmentRoomSummary } from "@/types/assignment-room";
import type {
  GroupLedgerMetadata, GroupMember, LedgerEvent, LedgerExpenseContext, LedgerPosition, Me, MemberStatus,
} from "@/types/ledger";
import { getAuthGeneration, rpc } from "./client";
import {
  fenceDroppedGroupReads, loadLedgerActivity, loadLedgerConversation, loadMoreLedgerExpenses,
  paintCachedLedgers, publishLedgerOverlay,
  refreshLedgerExpense, refreshLedgerProjection, refreshLedgerSettlement, refreshLockedLedgers, requireReadyLedger,
  syncVisibleLedgers,
} from "./encrypted-ledger-refresh";
import { LedgerError } from "./errors";
import { currentEpochKey, requestKeyringSync, sessionUserId } from "./keys";
import { deleteGroupLedger, FOLD_VERSION, loadContents, loadGroupLedger, type CachedGroupLedger } from "./ledger-cache";
import type * as LedgerCache from "./ledger-cache";
import { stageLedgerFact } from "./ledger-optimistic";
import { loadContentVersions, loadExpenseHistory, syncGroupLedger, type ExpenseHistory } from "./ledger-read";
import { invalidateReadAttempts } from "./read-attempt";
import { refreshGroup } from "./refresh";

vi.mock("./client", () => ({ rpc: vi.fn(), getAuthGeneration: vi.fn() }));
vi.mock("./keys", () => ({ currentEpochKey: vi.fn(), requestKeyringSync: vi.fn(), sessionUserId: vi.fn() }));
vi.mock("./ledger-read", () => ({ syncGroupLedger: vi.fn(), loadContentVersions: vi.fn(), loadExpenseHistory: vi.fn() }));
vi.mock("./ledger-cache", async (importOriginal) => ({
  ...(await importOriginal<typeof LedgerCache>()),
  loadContents: vi.fn(),
  deleteGroupLedger: vi.fn(),
  loadGroupLedger: vi.fn(),
}));

const AT = "2026-11-02T10:00:00.000Z";
const ME_ID = "00000000-0000-4000-8000-000000000001";
const PEER = "00000000-0000-4000-8000-000000000002";
const groupId = (n: number): string => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const EXPENSE = "30000000-0000-4000-8000-000000000001";
const GUEST_EXPENSE = "30000000-0000-4000-8000-000000000003";
const GUEST = "40000000-0000-4000-8000-000000000001";
const GROUP = groupId(1);

const me: Me = {
  id: ME_ID, handle: "ana", name: "Ana", avatarUrl: null, isBot: false, email: "ana@example.com",
  pixKeyType: null, pixKeyHint: null, onboarded: true, notificationPreferences: {},
};

function member(userId: string, status: MemberStatus, id: string): GroupMember {
  return {
    groupId: id, userId, status, invitedBy: null, acceptedAt: status === "accepted" ? AT : null,
    user: { id: userId, handle: userId.slice(-4), name: userId.slice(-4), avatarUrl: null, isBot: false },
  };
}

function metadata(id: string, input: { status?: MemberStatus; lastActivityAt?: string } = {}): GroupLedgerMetadata {
  return {
    group: { id, kind: "group", name: "Viagem", creatorId: PEER, dmUserA: null, dmUserB: null, ledgerVersion: 5, createdAt: AT },
    dmCounterparty: null,
    dmState: "normal",
    members: [member(ME_ID, input.status ?? "accepted", id), member(PEER, "accepted", id)],
    lastEventId: 3,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: input.lastActivityAt ?? AT,
    archivedAt: null,
    financialHistorySharedAt: null,
    formerMembers: [],
    avatar: { kind: "initials" },
  };
}

function expenseVersion(input: {
  groupId: string; expenseId: string; seq: number; versionNo: number; totalCents: number; createdAt?: string;
}): DecryptedExpenseVersion {
  const half = input.totalCents / 2;
  const money: MoneyV1 = {
    v: 1, expenseType: "single_amount", totalCents: input.totalCents,
    participants: [{ kind: "user", userId: ME_ID }, { kind: "user", userId: PEER }],
    shares: [half, half], payers: [{ participantIndex: 0, amountCents: input.totalCents }], assignmentRoomId: null,
  };
  return {
    kind: "expense_version", seq: input.seq, groupId: input.groupId, expenseId: input.expenseId, versionNo: input.versionNo,
    authorId: ME_ID, authorGeneration: 1, epoch: 1, schemaVersion: 1, lifecycle: "active",
    participantUserIds: [ME_ID, PEER].sort(), guestIds: [], money, moneyJson: encodeMoneyV1(money), signatureValid: true,
    createdAt: input.createdAt ?? AT,
  };
}

function ledgerOf(id: string, blockedAtSeq: number | null = null, extraFacts: DecryptedFact[] = []): CachedGroupLedger {
  const facts: DecryptedFact[] = [
    { kind: "membership", seq: 1, groupId: id, userId: ME_ID, change: "accepted", createdAt: AT },
    { kind: "membership", seq: 2, groupId: id, userId: PEER, change: "accepted", createdAt: AT },
    expenseVersion({ groupId: id, expenseId: EXPENSE, seq: 3, versionNo: 1, totalCents: 1000 }),
    ...extraFacts,
  ];
  const state = foldGroupLedger(id, facts);
  return { foldVersion: FOLD_VERSION, groupId: id, lastSeq: state.lastSeq, state, blockedAtSeq };
}

function content(title: string): ContentV1 {
  return {
    v: 1, title, merchantName: null, occurredOn: "2026-11-01", serviceFeeBasisPoints: 0, fixedFeeCents: 0,
    items: [], itemAssignments: null, splitMethod: "equal",
  };
}

function paymentFact(): Extract<DecryptedFact, { kind: "settlement" }> {
  return {
    kind: "settlement",
    seq: 4,
    groupId: GROUP,
    settlementId: "payment",
    operationId: "operation",
    fromKind: "user",
    fromId: PEER,
    toUserId: ME_ID,
    authorId: ME_ID,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    allowOverpay: false,
    money: { v: 1, amountCents: 300, allowOverpay: false },
    signatureValid: true,
    createdAt: AT,
  };
}

async function ledgerRpc(name: unknown, args: unknown): Promise<unknown> {
  if (name === "get_ledger_expense_context") {
    return { groupId: GROUP, assignmentRoom: null, claimLinks: [] } satisfies LedgerExpenseContext;
  }
  if (typeof args !== "object" || args === null || !("p_group_id" in args) || typeof args.p_group_id !== "string") {
    throw new LedgerError("invalid_argument");
  }
  return metadata(args.p_group_id);
}

beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(getAuthGeneration).mockReturnValue(1);
  invalidateReadAttempts();
  useAppStore.getState().reset();
  useAppStore.setState({ me });
  const key = await importAeadKey(new Uint8Array(32));
  vi.mocked(currentEpochKey).mockResolvedValue({ epoch: 1, key });
  vi.mocked(requestKeyringSync).mockResolvedValue();
  vi.mocked(loadContents).mockResolvedValue(new Map());
  vi.mocked(loadContentVersions).mockResolvedValue([
    { groupId: GROUP, expenseId: EXPENSE, versionNo: 1, content: content("Almoço") },
  ]);
  vi.mocked(syncGroupLedger).mockImplementation(async (id: string) => ledgerOf(id));
  vi.mocked(rpc).mockImplementation(ledgerRpc);
});

describe("refreshLedgerProjection", () => {
  it("reads metadata beside an accepted ledger and publishes the projection with the page's content", async () => {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP)]);
    const meta = Promise.withResolvers<GroupLedgerMetadata>();
    vi.mocked(rpc).mockImplementation(async () => meta.promise);

    const refresh = refreshLedgerProjection(GROUP);
    await vi.waitFor(() => expect(syncGroupLedger).toHaveBeenCalledWith(GROUP));
    meta.resolve(metadata(GROUP));
    await refresh;

    expect(loadContentVersions).toHaveBeenCalledWith(GROUP, [{ expenseId: EXPENSE, versionNo: 1 }]);
    const state = useAppStore.getState();
    expect(state.ledgerRead[GROUP]).toEqual({ kind: "ready", lastSeq: 3 });
    expect(state.reads[groupReadKey(GROUP)]).toEqual({ status: "ready" });
    expect(state.groups[GROUP]).toMatchObject({
      balances: [{ kind: "user", participantId: ME_ID, netCents: 500 }, { kind: "user", participantId: PEER, netCents: -500 }],
      recentExpenses: [{ id: EXPENSE, title: "Almoço", myShareCents: 500, myPaidCents: 1000 }],
    });
    expect(state.expenseHealth[EXPENSE]).toMatchObject({ contentInconsistent: false, lastRecordedVersionNo: 1 });
  });

  it("reads a group as the session's account when the store has no viewer yet", async () => {
    useAppStore.setState({ me: null });
    vi.mocked(sessionUserId).mockResolvedValue(ME_ID);

    await refreshLedgerProjection(GROUP);

    expect(useAppStore.getState().ledgerRead[GROUP]).toEqual({ kind: "ready", lastSeq: 3 });
    expect(useAppStore.getState().reads[groupReadKey(GROUP)]).toEqual({ status: "ready" });
  });

  it("publishes only metadata for an invitation and never reads its ledger", async () => {
    vi.mocked(rpc).mockImplementation(async () => metadata(GROUP, { status: "invited" }));
    await refreshLedgerProjection(GROUP);

    expect(syncGroupLedger).not.toHaveBeenCalled();
    expect(useAppStore.getState().groups[GROUP]).toMatchObject({ balances: [], recentExpenses: [] });
    expect(useAppStore.getState().ledgerRead[GROUP]).toBeUndefined();
  });

  it("keeps the last ready money while the ledger is blocked or the current epoch is missing", async () => {
    await refreshLedgerProjection(GROUP);
    const ready = useAppStore.getState().groups[GROUP];

    vi.mocked(syncGroupLedger).mockResolvedValue(ledgerOf(GROUP, 4));
    await refreshLedgerProjection(GROUP);
    expect(useAppStore.getState().ledgerRead[GROUP]).toEqual({ kind: "locked", blockedAtSeq: 4 });
    expect(useAppStore.getState().groups[GROUP]?.balances).toEqual(ready?.balances);

    vi.mocked(syncGroupLedger).mockResolvedValue(ledgerOf(GROUP));
    vi.mocked(currentEpochKey).mockRejectedValue(new LedgerError("group_locked"));
    await refreshLedgerProjection(GROUP);
    expect(useAppStore.getState().ledgerRead[GROUP]).toEqual({ kind: "locked", blockedAtSeq: null });
    expect(useAppStore.getState().groups[GROUP]?.recentExpenses).toEqual(ready?.recentExpenses);
    await expect(requireReadyLedger(GROUP)).rejects.toMatchObject({ code: "group_locked" });
  });

  it("purges a group the caller left and records any other failure as its status", async () => {
    await refreshLedgerProjection(GROUP);
    vi.mocked(rpc).mockRejectedValue(new LedgerError("network"));
    await expect(refreshLedgerProjection(GROUP)).rejects.toMatchObject({ code: "network" });
    expect(useAppStore.getState().ledgerRead[GROUP]).toEqual({ kind: "error", code: "network" });
    expect(useAppStore.getState().groups[GROUP]?.recentExpenses).toHaveLength(1);

    vi.mocked(rpc).mockRejectedValue(new LedgerError("not_a_member"));
    await expect(refreshLedgerProjection(GROUP)).rejects.toMatchObject({ code: "not_a_member" });
    expect(useAppStore.getState().groups[GROUP]).toBeUndefined();
    expect(useAppStore.getState().ledgerRead[GROUP]).toBeUndefined();
    expect(deleteGroupLedger).toHaveBeenCalledWith(GROUP);
  });
});

describe("refreshGroup", () => {
  it("coalesces a burst into one flight and one follow-up", async () => {
    const first = Promise.withResolvers<CachedGroupLedger>();
    vi.mocked(syncGroupLedger).mockReturnValueOnce(first.promise);

    const running = refreshLedgerProjection(GROUP);
    const second = refreshGroup(GROUP);
    const third = refreshGroup(GROUP);
    expect(third).toBe(second);

    first.resolve(ledgerOf(GROUP));
    await Promise.all([running, second]);
    expect(syncGroupLedger).toHaveBeenCalledTimes(2);
  });

  it("drops the queued follow-up after the auth generation changes", async () => {
    const first = Promise.withResolvers<CachedGroupLedger>();
    vi.mocked(syncGroupLedger).mockReturnValueOnce(first.promise);

    const running = refreshLedgerProjection(GROUP);
    const queued = refreshGroup(GROUP);
    vi.mocked(getAuthGeneration).mockReturnValue(2);
    first.resolve(ledgerOf(GROUP));

    await running;
    await expect(queued).resolves.toBeUndefined();
    expect(syncGroupLedger).toHaveBeenCalledTimes(1);
  });

  it("lets a newer read own the state when an older one settles late", async () => {
    const first = Promise.withResolvers<CachedGroupLedger>();
    const second = Promise.withResolvers<CachedGroupLedger>();
    vi.mocked(syncGroupLedger)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    const running = refreshLedgerProjection(GROUP);
    const queued = refreshGroup(GROUP);

    first.resolve(ledgerOf(GROUP));
    await running;
    await vi.waitFor(() => expect(syncGroupLedger).toHaveBeenCalledTimes(2));
    expect(useAppStore.getState().reads[groupReadKey(GROUP)]).toEqual({ status: "loading" });

    second.resolve(ledgerOf(GROUP));
    await queued;
    expect(useAppStore.getState().reads[groupReadKey(GROUP)]).toEqual({ status: "ready" });
  });

  it("settles the projection while the open-rooms read is pending", async () => {
    const rooms = Promise.withResolvers<unknown>();
    vi.mocked(rpc).mockReturnValueOnce(rooms.promise);

    await refreshGroup(GROUP);

    expect(useAppStore.getState().reads[groupReadKey(GROUP)]).toEqual({ status: "ready" });
    expect(useAppStore.getState().openAssignmentRoomsByGroupId[GROUP]).toBeUndefined();

    rooms.resolve([]);
    await vi.waitFor(() => {
      expect(useAppStore.getState().reads[openAssignmentRoomsReadKey(GROUP)]).toEqual({
        status: "ready",
      });
    });
    expect(useAppStore.getState().openAssignmentRoomsByGroupId[GROUP]).toEqual([]);
  });

  it("records a failed open-rooms read without failing the projection", async () => {
    vi.mocked(rpc).mockRejectedValueOnce(new LedgerError("network"));

    await expect(refreshGroup(GROUP)).resolves.toBeUndefined();
    await vi.waitFor(() => {
      expect(useAppStore.getState().reads[openAssignmentRoomsReadKey(GROUP)]).toEqual({
        status: "error",
        code: "network",
      });
    });
  });
});

describe("open ledger details", () => {
  const initial = expenseVersion({ groupId: GROUP, expenseId: EXPENSE, seq: 3, versionNo: 1, totalCents: 1000 });
  const initialContent = content("Almoço");

  beforeEach(() => {
    vi.mocked(loadExpenseHistory).mockResolvedValue({
      versions: [initial], contents: new Map([[1, initialContent]]), contentHashes: new Map(), chainValid: true,
    });
  });

  it("keeps a fresh expense detail without re-reading it", async () => {
    await refreshLedgerExpense(EXPENSE);
    const detail = useAppStore.getState().expenseDetails[EXPENSE];
    expect(detail?.expense.currentVersionNo).toBe(1);
    vi.clearAllMocks();

    await refreshLedgerProjection(GROUP);

    expect(useAppStore.getState().expenseDetails[EXPENSE]).toBe(detail);
    expect(rpc).not.toHaveBeenCalledWith("get_ledger_expense_context", expect.anything(), expect.any(Function));
  });

  it("installs detail and room metadata from one contextual lookup", async () => {
    vi.mocked(rpc).mockImplementationOnce(async () => ({
      groupId: GROUP, assignmentRoom: { id: "room", hostUserId: ME_ID }, claimLinks: [],
    } satisfies LedgerExpenseContext));

    await refreshLedgerExpense(EXPENSE);

    expect(vi.mocked(rpc).mock.calls.filter(([name]) => name === "get_ledger_expense_context")).toHaveLength(1);
    expect(useAppStore.getState().expenseDetails[EXPENSE]?.expense.currentVersionNo).toBe(1);
    expect(useAppStore.getState().assignmentRoomsByExpenseId[EXPENSE]).toEqual({ id: "room", hostUserId: ME_ID });
    expect(useAppStore.getState().reads[expenseReadKey(EXPENSE)]).toEqual({ status: "ready" });
  });

  it.each(["active", "deleted"] as const)("re-reads an open expense after a remote %s version", async (lifecycle) => {
    await refreshLedgerExpense(EXPENSE);
    const next = { ...initial, seq: 4, versionNo: 2, lifecycle };
    const nextContent = content(lifecycle === "active" ? "Almoço em grupo" : "Almoço");
    vi.mocked(syncGroupLedger).mockResolvedValue(ledgerOf(GROUP, null, [next]));
    vi.mocked(loadContentVersions).mockResolvedValue([
      { groupId: GROUP, expenseId: EXPENSE, versionNo: 2, content: nextContent },
    ]);
    vi.mocked(loadExpenseHistory).mockResolvedValue({
      versions: [initial, next], contents: new Map([[1, initialContent], [2, nextContent]]),
      contentHashes: new Map(), chainValid: true,
    });

    await refreshLedgerProjection(GROUP);

    await vi.waitFor(() => expect(useAppStore.getState().expenseDetails[EXPENSE]).toMatchObject({
      expense: { currentVersionNo: 2, status: lifecycle },
      current: { versionNo: 2, title: nextContent.title },
    }), { interval: 5 });
  });

  it("re-opens the history when only the recorded version changes", async () => {
    await refreshLedgerExpense(EXPENSE);
    expect(useAppStore.getState().expenseHealth[EXPENSE]?.chainValid).toBe(true);
    const rejected = { ...initial, seq: 4, versionNo: 2, signatureValid: false };
    vi.mocked(syncGroupLedger).mockResolvedValue(ledgerOf(GROUP, null, [rejected]));
    const history = Promise.withResolvers<ExpenseHistory>();
    vi.mocked(loadExpenseHistory).mockReturnValue(history.promise);

    await refreshLedgerProjection(GROUP);

    expect(useAppStore.getState().expenseHealth[EXPENSE]).toMatchObject({
      lastRecordedVersionNo: 2, invalidLatest: true, chainValid: null,
    });
    history.resolve({
      versions: [initial, rejected], contents: new Map([[1, initialContent]]),
      contentHashes: new Map(), chainValid: false,
    });
    await vi.waitFor(() => expect(useAppStore.getState().expenseHealth[EXPENSE]?.chainValid).toBe(false), { interval: 5 });
    expect(useAppStore.getState().expenseDetails[EXPENSE]?.expense.currentVersionNo).toBe(1);
    expect(useAppStore.getState().reads[expenseReadKey(EXPENSE)]).toEqual({ status: "ready" });
  });

  it("evicts an open expense and its room link once a refused create is denied", async () => {
    const refused = { ...initial, expenseId: GUEST_EXPENSE, seq: 4 };
    vi.mocked(syncGroupLedger).mockResolvedValue(ledgerOf(GROUP, null, [refused]));
    vi.mocked(loadExpenseHistory).mockResolvedValue({
      versions: [refused], contents: new Map([[1, initialContent]]), contentHashes: new Map(), chainValid: true,
    });
    vi.mocked(rpc).mockImplementationOnce(async () => ({
      groupId: GROUP, assignmentRoom: { id: "room", hostUserId: ME_ID }, claimLinks: [],
    } satisfies LedgerExpenseContext));
    await refreshLedgerExpense(GUEST_EXPENSE);
    expect(useAppStore.getState().assignmentRoomsByExpenseId[GUEST_EXPENSE]).toEqual({ id: "room", hostUserId: ME_ID });
    vi.mocked(syncGroupLedger).mockResolvedValue(ledgerOf(GROUP));
    vi.mocked(rpc).mockImplementation(async (name: unknown, args: unknown) => {
      if (name === "get_ledger_expense_context") throw new LedgerError("not_a_member");
      return ledgerRpc(name, args);
    });

    await refreshLedgerProjection(GROUP);

    await vi.waitFor(() => {
      const state = useAppStore.getState();
      expect(state.expenseDetails[GUEST_EXPENSE]).toBeUndefined();
      expect(state.assignmentRoomsByExpenseId[GUEST_EXPENSE]).toBeUndefined();
      expect(state.reads[expenseReadKey(GUEST_EXPENSE)]).toEqual({ status: "error", code: "not_a_member" });
    }, { interval: 5 });
    vi.mocked(rpc).mockClear();
    await refreshLedgerProjection(GROUP);
    expect(rpc).not.toHaveBeenCalledWith("get_ledger_expense_context", expect.anything(), expect.any(Function));
  });

  it("re-reads an open expense when its guest is claimed without a new version", async () => {
    const money: MoneyV1 = {
      v: 1, expenseType: "single_amount", totalCents: 1000,
      participants: [{ kind: "user", userId: ME_ID }, { kind: "guest", guestId: GUEST, displayName: "Bia" }],
      shares: [500, 500], payers: [{ participantIndex: 0, amountCents: 1000 }], assignmentRoomId: null,
    };
    const guestExpense: DecryptedExpenseVersion = {
      ...initial, expenseId: GUEST_EXPENSE, seq: 4, participantUserIds: [ME_ID], guestIds: [GUEST],
      money, moneyJson: encodeMoneyV1(money),
    };
    const claim: DecryptedGuestClaim = { kind: "guest_claim", seq: 5, groupId: GROUP, guestId: GUEST, userId: PEER, createdAt: AT };
    vi.mocked(syncGroupLedger).mockResolvedValue(ledgerOf(GROUP, null, [guestExpense]));
    vi.mocked(loadExpenseHistory).mockResolvedValue({
      versions: [guestExpense], contents: new Map([[1, initialContent]]), contentHashes: new Map(), chainValid: true,
    });
    await refreshLedgerExpense(GUEST_EXPENSE);
    expect(useAppStore.getState().expenseDetails[GUEST_EXPENSE]?.participants[1]?.guest?.claimedBy).toBeNull();
    vi.mocked(syncGroupLedger).mockResolvedValue(ledgerOf(GROUP, null, [guestExpense, claim]));

    await refreshLedgerProjection(GROUP);

    await vi.waitFor(() => expect(
      useAppStore.getState().expenseDetails[GUEST_EXPENSE]?.participants[1]?.guest?.claimedBy,
    ).toBe(PEER), { interval: 5 });
  });

  it("does not refresh an open detail when the older projection loses publication", async () => {
    const next = { ...initial, seq: 4, versionNo: 2 };
    vi.mocked(syncGroupLedger).mockResolvedValue(ledgerOf(GROUP, null, [next]));
    vi.mocked(loadContentVersions).mockResolvedValue([
      { groupId: GROUP, expenseId: EXPENSE, versionNo: 2, content: initialContent },
    ]);
    vi.mocked(loadExpenseHistory).mockResolvedValue({
      versions: [initial, next], contents: new Map([[1, initialContent], [2, initialContent]]),
      contentHashes: new Map(), chainValid: true,
    });
    await refreshLedgerExpense(EXPENSE);
    await refreshLedgerProjection(GROUP);
    vi.clearAllMocks();
    vi.mocked(syncGroupLedger).mockResolvedValue(ledgerOf(GROUP));

    await refreshLedgerProjection(GROUP);

    expect(useAppStore.getState().ledgerRead[GROUP]).toEqual({ kind: "ready", lastSeq: 4 });
    expect(useAppStore.getState().expenseDetails[EXPENSE]?.expense.currentVersionNo).toBe(2);
    expect(rpc).not.toHaveBeenCalledWith("get_ledger_expense_context", expect.anything(), expect.any(Function));
  });

  it("publishes a void and evicts an absent payment from open settlement details", async () => {
    const payment = paymentFact();
    const absent = { ...payment, seq: 5, settlementId: "absent", operationId: "other-operation" };
    const voided: DecryptedFact = {
      kind: "settlement_void", seq: 6, groupId: GROUP, settlementId: payment.settlementId,
      authorId: ME_ID, authorGeneration: 1, signatureValid: true, createdAt: AT,
    };
    vi.mocked(syncGroupLedger).mockResolvedValue(ledgerOf(GROUP, null, [
      payment, { ...absent, money: { v: 1, amountCents: 100, allowOverpay: false } },
    ]));
    await refreshLedgerSettlement(payment.settlementId, GROUP);
    await refreshLedgerSettlement(absent.settlementId, GROUP);
    expect(useAppStore.getState().settlementDetails[payment.settlementId]?.status).toBe("confirmed");
    expect(useAppStore.getState().settlementDetails[absent.settlementId]?.status).toBe("confirmed");
    vi.mocked(syncGroupLedger).mockResolvedValue(ledgerOf(GROUP, null, [payment, voided]));

    await refreshLedgerProjection(GROUP);

    await vi.waitFor(() => {
      const state = useAppStore.getState();
      expect(state.settlementDetails[payment.settlementId]).toMatchObject({ status: "voided", voidedBy: ME_ID });
      expect(state.settlementDetails[absent.settlementId]).toBeUndefined();
      expect(state.reads[settlementReadKey(absent.settlementId)]).toEqual({ status: "error", code: "settlement_not_found" });
    }, { interval: 5 });
    expect(rpc).not.toHaveBeenCalledWith("get_ledger_settlement_group", expect.anything(), expect.any(Function));
  });

  it("reads no settlement detail that was never opened", async () => {
    vi.mocked(syncGroupLedger).mockResolvedValue(ledgerOf(GROUP, null, [paymentFact()]));

    await refreshLedgerProjection(GROUP);

    expect(useAppStore.getState().settlementDetails).toEqual({});
    expect(rpc).not.toHaveBeenCalledWith(
      "get_ledger_settlement_group",
      expect.anything(),
      expect.any(Function),
    );
  });
});

describe("expense pages", () => {
  const cursor = { createdAt: AT, id: EXPENSE };
  const list = { ids: [EXPENSE], cursor, complete: false, total: null };

  it("keeps the cursor and rows when an older page fails", async () => {
    useAppStore.setState({ expenseLists: { [GROUP]: list } });
    vi.mocked(syncGroupLedger).mockRejectedValueOnce(new LedgerError("network"));

    await expect(loadMoreLedgerExpenses(GROUP)).rejects.toBeInstanceOf(LedgerError);

    expect(useAppStore.getState().expenseLists[GROUP]).toEqual(list);
    expect(useAppStore.getState().reads[expensePageReadKey(GROUP)]).toEqual({ status: "error", code: "network" });
  });

  it("does not ask again for a page already loading", async () => {
    useAppStore.setState({ expenseLists: { [GROUP]: list } });
    const pending = Promise.withResolvers<CachedGroupLedger>();
    vi.mocked(syncGroupLedger).mockReturnValueOnce(pending.promise);

    const first = loadMoreLedgerExpenses(GROUP);
    await vi.waitFor(() => expect(syncGroupLedger).toHaveBeenCalledTimes(1));
    await loadMoreLedgerExpenses(GROUP);
    expect(syncGroupLedger).toHaveBeenCalledTimes(1);

    pending.resolve(ledgerOf(GROUP));
    await first;
  });
});

describe("settlement details", () => {
  it("publishes the settlement the fold records and marks its read ready", async () => {
    vi.mocked(syncGroupLedger).mockResolvedValueOnce(ledgerOf(GROUP, null, [paymentFact()]));

    await refreshLedgerSettlement("payment", GROUP);

    expect(useAppStore.getState().settlementDetails.payment).toMatchObject({
      id: "payment", fromUserId: PEER, toUserId: ME_ID, amountCents: 300, status: "confirmed",
    });
    expect(useAppStore.getState().reads[settlementReadKey("payment")]).toEqual({ status: "ready" });
  });

  it("never publishes when the auth generation changes mid-read", async () => {
    const pending = Promise.withResolvers<CachedGroupLedger>();
    vi.mocked(syncGroupLedger).mockReturnValueOnce(pending.promise);

    const running = refreshLedgerSettlement("payment", GROUP);
    vi.mocked(getAuthGeneration).mockReturnValue(2);
    pending.resolve(ledgerOf(GROUP, null, [paymentFact()]));
    await running;

    expect(useAppStore.getState().settlementDetails.payment).toBeUndefined();
    expect(useAppStore.getState().reads[settlementReadKey("payment")]).toEqual({ status: "loading" });
  });

  it("removes the cached detail and exposes the error on settlement_not_found", async () => {
    vi.mocked(syncGroupLedger).mockResolvedValueOnce(ledgerOf(GROUP, null, [paymentFact()]));
    await refreshLedgerSettlement("payment", GROUP);
    expect(useAppStore.getState().settlementDetails.payment).toBeDefined();
    vi.mocked(syncGroupLedger).mockResolvedValueOnce(ledgerOf(GROUP));

    await expect(refreshLedgerSettlement("payment", GROUP)).rejects.toBeInstanceOf(LedgerError);

    expect(useAppStore.getState().settlementDetails.payment).toBeUndefined();
    expect(useAppStore.getState().reads[settlementReadKey("payment")]).toEqual({
      status: "error", code: "settlement_not_found",
    });
  });

  it("removes the cached detail on not_a_member denials", async () => {
    vi.mocked(syncGroupLedger).mockResolvedValueOnce(ledgerOf(GROUP, null, [paymentFact()]));
    await refreshLedgerSettlement("payment", GROUP);
    expect(useAppStore.getState().settlementDetails.payment).toBeDefined();
    vi.mocked(rpc).mockRejectedValueOnce(new LedgerError("not_a_member"));

    await expect(refreshLedgerSettlement("payment")).rejects.toBeInstanceOf(LedgerError);

    expect(useAppStore.getState().settlementDetails.payment).toBeUndefined();
    expect(useAppStore.getState().reads[settlementReadKey("payment")]).toEqual({
      status: "error", code: "not_a_member",
    });
  });

  it("keeps the cached detail behind a retry warning on network failure", async () => {
    vi.mocked(syncGroupLedger).mockResolvedValueOnce(ledgerOf(GROUP, null, [paymentFact()]));
    await refreshLedgerSettlement("payment", GROUP);
    const cached = useAppStore.getState().settlementDetails.payment;
    expect(cached).toBeDefined();
    vi.mocked(syncGroupLedger).mockRejectedValueOnce(new LedgerError("network"));

    await expect(refreshLedgerSettlement("payment", GROUP)).rejects.toBeInstanceOf(LedgerError);

    expect(useAppStore.getState().settlementDetails.payment).toBe(cached);
    expect(useAppStore.getState().reads[settlementReadKey("payment")]).toEqual({ status: "error", code: "network" });
  });

  it("shares one in-flight read among concurrent callers", async () => {
    const pending = Promise.withResolvers<CachedGroupLedger>();
    vi.mocked(syncGroupLedger)
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(ledgerOf(GROUP, null, [paymentFact()]));

    const first = refreshLedgerSettlement("payment", GROUP);
    const second = refreshLedgerSettlement("payment", GROUP);
    const third = refreshLedgerSettlement("payment", GROUP);
    expect(third).toBe(second);

    pending.resolve(ledgerOf(GROUP, null, [paymentFact()]));
    await Promise.all([first, second, third]);

    expect(syncGroupLedger).toHaveBeenCalledTimes(2);
    expect(useAppStore.getState().settlementDetails.payment).toBeDefined();
  });

  it("keeps an open settlement detail without re-reading it when the refreshed fold agrees", async () => {
    vi.mocked(syncGroupLedger).mockResolvedValue(ledgerOf(GROUP, null, [paymentFact()]));
    await refreshLedgerSettlement("payment", GROUP);
    const detail = useAppStore.getState().settlementDetails.payment;
    expect(detail?.status).toBe("confirmed");
    vi.clearAllMocks();

    await refreshLedgerProjection(GROUP);

    expect(useAppStore.getState().settlementDetails.payment).toBe(detail);
    expect(syncGroupLedger).toHaveBeenCalledTimes(1);
    expect(rpc).not.toHaveBeenCalledWith("get_ledger_settlement_group", expect.anything(), expect.any(Function));
  });

  it("re-reads an open settlement the refreshed fold voids and publishes it as voided", async () => {
    vi.mocked(syncGroupLedger).mockResolvedValue(ledgerOf(GROUP, null, [paymentFact()]));
    await refreshLedgerSettlement("payment", GROUP);
    expect(useAppStore.getState().settlementDetails.payment?.status).toBe("confirmed");
    const voided: DecryptedFact = {
      kind: "settlement_void", seq: 5, groupId: GROUP, settlementId: "payment",
      authorId: ME_ID, authorGeneration: 1, signatureValid: true, createdAt: AT,
    };
    vi.mocked(syncGroupLedger).mockResolvedValue(ledgerOf(GROUP, null, [paymentFact(), voided]));

    await refreshLedgerProjection(GROUP);

    await vi.waitFor(() => expect(useAppStore.getState().settlementDetails.payment).toMatchObject({
      status: "voided", voidedBy: ME_ID,
    }), { interval: 5 });
  });
});

describe("pending facts", () => {
  const COFFEE = "30000000-0000-4000-8000-000000000002";
  const staged: Array<() => void> = [];

  afterEach(() => {
    for (const unstage of staged.splice(0)) unstage();
  });

  it("keeps a pending edit over the fold a read brings, without asking for its content", async () => {
    const edit = expenseVersion({ groupId: GROUP, expenseId: EXPENSE, seq: 0, versionNo: 2, totalCents: 3000 });
    staged.push(stageLedgerFact(GROUP, edit, content("Almoço e café")));
    await refreshLedgerProjection(GROUP);

    expect(loadContentVersions).not.toHaveBeenCalled();
    expect(useAppStore.getState().ledgerRead[GROUP]).toEqual({ kind: "ready", lastSeq: 3 });
    expect(useAppStore.getState().groups[GROUP]?.recentExpenses).toMatchObject([
      { id: EXPENSE, title: "Almoço e café", totalCents: 3000, versionNo: 2 },
    ]);
  });

  it("republishes a pending create without reading the ledger and drops it once refused", async () => {
    vi.mocked(loadContents).mockResolvedValue(new Map([[EXPENSE, new Map([[1, content("Almoço")]])]]));
    await refreshLedgerProjection(GROUP);
    vi.clearAllMocks();
    vi.mocked(loadGroupLedger).mockResolvedValue(ledgerOf(GROUP));
    const create = expenseVersion({
      groupId: GROUP, expenseId: COFFEE, seq: 0, versionNo: 1, totalCents: 400, createdAt: "2026-11-02T11:00:00.000Z",
    });
    const unstage = stageLedgerFact(GROUP, create, content("Café"));
    staged.push(unstage);

    await publishLedgerOverlay(GROUP, 1);
    expect(useAppStore.getState().groups[GROUP]?.recentExpenses.map(({ title }) => title)).toEqual(["Café", "Almoço"]);
    expect(useAppStore.getState().expenseLists[GROUP]?.ids).toEqual([COFFEE, EXPENSE]);
    expect(rpc).not.toHaveBeenCalled();
    expect(syncGroupLedger).not.toHaveBeenCalled();
    expect(loadContentVersions).not.toHaveBeenCalled();

    unstage();
    await publishLedgerOverlay(GROUP, 1);
    const state = useAppStore.getState();
    expect(state.groups[GROUP]?.recentExpenses.map(({ id }) => id)).toEqual([EXPENSE]);
    expect(state.expenses[COFFEE]).toBeUndefined();
    expect(state.expenseHealth[COFFEE]).toBeUndefined();
    expect(state.expenseLists[GROUP]?.ids).toEqual([EXPENSE]);
  });
});

describe("dropped groups", () => {
  it("keeps a group out of the store when a read in flight across its drop resolves", async () => {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP)]);
    const meta = Promise.withResolvers<GroupLedgerMetadata>();
    vi.mocked(rpc).mockImplementation(async () => meta.promise);

    const refresh = refreshLedgerProjection(GROUP);
    await vi.waitFor(() => expect(syncGroupLedger).toHaveBeenCalledWith(GROUP));
    useAppStore.getState().setResourceRead(conversationReadKey(GROUP), { status: "ready" });
    useAppStore.getState().setResourceRead(expensePageReadKey(GROUP), { status: "ready" });
    const previous = useAppStore.getState();
    expect(previous.reads[groupReadKey(GROUP)]).toEqual({ status: "loading" });
    useAppStore.getState().applyLedgerBootstrap({ me, groups: [], serverTime: AT }, [GROUP]);
    fenceDroppedGroupReads([GROUP], previous);
    meta.resolve(metadata(GROUP));
    await refresh;

    const state = useAppStore.getState();
    expect(state.groups[GROUP]).toBeUndefined();
    expect(state.ledgerRead[GROUP]).toBeUndefined();
    expect(state.expenseLists[GROUP]).toBeUndefined();
    expect(state.groupOrder).not.toContain(GROUP);
    expect(state.reads[groupReadKey(GROUP)]).toBeUndefined();
    expect(state.reads[conversationReadKey(GROUP)]).toBeUndefined();
    expect(state.reads[expensePageReadKey(GROUP)]).toBeUndefined();
  });

  it("keeps a group out of the store when an overlay paused across its drop resumes", async () => {
    await refreshLedgerProjection(GROUP);
    vi.mocked(loadContents).mockClear();
    const contents = Promise.withResolvers<Map<string, Map<number, ContentV1>>>();
    vi.mocked(loadContents).mockReturnValueOnce(contents.promise);
    vi.mocked(loadGroupLedger).mockResolvedValueOnce(ledgerOf(GROUP));

    const overlay = publishLedgerOverlay(GROUP, 1);
    await vi.waitFor(() => expect(loadContents).toHaveBeenCalledTimes(1));
    const previous = useAppStore.getState();
    expect(previous.reads[groupReadKey(GROUP)]).toEqual({ status: "ready" });
    useAppStore.getState().applyLedgerBootstrap({ me, groups: [], serverTime: AT }, [GROUP]);
    fenceDroppedGroupReads([GROUP], previous);
    contents.resolve(new Map());
    await overlay;

    expect(useAppStore.getState().groups[GROUP]).toBeUndefined();
    expect(useAppStore.getState().reads[groupReadKey(GROUP)]).toBeUndefined();
  });
});

describe("requireReadyLedger", () => {
  it("returns the complete fold of a readable group", async () => {
    const state = await requireReadyLedger(GROUP);
    expect(state.lastSeq).toBe(3);
    vi.mocked(syncGroupLedger).mockResolvedValue(ledgerOf(GROUP, 3));
    await expect(requireReadyLedger(GROUP)).rejects.toMatchObject({ code: "group_locked" });
  });
});

describe("syncVisibleLedgers", () => {
  it("waits for keys, then refreshes accepted groups newest first, four at a time", async () => {
    const ids = [1, 2, 3, 4, 5, 6].map(groupId);
    useAppStore.getState().applyLedgerMetadata([
      ...ids.map((id, index) => metadata(id, { lastActivityAt: `2026-11-02T1${index}:00:00.000Z` })),
      metadata(groupId(7), { status: "invited", lastActivityAt: "2026-11-02T19:00:00.000Z" }),
    ]);
    const keys = Promise.withResolvers<void>();
    vi.mocked(requestKeyringSync).mockReturnValue(keys.promise);
    const syncs = new Map<string, PromiseWithResolvers<CachedGroupLedger>>();
    vi.mocked(syncGroupLedger).mockImplementation((id: string) => {
      const sync = Promise.withResolvers<CachedGroupLedger>();
      syncs.set(id, sync);
      return sync.promise;
    });

    const visible = syncVisibleLedgers();
    await Promise.resolve();
    expect(syncGroupLedger).not.toHaveBeenCalled();
    keys.resolve();
    await vi.waitFor(() => expect(syncs.size).toBe(4));
    expect([...syncs.keys()]).toEqual([...ids].reverse().slice(0, 4));

    for (const [id, sync] of syncs) sync.resolve(ledgerOf(id));
    await vi.waitFor(() => expect(syncs.size).toBe(6));
    for (const [id, sync] of syncs) sync.resolve(ledgerOf(id));
    await visible;

    expect([...syncs.keys()]).toEqual([...ids].reverse());
    expect(Object.keys(useAppStore.getState().ledgerRead).sort()).toEqual([...ids].sort());
  });
});

describe("refreshLockedLedgers", () => {
  it("checks acceptance and readiness after keys settle", async () => {
    const [ready, locked, failed, loading, unseen, invited] = [1, 2, 3, 4, 5, 6].map(groupId);
    useAppStore.getState().applyLedgerMetadata([
      ...[ready, locked, failed, loading, unseen].map((id) => metadata(id)),
      metadata(invited, { status: "invited" }),
    ]);
    useAppStore.setState({
      ledgerRead: {
        [ready]: { kind: "locked", blockedAtSeq: 4 },
        [locked]: { kind: "locked", blockedAtSeq: null },
        [failed]: { kind: "error", code: "network" },
        [loading]: { kind: "loading" },
      },
    });
    const keys = Promise.withResolvers<void>();
    vi.mocked(requestKeyringSync).mockReturnValue(keys.promise);

    const refresh = refreshLockedLedgers();
    expect(requestKeyringSync).toHaveBeenCalledOnce();
    await Promise.resolve();
    expect(rpc).not.toHaveBeenCalled();
    useAppStore.setState(({ ledgerRead }) => ({ ledgerRead: { ...ledgerRead, [ready]: { kind: "ready", lastSeq: 3 } } }));
    keys.resolve();
    await refresh;

    expect(vi.mocked(syncGroupLedger).mock.calls.map(([id]) => id).sort()).toEqual([locked, failed, loading, unseen].sort());
    expect(rpc).toHaveBeenCalledTimes(4);
  });

  it("does not read groups after the auth generation changes while keys sync", async () => {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP)]);
    const keys = Promise.withResolvers<void>();
    vi.mocked(requestKeyringSync).mockReturnValue(keys.promise);

    const refresh = refreshLockedLedgers();
    vi.mocked(getAuthGeneration).mockReturnValue(2);
    keys.resolve();
    await refresh;

    expect(rpc).not.toHaveBeenCalled();
    expect(syncGroupLedger).not.toHaveBeenCalled();
  });
});

describe("ledger events", () => {
  function event(id: number, position: LedgerPosition): LedgerEvent {
    return {
      id, groupId: GROUP, actorId: ME_ID, kind: "expense_created", expenseId: EXPENSE, settlementId: null,
      subjectUserId: null, payload: {}, createdAt: AT, actor: null, ledgerPosition: position,
    };
  }

  it("titles activity from the fold and pages past events it leaves out", async () => {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP)]);
    vi.mocked(rpc).mockResolvedValue([event(9, { seq: 3, versionNo: 1 }), event(7, { seq: 2, versionNo: 1 })]);
    await loadLedgerActivity();

    expect(rpc).toHaveBeenCalledWith("get_ledger_activity", { p_before_id: Number.MAX_SAFE_INTEGER, p_limit: 50 }, expect.any(Function));
    expect(loadContentVersions).toHaveBeenCalledWith(GROUP, [{ expenseId: EXPENSE, versionNo: 1 }]);
    expect(useAppStore.getState().activity).toMatchObject({
      items: [{ id: 9, expenseId: EXPENSE, expenseTitle: "Almoço" }], oldestId: 7, complete: true,
    });
  });

  it("publishes a conversation page with its ledger events as store events", async () => {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP)]);
    vi.mocked(rpc).mockResolvedValue({
      messages: [], messageCursor: null, messagesComplete: true, events: [event(9, { seq: 3, versionNo: 1 })],
      eventCursor: { createdAt: AT, id: "9" }, eventsComplete: false, readWatermark: null,
    });
    await loadLedgerConversation(GROUP);

    expect(useAppStore.getState().conversations[GROUP]).toMatchObject({
      events: [{ id: 9, expenseTitle: "Almoço" }], eventCursor: { createdAt: AT, id: "9" }, eventsComplete: false,
    });
  });

  it("publishes rows and marks completeness only from a successful short page", async () => {
    vi.mocked(rpc).mockResolvedValueOnce([event(7, { seq: 3, versionNo: 1 })]);

    await loadLedgerActivity();

    expect(useAppStore.getState().activity).toMatchObject({
      items: [{ id: 7 }],
      complete: true,
      read: { status: "ready" },
    });
  });

  it("records the failure code and keeps existing rows", async () => {
    vi.mocked(rpc).mockResolvedValueOnce([event(7, { seq: 3, versionNo: 1 })]);
    await loadLedgerActivity();

    vi.mocked(rpc).mockRejectedValueOnce(new LedgerError("network"));
    await expect(loadLedgerActivity()).rejects.toThrow();

    expect(useAppStore.getState().activity).toMatchObject({
      items: [{ id: 7 }],
      read: { status: "error", code: "network" },
    });
  });

  it("ignores a result from the previous auth generation", async () => {
    const first = Promise.withResolvers<LedgerEvent[]>();
    const second = Promise.withResolvers<LedgerEvent[]>();
    vi.mocked(rpc).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const oldRead = loadLedgerActivity();
    vi.mocked(getAuthGeneration).mockReturnValue(2);
    const currentRead = loadLedgerActivity();

    first.reject(new LedgerError("network"));
    await oldRead;
    expect(useAppStore.getState().activity.read).toEqual({ status: "loading" });

    second.resolve([]);
    await currentRead;
    expect(useAppStore.getState().activity.read).toEqual({ status: "ready" });
  });

  it("keeps each room event's summary from the conversation page", async () => {
    const summary: AssignmentRoomSummary = {
      id: "50000000-0000-4000-8000-000000000001",
      groupId: GROUP,
      status: "closed",
      revision: 5,
      title: "Almoço",
      occurredOn: "2026-11-01",
      totalCents: 1000,
      host: me,
      createdAt: AT,
      itemCount: 0,
      ownedItemCount: 0,
      claimers: [],
      expenseId: null,
    };
    vi.mocked(rpc).mockResolvedValueOnce({
      messages: [],
      messageCursor: null,
      messagesComplete: true,
      events: [
        {
          ...event(9, { seq: 3, versionNo: 1 }),
          expenseId: null,
          kind: "assignment_room_opened",
          payload: { roomId: summary.id },
          assignmentRoom: summary,
        },
      ],
      eventCursor: null,
      eventsComplete: true,
      readWatermark: null,
    });

    await loadLedgerConversation(GROUP);

    expect(useAppStore.getState().assignmentRoomSummaries[summary.id]).toEqual(summary);
  });
});

describe("paintCachedLedgers", () => {
  function persistedFor(accountId: string): void {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP)]);
    useAppStore.setState({ lastBootstrappedAccountId: accountId });
  }

  it("paints the confirmed fold and its cached content without a network read", async () => {
    persistedFor(ME_ID);
    vi.mocked(loadGroupLedger).mockResolvedValueOnce(ledgerOf(GROUP));
    vi.mocked(loadContents).mockResolvedValueOnce(new Map([[EXPENSE, new Map([[1, content("Almoço")]])]]));

    await paintCachedLedgers();

    const painted = useAppStore.getState();
    expect(painted.ledgerRead[GROUP]).toEqual({ kind: "ready", lastSeq: 3 });
    expect(painted.groups[GROUP]?.recentExpenses).toEqual([
      expect.objectContaining({ id: EXPENSE, title: "Almoço" }),
    ]);
    expect(painted.groups[GROUP]?.balances).toEqual(expect.arrayContaining([
      { kind: "user", participantId: ME_ID, netCents: 500 },
      { kind: "user", participantId: PEER, netCents: -500 },
    ]));
    expect(painted.groups[GROUP]?.pairwiseEdges).toHaveLength(1);
    expect(rpc).not.toHaveBeenCalled();
    expect(syncGroupLedger).not.toHaveBeenCalled();
    expect(loadContentVersions).not.toHaveBeenCalled();
  });

  it("paints nothing from a blocked fold", async () => {
    persistedFor(ME_ID);
    vi.mocked(loadGroupLedger).mockResolvedValueOnce(ledgerOf(GROUP, 3));

    await paintCachedLedgers();

    expect(useAppStore.getState().ledgerRead[GROUP]).toBeUndefined();
  });

  it("paints nothing when the cache belongs to another account", async () => {
    persistedFor(PEER);

    await paintCachedLedgers();

    expect(loadGroupLedger).not.toHaveBeenCalled();
  });

  it("paints nothing for a group the viewer has not accepted", async () => {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP, { status: "invited" })]);
    useAppStore.setState({ lastBootstrappedAccountId: ME_ID });

    await paintCachedLedgers();

    expect(loadGroupLedger).not.toHaveBeenCalled();
  });

  it("leaves a group a read already published untouched", async () => {
    persistedFor(ME_ID);
    useAppStore.setState({ ledgerRead: { [GROUP]: { kind: "locked", blockedAtSeq: 3 } } });

    await paintCachedLedgers();

    expect(loadGroupLedger).not.toHaveBeenCalled();
  });

  it("keeps a status published while the cached fold was loading", async () => {
    persistedFor(ME_ID);
    const cached = Promise.withResolvers<CachedGroupLedger | null>();
    vi.mocked(loadGroupLedger).mockReturnValueOnce(cached.promise);

    const painting = paintCachedLedgers();
    useAppStore.setState({ ledgerRead: { [GROUP]: { kind: "locked", blockedAtSeq: 3 } } });
    cached.resolve(ledgerOf(GROUP));
    await painting;

    expect(useAppStore.getState().ledgerRead[GROUP]).toEqual({ kind: "locked", blockedAtSeq: 3 });
  });

  it("does not resurrect a group dropped while its cached fold was loading", async () => {
    persistedFor(ME_ID);
    const cached = Promise.withResolvers<CachedGroupLedger | null>();
    vi.mocked(loadGroupLedger).mockReturnValueOnce(cached.promise);

    const painting = paintCachedLedgers();
    const previous = useAppStore.getState();
    useAppStore.getState().applyLedgerBootstrap({ me, groups: [], serverTime: AT }, [GROUP]);
    fenceDroppedGroupReads([GROUP], previous);
    cached.resolve(ledgerOf(GROUP));
    await painting;

    const after = useAppStore.getState();
    expect(after.groups[GROUP]).toBeUndefined();
    expect(after.ledgerRead[GROUP]).toBeUndefined();
    expect(after.groupOrder).not.toContain(GROUP);
  });

  it("omits recent expenses whose current content is not cached", async () => {
    persistedFor(ME_ID);
    vi.mocked(loadGroupLedger).mockResolvedValueOnce(ledgerOf(GROUP));

    await paintCachedLedgers();

    const painted = useAppStore.getState();
    expect(painted.ledgerRead[GROUP]).toEqual({ kind: "ready", lastSeq: 3 });
    expect(painted.groups[GROUP]?.recentExpenses).toEqual([]);
    expect(painted.expenseHealth[EXPENSE]).toBeUndefined();
  });
});
