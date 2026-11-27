import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { importAeadKey } from "@/lib/e2ee/aead";
import { encodeMoneyV1 } from "@/lib/ledger/facts/codec";
import { foldGroupLedger } from "@/lib/ledger/facts/fold";
import type { ContentV1, DecryptedExpenseVersion, DecryptedFact, MoneyV1 } from "@/lib/ledger/facts/types";
import { groupReadKey, useAppStore } from "@/stores/app-store";
import type { GroupLedgerMetadata, GroupMember, LedgerEvent, LedgerPosition, Me, MemberStatus } from "@/types/ledger";
import { rpc } from "./client";
import {
  loadLedgerActivity, loadLedgerConversation, publishLedgerOverlay, refreshLedgerProjection, requireReadyLedger,
  syncVisibleLedgers,
} from "./encrypted-ledger-refresh";
import { LedgerError } from "./errors";
import { currentEpochKey, requestKeyringSync } from "./keys";
import { deleteGroupLedger, FOLD_VERSION, loadContents, loadGroupLedger, type CachedGroupLedger } from "./ledger-cache";
import type * as LedgerCache from "./ledger-cache";
import { stageLedgerFact } from "./ledger-optimistic";
import { loadContentVersions, syncGroupLedger } from "./ledger-read";
import { invalidateReadAttempts } from "./read-attempt";

vi.mock("./client", () => ({ rpc: vi.fn(), getAuthGeneration: () => 1 }));
vi.mock("./keys", () => ({ currentEpochKey: vi.fn(), requestKeyringSync: vi.fn() }));
vi.mock("./ledger-read", () => ({ syncGroupLedger: vi.fn(), loadContentVersions: vi.fn() }));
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

function ledgerOf(id: string, blockedAtSeq: number | null = null): CachedGroupLedger {
  const facts: DecryptedFact[] = [
    { kind: "membership", seq: 1, groupId: id, userId: ME_ID, change: "accepted", createdAt: AT },
    { kind: "membership", seq: 2, groupId: id, userId: PEER, change: "accepted", createdAt: AT },
    expenseVersion({ groupId: id, expenseId: EXPENSE, seq: 3, versionNo: 1, totalCents: 1000 }),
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

beforeEach(async () => {
  vi.clearAllMocks();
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
  vi.mocked(rpc).mockImplementation(async (_name: unknown, args: unknown) => {
    if (typeof args !== "object" || args === null || !("p_group_id" in args) || typeof args.p_group_id !== "string") {
      throw new LedgerError("invalid_argument");
    }
    return metadata(args.p_group_id);
  });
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
});
