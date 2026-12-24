import {
  AT,
  content,
  EXPENSE,
  expenseVersion,
  groupId,
  ledgerOf,
  ledgerRpc,
  me,
  metadata,
  PEER,
  resetLedgerRefreshTest,
  sealedMetadata,
  setBrowserSessionUser,
} from "@/test/encrypted-ledger-refresh-test-support";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SealedGroupLedgerMetadata } from "@/groups/infrastructure/group-metadata-wire";
import { useAppStore } from "@/store/app-store";
import { rpc } from "@/shared/backend/rpc";
import { getAuthGeneration } from "@/shared/backend/session";
import { paintCachedLedgers, refreshLedgerProjection } from "@/groups/application/load-group";
import { LedgerError } from "@/shared/kernel/request-error";
import { knownCurrentEpoch, requestKeyringSync } from "@/keys/application/load-group-keys";
import { deleteGroupLedger, loadContents, loadGroupLedger, type CachedGroupLedger } from "@/ledger/infrastructure/ledger-cache";
import { stageLedgerFact } from "@/ledger/application/pending-facts";
import { portfolioRequestMark, syncLedgerPortfolio, syncVisibleLedgers } from "./load-all-groups";
import type { LedgerPortfolio, PortfolioGroup } from "@/conversations/infrastructure/all-groups-wire";
import { loadContentVersions, syncGroupLedger, syncGroupLedgerFrom } from "@/ledger/application/load-ledger";

const GROUPS = [1, 2, 3].map(groupId);
const ACTIVITIES = GROUPS.map((_, index) => `2026-11-02T1${index}:00:00.000Z`);
const INVITED = groupId(4);
const RPC = "get_ledger_portfolio_since";
const BATCH: LedgerPortfolio = {
  groups: GROUPS.map((id, index): PortfolioGroup => ({
    groupId: id,
    digest: id.replaceAll("-", ""),
    currentEpoch: 1,
    change: {
      metadata: { ...sealedMetadata(id, { lastActivityAt: ACTIVITIES[index] }), unreadCount: 3 },
      ledger: { facts: [], ledgerVersion: 5, hasMore: false },
      contents: [],
    },
  })),
};

const rpcMock = vi.mocked(rpc);

function holdBatch() {
  const started = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<LedgerPortfolio>();
  rpcMock.mockImplementationOnce(async () => {
    started.resolve();
    return answer.promise;
  });
  return { started: started.promise, resolve: answer.resolve, reject: answer.reject };
}

beforeEach(async () => {
  await resetLedgerRefreshTest();
  useAppStore.getState().applyLedgerMetadata([
    ...GROUPS.map((id, index) => metadata(id, { lastActivityAt: ACTIVITIES[index] })),
    metadata(INVITED, { status: "invited" }),
  ]);
  vi.mocked(loadGroupLedger).mockResolvedValue(null);
  vi.mocked(loadContents).mockResolvedValue(new Map([[EXPENSE, new Map([[1, content("Almoço")]])]]));
  rpcMock.mockImplementation(async (name, args) => name === RPC ? BATCH : ledgerRpc(name, args));
});

describe("syncLedgerPortfolio", () => {
  it("publishes every accepted group from one request in store order", async () => {
    await syncLedgerPortfolio();

    expect(rpcMock.mock.calls.map(([name]) => name)).toEqual([RPC]);
    expect(rpcMock).toHaveBeenCalledWith(RPC, {
      p_known: GROUPS.toReversed().map((groupId) => ({ groupId, afterSeq: 0, digest: null })),
      p_fact_limit: 100,
      p_chat_version: 1,
    }, expect.any(Function));
    expect(syncGroupLedger).not.toHaveBeenCalled();
    expect(loadContentVersions).not.toHaveBeenCalled();
    expect(requestKeyringSync).not.toHaveBeenCalled();
    const { ledgerRead } = useAppStore.getState();
    for (const id of GROUPS) expect(ledgerRead[id]).toEqual({ kind: "ready", lastSeq: 3 });
    expect(ledgerRead[INVITED]).toBeUndefined();
  });

  it("sends committed digests and keeps unchanged groups untouched", async () => {
    await syncLedgerPortfolio();
    const before = useAppStore.getState();
    vi.mocked(loadGroupLedger).mockImplementation(async (id) => ledgerOf(id));
    rpcMock.mockResolvedValueOnce({ groups: BATCH.groups.map((group) => ({ ...group, change: null })) });

    await syncLedgerPortfolio();

    expect(rpcMock).toHaveBeenLastCalledWith(RPC, expect.objectContaining({
      p_known: BATCH.groups.toReversed().map(({ groupId, digest }) => ({ groupId, afterSeq: 3, digest })),
    }), expect.any(Function));
    const after = useAppStore.getState();
    expect(after.groups).toBe(before.groups);
    expect(after.ledgerRead).toBe(before.ledgerRead);
    expect(vi.mocked(syncGroupLedgerFrom).mock.calls.map(([id]) => id)).toEqual(GROUPS.toReversed());
  });

  it("reuses committed digests after bootstrap rebuilds identical metadata", async () => {
    await syncLedgerPortfolio();
    useAppStore.getState().applyLedgerBootstrap({
      me,
      groups: GROUPS.map((id, index) => ({
        ...metadata(id, { lastActivityAt: ACTIVITIES[index] }),
        unreadCount: 3,
      })),
      serverTime: AT,
    });
    const before = useAppStore.getState();
    vi.mocked(loadGroupLedger).mockImplementation(async (id) => ledgerOf(id));
    rpcMock.mockResolvedValueOnce({ groups: BATCH.groups.map((group) => ({ ...group, change: null })) });

    await syncLedgerPortfolio();

    expect(rpcMock).toHaveBeenLastCalledWith(RPC, expect.objectContaining({
      p_known: BATCH.groups.toReversed().map(({ groupId, digest }) => ({ groupId, afterSeq: 3, digest })),
    }), expect.any(Function));
    expect(useAppStore.getState().groups).toBe(before.groups);
  });

  it("re-reads a ready group whose metadata a late bootstrap replaced", async () => {
    const [group] = BATCH.groups;
    await syncLedgerPortfolio();
    expect(useAppStore.getState().groups[group.groupId].unreadCount).toBe(3);

    useAppStore.getState().applyLedgerBootstrap({
      me,
      groups: [{ ...metadata(group.groupId), unreadCount: 2 }],
      serverTime: AT,
    });
    expect(useAppStore.getState().groups[group.groupId].unreadCount).toBe(2);
    rpcMock.mockResolvedValueOnce({ groups: [group] });

    await syncLedgerPortfolio();

    expect(rpcMock).toHaveBeenLastCalledWith(RPC, expect.objectContaining({
      p_known: [{ groupId: group.groupId, afterSeq: 0, digest: null }],
    }), expect.any(Function));
    expect(useAppStore.getState().groups[group.groupId].unreadCount).toBe(3);
  });

  it("does not reuse the digest of a ready group with a locked chat preview", async () => {
    const [group, ...rest] = BATCH.groups;
    if (group.change === null) throw new Error("expected changed fixture");
    const change = {
      ...group.change,
      metadata: {
        ...group.change.metadata,
        lastMessage: {
          id: groupId(5), clientId: groupId(6), groupId: group.groupId, senderId: PEER, sender: null,
          createdAt: AT, erased: false, epoch: 1, senderGeneration: 1, ct: "\\x0102",
          commitment: "\\x" + "00".repeat(32), signature: "\\x" + "00".repeat(64),
        },
      },
    } satisfies NonNullable<PortfolioGroup["change"]>;
    rpcMock.mockResolvedValueOnce({ groups: [{ ...group, change }, ...rest] });
    await syncLedgerPortfolio();
    expect(useAppStore.getState().groups[group.groupId].lastMessage).toMatchObject({ status: "locked" });
    expect(useAppStore.getState().ledgerRead[group.groupId]?.kind).toBe("ready");

    await syncLedgerPortfolio();

    expect(rpcMock).toHaveBeenLastCalledWith(RPC, expect.objectContaining({
      p_known: expect.arrayContaining([{ groupId: group.groupId, afterSeq: 0, digest: null }]),
    }), expect.any(Function));
  });

  it("re-reads a ready group that was projected with a pending edit", async () => {
    const [id] = GROUPS;
    const edit = expenseVersion({ groupId: id, expenseId: EXPENSE, seq: 0, versionNo: 2, totalCents: 3000 });
    const unstage = stageLedgerFact(id, edit, content("Almoço e café"));
    try {
      await syncLedgerPortfolio();
      expect(useAppStore.getState().ledgerRead[id]).toMatchObject({ kind: "ready", pending: true });

      await syncLedgerPortfolio();

      expect(rpcMock).toHaveBeenLastCalledWith(RPC, expect.objectContaining({
        p_known: expect.arrayContaining([{ groupId: id, afterSeq: 0, digest: null }]),
      }), expect.any(Function));
    } finally {
      unstage();
    }
  });

  it("keeps existing groups and read statuses when the batch fails", async () => {
    await syncLedgerPortfolio();
    const before = useAppStore.getState();
    rpcMock.mockRejectedValueOnce(new LedgerError("network"));

    await expect(syncLedgerPortfolio()).rejects.toMatchObject({ code: "network" });

    const after = useAppStore.getState();
    expect(after.groups).toBe(before.groups);
    expect(after.ledgerRead).toBe(before.ledgerRead);
    expect(after.reads).toBe(before.reads);
  });

  it("does not publish a prefetched group over a per-group read started during the batch", async () => {
    const batch = holdBatch();
    const sync = syncLedgerPortfolio();
    await batch.started;
    await refreshLedgerProjection(GROUPS[1]);
    batch.resolve(BATCH);
    await sync;

    expect(vi.mocked(syncGroupLedgerFrom).mock.calls.map(([id]) => id)).toEqual([GROUPS[2], GROUPS[0]]);
  });

  it("leaves the follow-up slot for a fresh refresh when a group read predates the batch", async () => {
    const [other, , id] = GROUPS;
    const requested = Promise.withResolvers<void>();
    const metadataAnswer = Promise.withResolvers<SealedGroupLedgerMetadata>();
    rpcMock.mockImplementationOnce(async (name) => {
      expect(name).toBe("get_group_ledger_metadata");
      requested.resolve();
      return metadataAnswer.promise;
    });
    const running = refreshLedgerProjection(id);
    await requested.promise;
    const batch = syncLedgerPortfolio();
    await vi.waitFor(() => expect(useAppStore.getState().ledgerRead[other]?.kind).toBe("ready"));

    const followUp = refreshLedgerProjection(id);
    metadataAnswer.resolve(sealedMetadata(id));
    await Promise.all([running, batch, followUp]);

    expect(vi.mocked(syncGroupLedger).mock.calls.filter(([groupId]) => groupId === id)).toHaveLength(2);
    expect(vi.mocked(syncGroupLedgerFrom).mock.calls.some(([groupId]) => groupId === id)).toBe(false);
  });

  it("confirms groups painted from cache while the batch is in flight", async () => {
    setBrowserSessionUser(me.id);
    useAppStore.setState({ lastBootstrappedAccountId: me.id });
    vi.mocked(loadGroupLedger).mockImplementation(async (id) => ledgerOf(id));
    const batch = holdBatch();
    const sync = syncLedgerPortfolio();
    await batch.started;
    try {
      await paintCachedLedgers();
      for (const id of GROUPS) expect(useAppStore.getState().ledgerRead[id]?.kind).toBe("stale");
    } finally {
      batch.resolve(BATCH);
      setBrowserSessionUser(null);
      await sync;
    }

    for (const id of GROUPS) expect(useAppStore.getState().ledgerRead[id]?.kind).toBe("ready");
  });

  it("does not undo an archive patch made while the batch is in flight", async () => {
    const [id] = GROUPS;
    const batch = holdBatch();
    const sync = syncLedgerPortfolio();
    await batch.started;
    useAppStore.getState().setGroupArchivedAt(id, AT);
    batch.resolve(BATCH);

    await sync;

    expect(useAppStore.getState().groups[id].archivedAt).toBe(AT);
    expect(vi.mocked(syncGroupLedgerFrom).mock.calls.some(([groupId]) => groupId === id)).toBe(false);
  });

  it("does not undo an archive patch made while a prefetched group is opening", async () => {
    const [id] = GROUPS;
    const started = Promise.withResolvers<void>();
    const ledger = Promise.withResolvers<CachedGroupLedger>();
    vi.mocked(syncGroupLedgerFrom).mockImplementation(async (groupId) => {
      if (groupId !== id) return ledgerOf(groupId);
      started.resolve();
      return ledger.promise;
    });
    const sync = syncLedgerPortfolio();
    await started.promise;
    useAppStore.getState().setGroupArchivedAt(id, AT);
    ledger.resolve(ledgerOf(id));

    await sync;

    expect(useAppStore.getState().groups[id].archivedAt).toBe(AT);
  });

  it("drops an answer that arrives after the account changes", async () => {
    const before = useAppStore.getState();
    const batch = holdBatch();
    const sync = syncLedgerPortfolio();
    await batch.started;
    vi.mocked(getAuthGeneration).mockReturnValue(2);
    batch.resolve(BATCH);
    await sync;

    expect(useAppStore.getState()).toBe(before);
    expect(syncGroupLedgerFrom).not.toHaveBeenCalled();
  });

  it("waits for one keyring sync before opening changed groups with an unknown epoch", async () => {
    vi.mocked(knownCurrentEpoch).mockImplementation((id) => id === GROUPS[1] ? undefined : 1);
    const started = Promise.withResolvers<void>();
    const keys = Promise.withResolvers<void>();
    vi.mocked(requestKeyringSync).mockImplementation(() => {
      started.resolve();
      return keys.promise;
    });

    const sync = syncLedgerPortfolio();
    await started.promise;
    expect(syncGroupLedgerFrom).not.toHaveBeenCalled();
    keys.resolve();
    await sync;

    expect(requestKeyringSync).toHaveBeenCalledOnce();
    expect(useAppStore.getState().ledgerRead[GROUPS[1]]?.kind).toBe("ready");
  });

  it("confirms a missing group separately and removes it when membership ended", async () => {
    const departed = GROUPS[1];
    rpcMock.mockImplementation(async (name) => {
      if (name === RPC) return { groups: BATCH.groups.filter(({ groupId }) => groupId !== departed) };
      throw new LedgerError("not_a_member");
    });

    await syncLedgerPortfolio();

    expect(rpcMock.mock.calls.map(([name]) => name)).toEqual([RPC, "get_group_ledger_metadata"]);
    expect(rpcMock).toHaveBeenLastCalledWith("get_group_ledger_metadata", {
      p_group_id: departed,
      p_chat_version: 1,
    }, expect.any(Function));
    expect(useAppStore.getState().groups[departed]).toBeUndefined();
    expect(deleteGroupLedger).toHaveBeenCalledExactlyOnceWith(departed);
  });

  it("publishes valid groups and re-reads only the group with malformed metadata", async () => {
    const [valid, bad, other] = GROUPS;
    const groups = BATCH.groups.map(({ groupId, digest, currentEpoch, change }) => {
      if (change === null) throw new Error("expected changed fixture");
      const metadata = groupId === bad
        ? { ...change.metadata, group: { ...change.metadata.group, id: other } }
        : change.metadata;
      return { groupId, digest, currentEpoch, metadata, ledger: change.ledger, contents: change.contents };
    });
    rpcMock.mockImplementation(async (name, args, decode) => {
      if (name === RPC) {
        const decoded = decode({ groups: [...groups, groups[1]] });
        if (decoded.ok) return decoded.value;
      }
      if (name !== RPC) {
        expect(name).toBe("get_group_ledger_metadata");
        expect(args).toMatchObject({ p_group_id: bad });
      }
      throw new LedgerError("invalid_wire");
    });

    const report = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      await syncLedgerPortfolio();

      expect(report).toHaveBeenCalledExactlyOnceWith(
        "[ledger-portfolio] ignored malformed group entries",
        { code: "invalid_wire", path: ["groups", 1, "metadata", "group", "id"] },
      );
    } finally {
      report.mockRestore();
    }

    expect(rpcMock.mock.calls.map(([name]) => name)).toEqual([RPC, "get_group_ledger_metadata"]);
    expect(syncGroupLedger).toHaveBeenCalledExactlyOnceWith(bad);
    const { ledgerRead } = useAppStore.getState();
    expect(ledgerRead[valid]?.kind).toBe("ready");
    expect(ledgerRead[other]?.kind).toBe("ready");
    expect(ledgerRead[bad]).toEqual({ kind: "error", code: "invalid_wire" });
  });

  it("coalesces overlapping syncs into one request and one follow-up", async () => {
    const batch = holdBatch();
    const syncs = [syncLedgerPortfolio(), syncLedgerPortfolio(), syncLedgerPortfolio()];
    await batch.started;
    expect(rpcMock).toHaveBeenCalledOnce();
    batch.resolve(BATCH);
    await Promise.all(syncs);

    expect(rpcMock.mock.calls.map(([name]) => name)).toEqual([RPC, RPC]);
  });
});

it("waits for keyring sync before bootstrap reads the portfolio", async () => {
  const keys = Promise.withResolvers<void>();
  vi.mocked(requestKeyringSync).mockReturnValue(keys.promise);

  const sync = syncVisibleLedgers(null);
  expect(rpcMock).not.toHaveBeenCalled();
  keys.resolve();
  await sync;

  expect(rpcMock.mock.calls.map(([name]) => name)).toEqual([RPC]);
});

describe("syncVisibleLedgers after a bootstrap that changed no metadata", () => {
  const portfolioReads = () => rpcMock.mock.calls.filter(([name]) => name === RPC).length;

  it("waits for the read sent after the bootstrap request instead of sending another", async () => {
    const mark = portfolioRequestMark();
    const batch = holdBatch();
    const focus = syncLedgerPortfolio();
    await batch.started;
    let settled = false;
    const visible = syncVisibleLedgers(mark).then(() => {
      settled = true;
    });
    await vi.waitFor(() => expect(requestKeyringSync).toHaveBeenCalledOnce());
    await Promise.resolve();
    expect(settled).toBe(false);

    batch.resolve(BATCH);
    await Promise.all([focus, visible]);

    expect(portfolioReads()).toBe(1);
    for (const id of GROUPS) expect(useAppStore.getState().ledgerRead[id]?.kind).toBe("ready");
  });

  it("reuses a read that already answered after the bootstrap request", async () => {
    const mark = portfolioRequestMark();
    await syncLedgerPortfolio();

    await syncVisibleLedgers(mark);

    expect(portfolioReads()).toBe(1);
  });

  it("reads again after an in-flight read whose request left before the bootstrap request", async () => {
    const batch = holdBatch();
    const focus = syncLedgerPortfolio();
    await batch.started;
    const mark = portfolioRequestMark();
    const visible = syncVisibleLedgers(mark);
    await vi.waitFor(() => expect(requestKeyringSync).toHaveBeenCalledOnce());
    expect(portfolioReads()).toBe(1);

    batch.resolve(BATCH);
    await Promise.all([focus, visible]);

    expect(portfolioReads()).toBe(2);
  });

  it("reads again when the bootstrap changed metadata", async () => {
    await syncLedgerPortfolio();

    await syncVisibleLedgers(null);

    expect(portfolioReads()).toBe(2);
  });

  it("reads again when a group is still pending after the reused read", async () => {
    const [id] = GROUPS;
    const edit = expenseVersion({ groupId: id, expenseId: EXPENSE, seq: 0, versionNo: 2, totalCents: 3000 });
    const unstage = stageLedgerFact(id, edit, content("Almoço e café"));
    try {
      const mark = portfolioRequestMark();
      await syncLedgerPortfolio();
      expect(useAppStore.getState().ledgerRead[id]).toMatchObject({ kind: "ready", pending: true });

      await syncVisibleLedgers(mark);

      expect(portfolioReads()).toBe(2);
    } finally {
      unstage();
    }
  });

  it("does not reuse a read answered for another account", async () => {
    const mark = portfolioRequestMark();
    await syncLedgerPortfolio();
    vi.mocked(getAuthGeneration).mockReturnValue(2);

    await syncVisibleLedgers(mark);

    expect(portfolioReads()).toBe(2);
  });

  it("sends its own read when the reused read fails", async () => {
    const mark = portfolioRequestMark();
    const batch = holdBatch();
    const focus = syncLedgerPortfolio();
    await batch.started;
    const visible = syncVisibleLedgers(mark);
    await vi.waitFor(() => expect(requestKeyringSync).toHaveBeenCalledOnce());

    batch.reject(new LedgerError("network"));

    await expect(focus).rejects.toMatchObject({ code: "network" });
    await expect(visible).resolves.toBeUndefined();
    expect(portfolioReads()).toBe(2);
    for (const id of GROUPS) expect(useAppStore.getState().ledgerRead[id]?.kind).toBe("ready");
  });

  it("re-reads a group in error after the reused read fails", async () => {
    const [id] = GROUPS;
    await syncLedgerPortfolio();
    const snapshot = useAppStore.getState().groups[id];
    useAppStore.getState().applyLedgerProjection({ snapshot, status: { kind: "error", code: "network" }, health: {} });
    vi.mocked(syncGroupLedgerFrom).mockClear();
    const mark = portfolioRequestMark();
    const batch = holdBatch();
    const focus = syncLedgerPortfolio();
    await batch.started;
    const visible = syncVisibleLedgers(mark);
    await vi.waitFor(() => expect(requestKeyringSync).toHaveBeenCalledOnce());

    batch.reject(new LedgerError("network"));
    await expect(focus).rejects.toMatchObject({ code: "network" });
    await visible;

    expect(portfolioReads()).toBe(3);
    const fallbackRead = rpcMock.mock.invocationCallOrder.filter((_, index) => rpcMock.mock.calls[index][0] === RPC)[2];
    const groupReads = vi.mocked(syncGroupLedgerFrom).mock.calls.flatMap(([groupId], index) =>
      groupId === id ? [vi.mocked(syncGroupLedgerFrom).mock.invocationCallOrder[index]] : []);
    expect(groupReads).toHaveLength(1);
    expect(groupReads[0]).toBeGreaterThan(fallbackRead);
    expect(useAppStore.getState().ledgerRead[id]?.kind).toBe("ready");
  });
});
