import { beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod/mini";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import type { SealedGroupLedgerMetadata } from "@/groups/infrastructure/group-metadata-wire";
import { encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import { foldGroupLedger, type CachedGroupLedger } from "@/ledger/domain/fold";
import type { ContentV1, DecryptedExpenseVersion, DecryptedFact, MoneyV1 } from "@/ledger/domain/facts";
import { useAppStore } from "@/store/app-store";
import { expenseReadKey, settlementReadKey } from "@/store/read-keys";
import type { OpenedGroupMetadata } from "@/groups/domain/group-snapshot";
import type { Settlement } from "@/ledger/domain/settlement-record";
import type { Me } from "@/people/domain/person";
import { rpc } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { currentEpochKey } from "@/keys/application/load-group-keys";
import { FOLD_VERSION, readCachedContents, readCachedLedger } from "@/ledger/infrastructure/ledger-cache";
import type * as LedgerCache from "@/ledger/infrastructure/ledger-cache";
import { loadMoreExpenses, loadMyExpenses, loadExpense } from "@/expenses/application/load-expenses";
import { loadContentVersions, loadExpenseHistory, loadLedger } from "@/ledger/application/load-ledger";
import { loadSettlement } from "@/settlements/application/load-payment";
import type { ExpenseSummary } from "@/ledger/domain/expense-record";
import { expenseSummariesOf } from "@/ledger/domain/ledger-views";
import { loadSharedSpending } from "./load-shared-spending";
import { invalidateReadAttempts } from "@/store/read-status";
import { openGroupProfileWire } from "./group-profile";
import type * as SealedGroupProfile from "./group-profile";

vi.mock("@/shared/backend/rpc", () => ({
  rpc: vi.fn(),
}));
vi.mock("@/keys/application/load-group-keys", () => ({
  currentEpochKey: vi.fn(),
  requestGroupKeys: vi.fn(),
}));
vi.mock("@/ledger/application/load-ledger", () => ({
  loadContentVersions: vi.fn(),
  loadExpenseHistory: vi.fn(),
  loadLedger: vi.fn(),
}));
vi.mock("@/ledger/infrastructure/ledger-cache", async (importOriginal) => ({
  ...(await importOriginal<typeof LedgerCache>()),
  readCachedContents: vi.fn(),
  readCachedLedger: vi.fn(),
  deleteCachedLedger: vi.fn(),
}));
vi.mock("./group-profile", async (importOriginal) => ({
  ...(await importOriginal<typeof SealedGroupProfile>()),
  openGroupProfileWire: vi.fn(),
}));

const at = (minute: number): string => `2026-11-02T10:${String(minute).padStart(2, "0")}:00.000Z`;
const uid = (prefix: string, n: number): string => `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ME, PEER, OTHER] = [1, 2, 3].map((n) => uid("00000000", n));
const [G1, G2] = [1, 2].map((n) => uid("20000000", n));
const expenseId = (n: number): string => uid("30000000", n);
const [S1, S2] = [1, 2].map((n) => uid("40000000", n));

const me: Me = {
  id: ME,
  handle: "ana",
  name: "Ana",
  avatarUrl: null,
  isBot: false,
  email: "ana@example.com",
  onboarded: true,
  notificationPreferences: {},
};

let seq = 0;
let wire: Record<string, unknown> = {};

function metadata(groupId: string): OpenedGroupMetadata {
  const profile = (id: string) => ({ id, handle: id.slice(-4), name: id.slice(-4), avatarUrl: null, isBot: false });
  return {
    group: {
      id: groupId,
      kind: "group",
      name: "Viagem",
      creatorId: ME,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 9,
      createdAt: at(0),
    },
    dmCounterparty: null,
    dmState: "normal",
    members: [ME, PEER, OTHER].map((userId) => ({
      groupId,
      userId,
      status: "accepted" as const,
      invitedBy: null,
      acceptedAt: at(0),
      user: profile(userId),
    })),
    lastEventId: 3,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: at(0),
    archivedAt: null,
    financialHistorySharedAt: null,
    formerMembers: [],
    overview: { avatar: { kind: "initials" } },
  };
}

function sealedMetadata(groupId: string): SealedGroupLedgerMetadata {
  const profile = (id: string) => ({ id, handle: id.slice(-4), name: id.slice(-4), avatarUrl: null, isBot: false });
  return {
    group: {
      id: groupId,
      kind: "group",
      creatorId: ME,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 9,
      createdAt: at(0),
    },
    profile: { epoch: 1, revision: 1, ct: "\\x0102" },
    dmCounterparty: null,
    dmState: "normal",
    members: [ME, PEER, OTHER].map((userId) => ({
      groupId,
      userId,
      status: "accepted" as const,
      invitedBy: null,
      acceptedAt: at(0),
      user: profile(userId),
    })),
    lastEventId: 3,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: at(0),
    archivedAt: null,
    financialHistorySharedAt: null,
    formerMembers: [],
  };
}

function money(payerId: string, shares: [string, number][]): MoneyV1 {
  const totalCents = shares.reduce((sum, [, cents]) => sum + cents, 0);
  return {
    v: 1,
    expenseType: "single_amount",
    totalCents,
    participants: shares.map(([userId]) => ({ kind: "user", userId })),
    shares: shares.map(([, cents]) => cents),
    payers: [{ participantIndex: shares.findIndex(([userId]) => userId === payerId), amountCents: totalCents }],
    assignmentRoomId: null,
  };
}

function version(input: {
  groupId: string;
  expenseId: string;
  versionNo: number;
  money: MoneyV1;
  minute: number;
}): DecryptedExpenseVersion {
  seq += 1;
  return {
    kind: "expense_version",
    seq,
    groupId: input.groupId,
    expenseId: input.expenseId,
    versionNo: input.versionNo,
    authorId: ME,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    lifecycle: "active",
    participantUserIds: input.money.participants.flatMap((p) => (p.kind === "user" ? [p.userId] : [])).sort(),
    guestIds: input.money.participants.flatMap((p) => (p.kind === "guest" ? [p.guestId] : [])).sort(),
    money: input.money,
    moneyJson: encodeMoneyV1(input.money),
    signatureValid: true,
    createdAt: at(input.minute),
  };
}

function members(groupId: string): DecryptedFact[] {
  return [ME, PEER, OTHER].map((userId) => {
    seq += 1;
    return { kind: "membership", seq, groupId, userId, change: "accepted", createdAt: at(0) };
  });
}

function ledgerOf(groupId: string, facts: DecryptedFact[], blockedAtSeq: number | null = null): CachedGroupLedger {
  const state = foldGroupLedger(groupId, facts);
  return { foldVersion: FOLD_VERSION, groupId, lastSeq: state.lastSeq, state, blockedAtSeq };
}

function content(title: string): ContentV1 {
  return {
    v: 1,
    title,
    merchantName: null,
    occurredOn: "2026-11-01",
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    items: [],
    itemAssignments: null,
    splitMethod: "equal",
  };
}

const pair = money(ME, [
  [ME, 500],
  [PEER, 500],
]);
const doubled = money(ME, [
  [ME, 1000],
  [PEER, 1000],
]);

beforeEach(async () => {
  vi.clearAllMocks();
  seq = 0;
  invalidateReadAttempts();
  useAppStore.getState().reset();
  useAppStore.setState({ me });
  vi.mocked(openGroupProfileWire).mockResolvedValue({ v: 1, name: "Viagem", avatar: { kind: "initials" } });
  vi.mocked(currentEpochKey).mockResolvedValue({ epoch: 1, key: await importAeadKey(new Uint8Array(32)) });
  vi.mocked(readCachedContents).mockResolvedValue(new Map());
  vi.mocked(readCachedLedger).mockResolvedValue(null);
  vi.mocked(loadContentVersions).mockImplementation(async (groupId, refs) =>
    refs.map(({ expenseId: id, versionNo }) => ({
      groupId,
      expenseId: id,
      versionNo,
      content: content(`Conta ${id.slice(-2)}`),
    })),
  );
  wire = {};
  vi.mocked(rpc).mockImplementation(
    async (
      name: unknown,
      args: unknown,
      decode: (raw: unknown) => {
        ok: boolean;
        value?: unknown;
      },
    ) => {
      const metadataArgs = z.object({ p_group_id: z.unknown() }).safeParse(args);
      const raw =
        name === "get_group_ledger_metadata" && metadataArgs.success
          ? sealedMetadata(String(metadataArgs.data.p_group_id))
          : wire[String(name)];
      const parsed = decode(raw);
      if (!parsed.ok) throw new RequestError("invalid_wire");
      return parsed.value;
    },
  );
});

describe("loadExpense", () => {
  const E1 = expenseId(1);
  function edited(blockedAtSeq: number | null = null): CachedGroupLedger {
    return ledgerOf(
      G1,
      [
        ...members(G1),
        version({ groupId: G1, expenseId: E1, versionNo: 1, money: pair, minute: 1 }),
        version({ groupId: G1, expenseId: E1, versionNo: 2, money: doubled, minute: 2 }),
      ],
      blockedAtSeq,
    );
  }

  it.each([
    ["no list", null],
    ["its group's list", G1],
    ["the list of a group that refused it", G2],
  ])(
    "projects a bill on %s from the locator, the fold and only the history rows that verified",
    async (_list, listedIn) => {
      const ledger = edited();
      const [row] = expenseSummariesOf({ state: ledger.state, contents: new Map(), viewerId: ME });
      if (listedIn !== null) useAppStore.setState({ expenses: { [E1]: { ...row, groupId: listedIn } } });
      const [first, second] = [...(ledger.state.expenses.get(E1)?.versions ?? [])];
      wire.get_ledger_expense_context = { groupId: G1, assignmentRoom: null, claimLinks: [] };
      vi.mocked(loadLedger).mockImplementation(async (id) => (id === G1 ? ledger : ledgerOf(id, members(id))));
      vi.mocked(loadExpenseHistory).mockResolvedValue({
        versions: [
          {
            ...version({ groupId: G1, expenseId: E1, versionNo: 1, money: pair, minute: 1 }),
            seq: first.seq,
            money: null,
            signatureValid: false,
          },
          { ...version({ groupId: G1, expenseId: E1, versionNo: 2, money: doubled, minute: 2 }), seq: second.seq },
        ],
        contents: new Map([
          [1, content("Almoço")],
          [2, content("Almoço e café")],
        ]),
        contentHashes: new Map(),
        chainValid: false,
      });
      await loadExpense(E1);

      const detail = useAppStore.getState().expenseDetails[E1];
      expect(detail?.versions.map(({ versionNo, title }) => ({ versionNo, title }))).toEqual([
        { versionNo: 2, title: "Almoço e café" },
      ]);
      expect(detail?.expense).toMatchObject({ groupId: G1, creatorId: ME, createdAt: at(1), currentVersionNo: 2 });
      expect(detail?.participants.map(({ user, shareCents }) => ({ id: user?.id, shareCents }))).toEqual([
        { id: ME, shareCents: 1000 },
        { id: PEER, shareCents: 1000 },
      ]);
      expect(useAppStore.getState().expenseHealth[E1]).toMatchObject({ chainValid: false, lastRecordedVersionNo: 2 });
      expect(useAppStore.getState().expenses[E1]).toMatchObject({ title: "Almoço e café", versionNo: 2 });
    },
  );

  it("reads a listed bill's group and history beside its locator, whose refusal is the one that counts", async () => {
    const [row] = expenseSummariesOf({ state: edited().state, contents: new Map(), viewerId: ME });
    useAppStore.setState({ expenses: { [E1]: row } });
    const locator = Promise.withResolvers<never>();
    vi.mocked(rpc).mockReturnValueOnce(locator.promise);
    vi.mocked(loadExpenseHistory).mockRejectedValue(new RequestError("network"));

    const read = loadExpense(E1);
    await vi.waitFor(() => expect(loadLedger).toHaveBeenCalledWith(G1));
    expect(loadExpenseHistory).toHaveBeenCalledWith(E1);
    expect(vi.mocked(rpc).mock.calls.map(([name]) => name)).toEqual([
      "get_ledger_expense_context",
      "get_group_ledger_metadata",
    ]);
    locator.reject(new RequestError("expense_not_found"));

    await expect(read).rejects.toMatchObject({ code: "expense_not_found" });
  });

  it("refuses a malformed locator and a locked group without publishing", async () => {
    wire.get_ledger_expense_context = { groupId: G1, assignmentRoom: null };
    await expect(loadExpense(E1)).rejects.toMatchObject({ code: "invalid_wire" });

    wire.get_ledger_expense_context = { groupId: G1, assignmentRoom: null, claimLinks: [] };
    vi.mocked(loadLedger).mockResolvedValue(edited(4));
    vi.mocked(loadExpenseHistory).mockResolvedValue({
      versions: [],
      contents: new Map(),
      contentHashes: new Map(),
      chainValid: true,
    });
    await expect(loadExpense(E1)).rejects.toMatchObject({ code: "group_locked" });
    expect(useAppStore.getState().reads[expenseReadKey(E1)]).toEqual({ status: "error", code: "group_locked" });
    expect(useAppStore.getState().expenseDetails[E1]).toBeUndefined();
  });
});

describe("loadSettlement", () => {
  function settled(blockedAtSeq: number | null = null): CachedGroupLedger {
    const facts: DecryptedFact[] = [
      ...members(G1),
      version({ groupId: G1, expenseId: expenseId(1), versionNo: 1, money: pair, minute: 1 }),
    ];
    for (const [settlementId, cents] of [
      [S1, 200],
      [S2, 100],
    ] as const) {
      seq += 1;
      facts.push({
        kind: "settlement",
        seq,
        groupId: G1,
        settlementId,
        operationId: settlementId,
        fromKind: "user",
        fromId: PEER,
        toUserId: ME,
        authorId: PEER,
        authorGeneration: 1,
        epoch: 1,
        schemaVersion: 1,
        allowOverpay: false,
        money: { v: 1, amountCents: cents, allowOverpay: false },
        signatureValid: true,
        createdAt: at(seq),
      });
    }
    seq += 1;
    facts.push({
      kind: "settlement_void",
      seq,
      groupId: G1,
      settlementId: S2,
      authorId: ME,
      authorGeneration: 1,
      signatureValid: true,
      createdAt: at(20),
    });
    return ledgerOf(G1, facts, blockedAtSeq);
  }

  it("reads a voided payment from the fold and locates the group only when it is unknown", async () => {
    vi.mocked(loadLedger).mockResolvedValue(settled());
    await loadSettlement(S2, G1);
    expect(rpc).not.toHaveBeenCalled();
    expect(useAppStore.getState().settlementDetails[S2]).toMatchObject({
      status: "voided",
      amountCents: 100,
      voidedBy: ME,
      voidedAt: at(20),
      createdBy: PEER,
    });

    wire.get_ledger_settlement_group = { groupId: G1 };
    await loadSettlement(S1);
    expect(rpc).toHaveBeenCalledWith("get_ledger_settlement_group", { p_settlement_id: S1 }, expect.any(Function));
    expect(useAppStore.getState().settlementDetails[S1]).toMatchObject({ status: "confirmed", amountCents: 200 });
  });

  it("evicts a payment the fold does not hold and keeps it while the group is locked", async () => {
    const cached: Settlement = {
      id: S1,
      operationId: S1,
      groupId: G1,
      fromKind: "user",
      fromId: PEER,
      toUserId: ME,
      amountCents: 200,
      status: "confirmed",
      createdBy: PEER,
      createdAt: at(1),
      confirmedAt: at(1),
      voidedAt: null,
      voidedBy: null,
    };
    useAppStore.getState().applySettlementDetail(cached);
    vi.mocked(loadLedger).mockResolvedValue(settled(5));
    await expect(loadSettlement(S1, G1)).rejects.toMatchObject({ code: "group_locked" });
    expect(useAppStore.getState().settlementDetails[S1]).toEqual(cached);

    vi.mocked(loadLedger).mockResolvedValue(ledgerOf(G1, members(G1)));
    await expect(loadSettlement(S1, G1)).rejects.toMatchObject({ code: "settlement_not_found" });
    expect(useAppStore.getState().settlementDetails[S1]).toBeUndefined();
    expect(useAppStore.getState().reads[settlementReadKey(S1)]).toEqual({
      status: "error",
      code: "settlement_not_found",
    });
  });
});

describe("shared spending and bill pages", () => {
  function accepted(groupIds: string[]): void {
    useAppStore.getState().applyLedgerMetadata(groupIds.map(metadata));
  }

  it("sums shared spending over every accepted group and publishes nothing while one is locked", async () => {
    accepted([G1, G2]);
    const ledgers = {
      [G1]: ledgerOf(G1, [
        ...members(G1),
        version({ groupId: G1, expenseId: expenseId(1), versionNo: 1, money: pair, minute: 1 }),
      ]),
      [G2]: ledgerOf(G2, [
        ...members(G2),
        version({ groupId: G2, expenseId: expenseId(2), versionNo: 1, money: doubled, minute: 2 }),
        version({
          groupId: G2,
          expenseId: expenseId(3),
          versionNo: 1,
          money: money(ME, [
            [ME, 300],
            [OTHER, 300],
          ]),
          minute: 3,
        }),
      ]),
    };
    vi.mocked(loadLedger).mockImplementation(async (id: string) => ledgers[id]);
    await loadSharedSpending(PEER);
    expect(useAppStore.getState().sharedSpending[PEER]).toEqual({
      expenseCount: 2,
      totalCents: 3000,
      myShareCents: 1500,
      theirShareCents: 1500,
      lastBills: [
        { id: expenseId(2), createdAt: at(2) },
        { id: expenseId(1), createdAt: at(1) },
      ],
    });
    await expect(loadSharedSpending(ME)).rejects.toMatchObject({ code: "invalid_argument" });

    ledgers[G2] = { ...ledgers[G2], blockedAtSeq: 4 };
    await expect(loadSharedSpending(OTHER)).rejects.toMatchObject({ code: "group_locked" });
    expect(useAppStore.getState().sharedSpending[OTHER]).toBeUndefined();
  });

  it("keeps a bill that moved on while the spending read was still running", async () => {
    accepted([G1]);
    const E1 = expenseId(1);
    vi.mocked(loadLedger).mockResolvedValue(
      ledgerOf(G1, [...members(G1), version({ groupId: G1, expenseId: E1, versionNo: 1, money: pair, minute: 1 })]),
    );
    const held = Promise.withResolvers<void>();
    vi.mocked(loadContentVersions).mockImplementationOnce(async () => {
      await held.promise;
      return [{ groupId: G1, expenseId: E1, versionNo: 1, content: content("Antiga") }];
    });
    const read = loadSharedSpending(PEER);
    await vi.waitFor(() => expect(loadContentVersions).toHaveBeenCalledOnce());
    useAppStore.getState().patch(() => ({
      ledgerRead: { [G1]: { kind: "ready", lastSeq: 99 } },
      expenses: { [E1]: { id: E1, groupId: G1, title: "Nova", totalCents: 2000 } as ExpenseSummary },
    }));

    held.resolve();
    await read;

    expect(useAppStore.getState().expenses[E1]).toMatchObject({ title: "Nova", totalCents: 2000 });
  });

  it("opens the bills it names, even behind each group's newest page", async () => {
    accepted([G1]);
    const facts: DecryptedFact[] = [...members(G1)];
    for (let n = 1; n <= 3; n++)
      facts.push(version({ groupId: G1, expenseId: expenseId(n), versionNo: 1, money: pair, minute: n }));
    for (let n = 4; n <= 23; n++) {
      facts.push(
        version({
          groupId: G1,
          expenseId: expenseId(n),
          versionNo: 1,
          money: money(ME, [
            [ME, 300],
            [OTHER, 300],
          ]),
          minute: n,
        }),
      );
    }
    vi.mocked(loadLedger).mockResolvedValue(ledgerOf(G1, facts));

    await loadSharedSpending(PEER);

    const { sharedSpending, expenses } = useAppStore.getState();
    expect(sharedSpending[PEER]?.lastBills.map(({ id }) => expenses[id]?.title)).toEqual([
      "Conta 03",
      "Conta 02",
      "Conta 01",
    ]);
  });

  it("pages a group below its list cursor with one content request and a total over the fold", async () => {
    accepted([G1]);
    const facts: DecryptedFact[] = [...members(G1)];
    for (let n = 1; n <= 22; n++)
      facts.push(version({ groupId: G1, expenseId: expenseId(n), versionNo: 1, money: pair, minute: n }));
    vi.mocked(loadLedger).mockResolvedValue(ledgerOf(G1, facts));
    useAppStore.setState({
      expenseLists: { [G1]: { ids: [], cursor: { createdAt: at(3), id: expenseId(3) }, complete: false, total: null } },
    });
    await loadMoreExpenses(G1);

    expect(loadContentVersions).toHaveBeenCalledTimes(1);
    expect(loadContentVersions).toHaveBeenCalledWith(G1, [
      { expenseId: expenseId(2), versionNo: 1 },
      { expenseId: expenseId(1), versionNo: 1 },
    ]);
    expect(useAppStore.getState().expenseLists[G1]).toMatchObject({
      ids: [expenseId(2), expenseId(1)],
      cursor: null,
      complete: true,
      total: 22,
    });
    expect(useAppStore.getState().expenses[expenseId(2)]?.title).toBe("Conta 02");
    expect(useAppStore.getState().expenseHealth[expenseId(1)]).toMatchObject({ contentInconsistent: false });
  });

  it("lists the viewer's own bills across groups newest first and refuses a locked group", async () => {
    accepted([G1, G2]);
    const strangers = money(PEER, [
      [PEER, 400],
      [OTHER, 400],
    ]);
    const ledgers = {
      [G1]: ledgerOf(G1, [
        ...members(G1),
        version({ groupId: G1, expenseId: expenseId(1), versionNo: 1, money: pair, minute: 1 }),
      ]),
      [G2]: ledgerOf(G2, [
        ...members(G2),
        version({ groupId: G2, expenseId: expenseId(2), versionNo: 1, money: doubled, minute: 2 }),
        {
          ...version({ groupId: G2, expenseId: expenseId(3), versionNo: 1, money: strangers, minute: 3 }),
          authorId: PEER,
        },
      ]),
    };
    vi.mocked(loadLedger).mockImplementation(async (id: string) => ledgers[id]);
    await loadMyExpenses();
    expect(useAppStore.getState().myExpenses).toMatchObject({
      ids: [expenseId(2), expenseId(1)],
      complete: true,
      total: 2,
      cursor: null,
    });

    ledgers[G1] = { ...ledgers[G1], blockedAtSeq: 4 };
    await expect(loadMyExpenses()).rejects.toMatchObject({ code: "group_locked" });
    expect(useAppStore.getState().myExpenses.ids).toEqual([expenseId(2), expenseId(1)]);
  });

  it("lists bills and spending from the folds the groups show, asking only for one still without a finished read", async () => {
    accepted([G1, G2]);
    const ledgers = Object.fromEntries(
      [G1, G2].map((id, index) => [
        id,
        ledgerOf(id, [
          ...members(id),
          version({ groupId: id, expenseId: expenseId(index + 1), versionNo: 1, money: pair, minute: index + 1 }),
        ]),
      ]),
    );
    vi.mocked(readCachedLedger).mockImplementation(async (id) => ledgers[id]);
    vi.mocked(loadLedger).mockImplementation(async (id) => ledgers[id]);
    useAppStore.setState({
      ledgerRead: { [G1]: { kind: "ready", lastSeq: ledgers[G1].lastSeq }, [G2]: { kind: "stale", lastSeq: 1 } },
    });

    await loadMyExpenses();
    await loadSharedSpending(PEER);

    expect(vi.mocked(loadLedger).mock.calls).toEqual([[G2], [G2]]);
    expect(useAppStore.getState().myExpenses).toMatchObject({ ids: [expenseId(2), expenseId(1)], total: 2 });
    expect(useAppStore.getState().sharedSpending[PEER]).toMatchObject({ expenseCount: 2, totalCents: 2000 });
  });
});
