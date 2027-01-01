import {
  AT,
  content,
  EXPENSE,
  expenseVersion,
  groupId,
  ledgerOf,
  ME_ID,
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
import { showCachedGroups, readGroup } from "@/groups/application/read-group";
import { RequestError } from "@/shared/kernel/request-error";
import { requestGroupKeys } from "@/keys/application/load-group-keys";
import { knownCurrentEpoch } from "@/keys/application/epoch-keys";
import { deleteCachedLedger, readCachedContents, readCachedLedger } from "@/ledger/infrastructure/ledger-cache";
import { type CachedGroupLedger } from "@/ledger/domain/fold";
import { stageLedgerFact } from "@/ledger/application/pending-facts";
import { selectMoneyRead } from "@/groups/application/money-read";
import {
  allGroupsRequestMark,
  catchUpGroup,
  type EarlyReads,
  loadAllGroups,
  loadVisibleGroups,
  startEarlyReads,
} from "./load-all-groups";
import type { AllGroups, AllGroupsEntry } from "@/conversations/infrastructure/all-groups-wire";
import { loadContentVersions, loadLedger, loadLedgerFrom, resolveAuthorKeys } from "@/ledger/application/load-ledger";
import { startNewSession } from "@/shared/backend/session";
import { mergeChatBroadcast } from "@/conversations/application/live-chat";
import { UNOPENED_GROUP_NAME } from "@/groups/domain/group-snapshot";
import { groupReadKey } from "@/store/read-keys";
import { readInFlight } from "@/store/read-status";

const GROUPS = [1, 2, 3].map(groupId);
const ACTIVITIES = GROUPS.map((_, index) => `2026-11-02T1${index}:00:00.000Z`);
const INVITED = groupId(4);
const RPC = "get_ledger_portfolio_since";
const BATCH: AllGroups = {
  groups: GROUPS.map((id, index): AllGroupsEntry => ({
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
  const answer = Promise.withResolvers<AllGroups>();
  rpcMock.mockImplementationOnce(async () => {
    started.resolve();
    return answer.promise;
  });
  return { started: started.promise, resolve: answer.resolve, reject: answer.reject };
}

/** Starts `loadAllGroups` and returns once its request has left and is still unanswered. */
async function heldLoad() {
  const batch = holdBatch();
  const load = loadAllGroups();
  await batch.started;
  return { batch, load };
}

function expectAsked(p_known: unknown) {
  expect(rpcMock).toHaveBeenLastCalledWith(RPC, expect.objectContaining({ p_known }), expect.any(Function));
}

const moneyReads = () => GROUPS.map((id) => selectMoneyRead(useAppStore.getState(), id));
const portfolioReads = () => rpcMock.mock.calls.filter(([name]) => name === RPC).length;

beforeEach(async () => {
  await resetLedgerRefreshTest();
  useAppStore
    .getState()
    .applyLedgerMetadata([
      ...GROUPS.map((id, index) => metadata(id, { lastActivityAt: ACTIVITIES[index] })),
      metadata(INVITED, { status: "invited" }),
    ]);
  vi.mocked(readCachedLedger).mockResolvedValue(null);
  vi.mocked(readCachedContents).mockResolvedValue(new Map([[EXPENSE, new Map([[1, content("Almoço")]])]]));
  rpcMock.mockImplementation(async (name, args) => (name === RPC ? BATCH : ledgerRpc(name, args)));
});

describe("loadAllGroups", () => {
  it("publishes every accepted group from one request in store order", async () => {
    await loadAllGroups();

    expect(rpcMock.mock.calls.map(([name]) => name)).toEqual([RPC]);
    expect(rpcMock).toHaveBeenCalledWith(
      RPC,
      {
        p_known: GROUPS.toReversed().map((groupId) => ({ groupId, afterSeq: 0, digest: null })),
        p_fact_limit: 100,
        p_chat_version: 1,
        p_fact_version: 3,
      },
      expect.any(Function),
    );
    expect(loadLedger).not.toHaveBeenCalled();
    expect(loadContentVersions).not.toHaveBeenCalled();
    expect(requestGroupKeys).not.toHaveBeenCalled();
    const { ledgerRead } = useAppStore.getState();
    for (const id of GROUPS) expect(ledgerRead[id]).toEqual({ kind: "ready", lastSeq: 3 });
    expect(ledgerRead[INVITED]).toBeUndefined();
  });

  it("sends committed digests and keeps unchanged groups untouched", async () => {
    await loadAllGroups();
    const before = useAppStore.getState();
    vi.mocked(readCachedLedger).mockImplementation(async (id) => ledgerOf(id));
    rpcMock.mockResolvedValueOnce({ groups: BATCH.groups.map((group) => ({ ...group, change: null })) });

    await loadAllGroups();

    expectAsked(BATCH.groups.toReversed().map(({ groupId, digest }) => ({ groupId, afterSeq: 3, digest })));
    const after = useAppStore.getState();
    expect(after.groups).toBe(before.groups);
    expect(after.ledgerRead).toBe(before.ledgerRead);
    expect(vi.mocked(loadLedgerFrom).mock.calls.map(([id]) => id)).toEqual(GROUPS.toReversed());
  });

  it("reuses committed digests after bootstrap rebuilds identical metadata", async () => {
    await loadAllGroups();
    useAppStore.getState().applyLedgerBootstrap({
      me,
      groups: GROUPS.map((id, index) => ({
        ...metadata(id, { lastActivityAt: ACTIVITIES[index] }),
        unreadCount: 3,
      })),
      serverTime: AT,
    });
    const before = useAppStore.getState();
    vi.mocked(readCachedLedger).mockImplementation(async (id) => ledgerOf(id));
    rpcMock.mockResolvedValueOnce({ groups: BATCH.groups.map((group) => ({ ...group, change: null })) });

    await loadAllGroups();

    expectAsked(BATCH.groups.toReversed().map(({ groupId, digest }) => ({ groupId, afterSeq: 3, digest })));
    expect(useAppStore.getState().groups).toBe(before.groups);
  });

  it("re-reads a ready group whose metadata a late bootstrap replaced", async () => {
    const [group] = BATCH.groups;
    await loadAllGroups();
    expect(useAppStore.getState().groups[group.groupId].unreadCount).toBe(3);

    useAppStore.getState().applyLedgerBootstrap({
      me,
      groups: [{ ...metadata(group.groupId), unreadCount: 2 }],
      serverTime: AT,
    });
    expect(useAppStore.getState().groups[group.groupId].unreadCount).toBe(2);
    rpcMock.mockResolvedValueOnce({ groups: [group] });

    await loadAllGroups();

    expectAsked([{ groupId: group.groupId, afterSeq: 0, digest: null }]);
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
          id: groupId(5),
          clientId: groupId(6),
          groupId: group.groupId,
          senderId: PEER,
          sender: null,
          createdAt: AT,
          erased: false,
          epoch: 1,
          senderGeneration: 1,
          ct: "\\x0102",
          commitment: "\\x" + "00".repeat(32),
          signature: "\\x" + "00".repeat(64),
        },
      },
    } satisfies NonNullable<AllGroupsEntry["change"]>;
    rpcMock.mockResolvedValueOnce({ groups: [{ ...group, change }, ...rest] });
    await loadAllGroups();
    expect(useAppStore.getState().groups[group.groupId].lastMessage).toMatchObject({ status: "locked" });
    expect(useAppStore.getState().ledgerRead[group.groupId]?.kind).toBe("ready");

    await loadAllGroups();

    expectAsked(expect.arrayContaining([{ groupId: group.groupId, afterSeq: 0, digest: null }]));
  });

  it("re-reads a ready group that was projected with a pending edit", async () => {
    const [id] = GROUPS;
    const edit = expenseVersion({ groupId: id, expenseId: EXPENSE, seq: 0, versionNo: 2, totalCents: 3000 });
    const unstage = stageLedgerFact(id, edit, content("Almoço e café"));
    try {
      await loadAllGroups();
      expect(useAppStore.getState().ledgerRead[id]).toMatchObject({ kind: "ready", pending: true });

      await loadAllGroups();

      expectAsked(expect.arrayContaining([{ groupId: id, afterSeq: 0, digest: null }]));
    } finally {
      unstage();
    }
  });

  it("keeps existing groups and read statuses when the batch fails", async () => {
    await loadAllGroups();
    const before = useAppStore.getState();
    rpcMock.mockRejectedValueOnce(new RequestError("network"));

    await expect(loadAllGroups()).rejects.toMatchObject({ code: "network" });

    const after = useAppStore.getState();
    expect(after.groups).toBe(before.groups);
    expect(after.ledgerRead).toBe(before.ledgerRead);
    expect(after.reads).toBe(before.reads);
  });

  it("does not publish a prefetched group over a per-group read started during the batch", async () => {
    const { batch, load: sync } = await heldLoad();
    await readGroup(GROUPS[1]);
    batch.resolve(BATCH);
    await sync;

    expect(vi.mocked(loadLedgerFrom).mock.calls.map(([id]) => id)).toEqual([GROUPS[2], GROUPS[0]]);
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
    const running = readGroup(id);
    await requested.promise;
    const batch = loadAllGroups();
    await vi.waitFor(() => expect(useAppStore.getState().ledgerRead[other]?.kind).toBe("ready"));

    const followUp = readGroup(id);
    metadataAnswer.resolve(sealedMetadata(id));
    await Promise.all([running, batch, followUp]);

    expect(vi.mocked(loadLedger).mock.calls.filter(([groupId]) => groupId === id)).toHaveLength(2);
    expect(vi.mocked(loadLedgerFrom).mock.calls.some(([groupId]) => groupId === id)).toBe(false);
  });

  it("confirms groups painted from cache while the batch is in flight", async () => {
    setBrowserSessionUser(me.id);
    useAppStore.setState({ lastBootstrappedAccountId: me.id });
    vi.mocked(readCachedLedger).mockImplementation(async (id) => ledgerOf(id));
    const { batch, load: sync } = await heldLoad();
    try {
      await showCachedGroups();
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
    const { batch, load: sync } = await heldLoad();
    useAppStore.getState().setGroupArchivedAt(id, AT);
    batch.resolve(BATCH);

    await sync;

    expect(useAppStore.getState().groups[id].archivedAt).toBe(AT);
    expect(vi.mocked(loadLedgerFrom).mock.calls.some(([groupId]) => groupId === id)).toBe(false);
  });

  it("does not undo an archive patch made while a prefetched group is opening", async () => {
    const [id] = GROUPS;
    const started = Promise.withResolvers<void>();
    const ledger = Promise.withResolvers<CachedGroupLedger>();
    vi.mocked(loadLedgerFrom).mockImplementation(async (groupId) => {
      if (groupId !== id) return ledgerOf(groupId);
      started.resolve();
      return ledger.promise;
    });
    const sync = loadAllGroups();
    await started.promise;
    useAppStore.getState().setGroupArchivedAt(id, AT);
    ledger.resolve(ledgerOf(id));

    await sync;

    expect(useAppStore.getState().groups[id].archivedAt).toBe(AT);
  });

  it("reads no group on its own when the load itself fails", async () => {
    rpcMock.mockImplementation(async () => {
      throw new Error("offline");
    });

    await expect(loadAllGroups()).rejects.toThrow("offline");

    expect(GROUPS.filter((id) => readInFlight(groupReadKey(id)))).toEqual([]);
    expect(rpcMock.mock.calls.map(([name]) => name)).toEqual([RPC]);
  });

  it("drops an answer that arrives after the account changes", async () => {
    const before = useAppStore.getState();
    const { batch, load: sync } = await heldLoad();
    startNewSession();
    batch.resolve(BATCH);
    await sync;

    expect(useAppStore.getState()).toBe(before);
    expect(loadLedgerFrom).not.toHaveBeenCalled();
  });

  it("waits for one keyring sync before opening changed groups with an unknown epoch", async () => {
    vi.mocked(knownCurrentEpoch).mockImplementation((id) => (id === GROUPS[1] ? undefined : 1));
    const started = Promise.withResolvers<void>();
    const keys = Promise.withResolvers<void>();
    vi.mocked(requestGroupKeys).mockImplementation(() => {
      started.resolve();
      return keys.promise;
    });

    const sync = loadAllGroups();
    await started.promise;
    expect(loadLedgerFrom).not.toHaveBeenCalled();
    keys.resolve();
    await sync;

    expect(requestGroupKeys).toHaveBeenCalledOnce();
    expect(useAppStore.getState().ledgerRead[GROUPS[1]]?.kind).toBe("ready");
  });

  it("confirms a missing group separately and removes it when membership ended", async () => {
    const departed = GROUPS[1];
    rpcMock.mockImplementation(async (name) => {
      if (name === RPC) return { groups: BATCH.groups.filter(({ groupId }) => groupId !== departed) };
      throw new RequestError("not_a_member");
    });

    await loadAllGroups();

    expect(rpcMock.mock.calls.map(([name]) => name)).toEqual([RPC, "get_group_ledger_metadata"]);
    expect(rpcMock).toHaveBeenLastCalledWith(
      "get_group_ledger_metadata",
      {
        p_group_id: departed,
        p_chat_version: 1,
      },
      expect.any(Function),
    );
    expect(useAppStore.getState().groups[departed]).toBeUndefined();
    expect(deleteCachedLedger).toHaveBeenCalledExactlyOnceWith(departed);
  });

  it("publishes valid groups and re-reads only the group with malformed metadata", async () => {
    const [valid, bad, other] = GROUPS;
    const groups = BATCH.groups.map(({ groupId, digest, currentEpoch, change }) => {
      if (change === null) throw new Error("expected changed fixture");
      const metadata =
        groupId === bad ? { ...change.metadata, group: { ...change.metadata.group, id: other } } : change.metadata;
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
      throw new RequestError("invalid_wire");
    });

    const report = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      await loadAllGroups();

      expect(report).toHaveBeenCalledExactlyOnceWith("[ledger-portfolio] ignored malformed group entries", {
        code: "invalid_wire",
        path: ["groups", 1, "metadata", "group", "id"],
      });
    } finally {
      report.mockRestore();
    }

    expect(rpcMock.mock.calls.map(([name]) => name)).toEqual([RPC, "get_group_ledger_metadata"]);
    expect(loadLedger).toHaveBeenCalledExactlyOnceWith(bad, expect.any(Function));
    const { ledgerRead } = useAppStore.getState();
    expect(ledgerRead[valid]?.kind).toBe("ready");
    expect(ledgerRead[other]?.kind).toBe("ready");
    expect(ledgerRead[bad]).toEqual({ kind: "error", code: "invalid_wire" });
  });

  it("coalesces overlapping syncs into one request and one follow-up", async () => {
    const batch = holdBatch();
    const syncs = [loadAllGroups(), loadAllGroups(), loadAllGroups()];
    await batch.started;
    expect(rpcMock).toHaveBeenCalledOnce();
    batch.resolve(BATCH);
    await Promise.all(syncs);

    expect(rpcMock.mock.calls.map(([name]) => name)).toEqual([RPC, RPC]);
  });
});

describe("a group its reads left behind", () => {
  const [id] = GROUPS;

  function detailsAt(ledgerVersion: number): SealedGroupLedgerMetadata {
    const sealed = sealedMetadata(id, { lastActivityAt: ACTIVITIES[0] });
    return { ...sealed, group: { ...sealed.group, ledgerVersion } };
  }

  function billsThrough(lastSeq: number): CachedGroupLedger {
    const later = [
      { seq: 5, expenseId: "30000000-0000-4000-8000-000000000005", totalCents: 200 },
      { seq: 6, expenseId: "30000000-0000-4000-8000-000000000006", totalCents: 400 },
      { seq: 7, expenseId: "30000000-0000-4000-8000-000000000007", totalCents: 600 },
    ];
    return ledgerOf(
      id,
      null,
      later.filter(({ seq }) => seq <= lastSeq).map((bill) => expenseVersion({ groupId: id, versionNo: 1, ...bill })),
    );
  }

  function batchAt(ledgerVersion: number): AllGroups {
    return {
      groups: BATCH.groups.map((entry) =>
        entry.groupId === id && entry.change !== null
          ? { ...entry, change: { ...entry.change, metadata: detailsAt(ledgerVersion) } }
          : entry,
      ),
    };
  }

  function answerOwnReadsAt7(): void {
    rpcMock.mockImplementation(async (name, args) =>
      name === "get_group_ledger_metadata" ? detailsAt(7) : ledgerRpc(name, args),
    );
    vi.mocked(loadLedger).mockImplementation(async (_groupId, onReached) => {
      onReached?.(7);
      return billsThrough(7);
    });
  }

  const ownReads = () => rpcMock.mock.calls.filter(([name]) => name === "get_group_ledger_metadata").length;
  const expectVersion7 = () =>
    vi.waitFor(() => expect(useAppStore.getState().ledgerRead[id]).toEqual({ kind: "ready", lastSeq: 7 }));

  it("is read again when its details are newer than the ledger its read got", async () => {
    const { batch, load } = await heldLoad();
    rpcMock.mockImplementation(async (name, args) =>
      name === "get_group_ledger_metadata" ? detailsAt(7) : ledgerRpc(name, args),
    );
    vi.mocked(loadLedger)
      .mockImplementationOnce(async (_groupId, onReached) => {
        onReached?.(5);
        return billsThrough(5);
      })
      .mockImplementation(async (_groupId, onReached) => {
        onReached?.(7);
        return billsThrough(7);
      });

    await readGroup(id);
    batch.resolve(BATCH);
    await load;

    await vi.waitFor(() => expect(useAppStore.getState().ledgerRead[id]).toEqual({ kind: "ready", lastSeq: 7 }));
    const shown = useAppStore.getState().groups[id];
    expect(shown.recentExpenses.map((bill) => bill.id)).toEqual(
      expect.arrayContaining(["30000000-0000-4000-8000-000000000006", "30000000-0000-4000-8000-000000000007"]),
    );
    expect(shown.balances).toEqual([
      { kind: "user", participantId: ME_ID, netCents: 1100 },
      { kind: "user", participantId: PEER, netCents: -1100 },
    ]);
  });

  it("is read again when its details change while the load that has its new bills is out", async () => {
    await loadAllGroups();
    const { batch, load } = await heldLoad();
    const held = useAppStore.getState().groups[id];
    useAppStore.setState(({ groups }) => ({ groups: { ...groups, [id]: { ...held, unreadCount: 1 } } }));
    answerOwnReadsAt7();

    batch.resolve(batchAt(7));
    await load;

    await expectVersion7();
    expect(useAppStore.getState().groups[id].balances).toEqual([
      { kind: "user", participantId: ME_ID, netCents: 1100 },
      { kind: "user", participantId: PEER, netCents: -1100 },
    ]);
  });

  it("keeps its balances, without an error, until it is read again after an account load fails", async () => {
    await loadAllGroups();
    const batch = holdBatch();
    const load = loadVisibleGroups(null);
    await batch.started;
    answerOwnReadsAt7();
    vi.mocked(loadLedger).mockImplementationOnce(async (_groupId, onReached) => {
      onReached?.(5);
      return billsThrough(5);
    });
    await readGroup(id);
    const shown: (string | undefined)[] = [];
    const stop = useAppStore.subscribe(({ ledgerRead }) => shown.push(ledgerRead[id]?.kind));

    batch.reject(new RequestError("network"));
    await load;

    await expectVersion7();
    stop();
    expect(shown).not.toContain("error");
  });

  it("is read again when the author lookup of a load that has its new bills fails", async () => {
    await loadAllGroups();
    const { batch, load } = await heldLoad();
    answerOwnReadsAt7();
    vi.mocked(resolveAuthorKeys).mockRejectedValueOnce(new RequestError("network"));

    batch.resolve(batchAt(7));
    await expect(load).rejects.toMatchObject({ code: "network" });

    await expectVersion7();
    expect(ownReads()).toBe(1);
  });

  it("is read again when its own read fails while the load that has its new bills is out", async () => {
    await loadAllGroups();
    const { batch, load } = await heldLoad();
    rpcMock.mockRejectedValueOnce(new RequestError("network"));
    await expect(readGroup(id)).rejects.toMatchObject({ code: "network" });
    answerOwnReadsAt7();

    batch.resolve(batchAt(7));
    await load;

    await expectVersion7();
  });

  it("is read again when it shows an error and its details change while the load is out", async () => {
    await loadAllGroups();
    rpcMock.mockRejectedValueOnce(new RequestError("network"));
    await expect(readGroup(id)).rejects.toMatchObject({ code: "network" });
    const { batch, load } = await heldLoad();
    const held = useAppStore.getState().groups[id];
    useAppStore.setState(({ groups }) => ({ groups: { ...groups, [id]: { ...held, unreadCount: 1 } } }));
    answerOwnReadsAt7();

    batch.resolve(batchAt(7));
    await load;

    await expectVersion7();
  });

  it("is read again when an early answer with its new bills is dropped and the next load fails", async () => {
    await loadAllGroups();
    answerOwnReadsAt7();
    rpcMock.mockResolvedValueOnce(batchAt(7)).mockRejectedValueOnce(new RequestError("network"));
    const early = startEarlyReads();
    const sealed = BATCH.groups.flatMap(({ change }) => (change === null ? [] : [change.metadata]));

    await loadVisibleGroups(null, { ...early, sealed, shown: useAppStore.getState().groups });

    await expectVersion7();
  });

  it("is read again for each newer version its reads leave behind", async () => {
    await loadAllGroups();
    const versions = [7, 7, 9, 9];
    const reaches = [5, 7, 7, 9];
    rpcMock.mockImplementation(async (name, args) =>
      name === "get_group_ledger_metadata" ? detailsAt(versions.shift() ?? 0) : ledgerRpc(name, args),
    );
    vi.mocked(loadLedger).mockImplementation(async (_groupId, onReached) => {
      onReached?.(reaches.shift() ?? 0);
      return billsThrough(5);
    });

    await readGroup(id);
    await vi.waitFor(() => expect(ownReads()).toBe(2));
    await vi.waitFor(() => expect(readInFlight(groupReadKey(id))).toBe(false));
    await readGroup(id);

    await vi.waitFor(() => expect(ownReads()).toBe(4));
  });

  it("is read again when it fails while a load that answers no change is out", async () => {
    await loadAllGroups();
    vi.mocked(readCachedLedger).mockImplementation(async (groupId) => ledgerOf(groupId));
    const { batch, load } = await heldLoad();
    rpcMock.mockRejectedValueOnce(new RequestError("network"));
    await expect(readGroup(id)).rejects.toMatchObject({ code: "network" });
    expect(moneyReads()).toEqual(["error", "ready", "ready"]);

    batch.resolve({ groups: BATCH.groups.map((group) => ({ ...group, change: null })) });
    await load;

    expect(moneyReads()).toEqual(["ready", "ready", "ready"]);
  });

  it("is read again when its own read answers an older version than a load brought meanwhile", async () => {
    const older = Promise.withResolvers<SealedGroupLedgerMetadata>();
    rpcMock.mockImplementationOnce(async () => older.promise);
    const own = readGroup(id);
    vi.mocked(loadLedger).mockImplementation(async (groupId, onReached) => {
      onReached?.(6);
      return ledgerOf(groupId);
    });
    rpcMock.mockImplementation(async (name, args) => {
      if (name === "get_group_ledger_metadata") return detailsAt(6);
      if (name !== RPC) return ledgerRpc(name, args);
      return {
        groups: BATCH.groups.map((entry) =>
          entry.groupId === id && entry.change !== null
            ? { ...entry, change: { ...entry.change, metadata: detailsAt(6) } }
            : entry,
        ),
      };
    });
    useAppStore
      .getState()
      .applyLedgerMetadata([
        { ...metadata(id), group: { ...metadata(id).group, ledgerVersion: 6 }, lastActivityAt: ACTIVITIES[0] },
      ]);
    await loadAllGroups();
    expect(selectMoneyRead(useAppStore.getState(), id)).toBe("loading");

    older.resolve(detailsAt(5));
    await own;

    await vi.waitFor(() => expect(selectMoneyRead(useAppStore.getState(), id)).toBe("ready"));
    expect(rpcMock.mock.calls.filter(([name]) => name === "get_group_ledger_metadata")).toHaveLength(2);
    expect(useAppStore.getState().groups[id].balances).toEqual([
      { kind: "user", participantId: ME_ID, netCents: 500 },
      { kind: "user", participantId: PEER, netCents: -500 },
    ]);
  });
});

describe("catchUpGroup", () => {
  it("stops showing the balance of the group that came back as confirmed when the read fails", async () => {
    await loadAllGroups();
    expect(moneyReads()).toEqual(["ready", "ready", "ready"]);
    rpcMock.mockRejectedValueOnce(new RequestError("network"));

    await catchUpGroup(GROUPS[0]);

    expect(moneyReads()).toEqual(["error", "ready", "ready"]);
  });

  it("shows the failure of a group that came back during another group's read", async () => {
    await loadAllGroups();
    const first = holdBatch();
    const second = holdBatch();
    const firstBack = catchUpGroup(GROUPS[0]);
    await first.started;
    const secondBack = catchUpGroup(GROUPS[1]);
    first.resolve(BATCH);
    await second.started;
    second.reject(new RequestError("network"));
    await Promise.all([firstBack, secondBack]);

    expect(moneyReads()).toEqual(["ready", "error", "ready"]);
  });

  it("keeps a group ready when its own read, already running, is repeated and answers", async () => {
    await loadAllGroups();
    rpcMock.mockImplementation(async (name, args) => {
      if (name === RPC) throw new RequestError("network");
      return ledgerRpc(name, args);
    });
    const ownRead = readGroup(GROUPS[1]);
    await Promise.all([ownRead, catchUpGroup(GROUPS[1])]);

    expect(rpcMock.mock.calls.filter(([name]) => name === "get_group_ledger_metadata")).toHaveLength(2);
    expect(moneyReads()).toEqual(["ready", "ready", "ready"]);
  });

  it("changes nothing for the next account when the old one's catch-up fails", async () => {
    await loadAllGroups();
    const batch = holdBatch();
    const catchUp = catchUpGroup(GROUPS[0]);
    await batch.started;
    startNewSession();
    batch.reject(new RequestError("network"));
    await catchUp;

    expect(moneyReads()).toEqual(["ready", "ready", "ready"]);
  });
});

it("waits for keyring sync before bootstrap reads the portfolio", async () => {
  const keys = Promise.withResolvers<void>();
  vi.mocked(requestGroupKeys).mockReturnValue(keys.promise);

  const sync = loadVisibleGroups(null);
  expect(rpcMock).not.toHaveBeenCalled();
  keys.resolve();
  await sync;

  expect(rpcMock.mock.calls.map(([name]) => name)).toEqual([RPC]);
});

describe("loadVisibleGroups when the read of every group fails", () => {
  const loseTheRead = () =>
    rpcMock.mockImplementation(async (name, args) => {
      if (name === RPC) throw new RequestError("network");
      return ledgerRpc(name, args);
    });

  it("shows the failure of groups no read has reached yet instead of loading forever", async () => {
    loseTheRead();

    await loadVisibleGroups(null);

    expect(moneyReads()).toEqual(["error", "error", "error"]);
    expect(useAppStore.getState().ledgerRead[INVITED]).toBeUndefined();
  });

  it("shows the failure only of the group the bootstrap moved ahead", async () => {
    await loadAllGroups();
    const news = metadata(GROUPS[1], { lastActivityAt: ACTIVITIES[1] });
    useAppStore.getState().applyLedgerMetadata([{ ...news, group: { ...news.group, ledgerVersion: 6 } }]);
    loseTheRead();

    await loadVisibleGroups(null);

    expect(moneyReads()).toEqual(["ready", "error", "ready"]);
  });

  it("keeps the money of a group whose ledger was already read past the news", async () => {
    const [id] = GROUPS;
    const newBill = expenseVersion({ groupId: id, expenseId: EXPENSE, seq: 6, versionNo: 2, totalCents: 18_084 });
    vi.mocked(loadLedgerFrom).mockImplementation(async (read) => ledgerOf(read, null, read === id ? [newBill] : []));
    await loadAllGroups();
    const news = metadata(id, { lastActivityAt: ACTIVITIES[0] });
    useAppStore.getState().applyLedgerMetadata([{ ...news, group: { ...news.group, ledgerVersion: 6 } }]);
    loseTheRead();

    await loadVisibleGroups(null);

    expect(moneyReads()).toEqual(["ready", "ready", "ready"]);
  });

  it("keeps saying that a group is locked", async () => {
    await loadAllGroups();
    const snapshot = useAppStore.getState().groups[GROUPS[2]];
    useAppStore.getState().applyLedgerProjection({ snapshot, status: { kind: "locked", blockedAtSeq: 3 }, health: {} });
    loseTheRead();

    await loadVisibleGroups(null);

    expect(moneyReads()).toEqual(["ready", "ready", "locked"]);
  });

  it("lets a group's own read, already running, be repeated and answer", async () => {
    loseTheRead();
    const ledger = Promise.withResolvers<CachedGroupLedger>();
    vi.mocked(loadLedger).mockReturnValueOnce(ledger.promise);
    const ownRead = readGroup(GROUPS[2]);

    await loadVisibleGroups(null);
    expect(moneyReads()).toEqual(["error", "error", "loading"]);
    ledger.resolve(ledgerOf(GROUPS[2]));
    await ownRead;

    await vi.waitFor(() => {
      expect(rpcMock.mock.calls.filter(([name]) => name === "get_group_ledger_metadata")).toHaveLength(2);
    });
    expect(moneyReads()).toEqual(["error", "error", "ready"]);
  });

  it("changes nothing for the next account", async () => {
    const batch = holdBatch();
    const visible = loadVisibleGroups(null);
    await batch.started;
    startNewSession();
    batch.reject(new RequestError("network"));
    await visible;

    expect(moneyReads()).toEqual(["loading", "loading", "loading"]);
  });
});

describe("loadVisibleGroups after a bootstrap that changed no metadata", () => {
  it("waits for the read sent after the bootstrap request instead of sending another", async () => {
    const mark = allGroupsRequestMark();
    const { batch, load: focus } = await heldLoad();
    let settled = false;
    const visible = loadVisibleGroups(mark).then(() => {
      settled = true;
    });
    await vi.waitFor(() => expect(requestGroupKeys).toHaveBeenCalledOnce());
    await Promise.resolve();
    expect(settled).toBe(false);

    batch.resolve(BATCH);
    await Promise.all([focus, visible]);

    expect(portfolioReads()).toBe(1);
    for (const id of GROUPS) expect(useAppStore.getState().ledgerRead[id]?.kind).toBe("ready");
  });

  it("reuses a read that already answered after the bootstrap request", async () => {
    const mark = allGroupsRequestMark();
    await loadAllGroups();

    await loadVisibleGroups(mark);

    expect(portfolioReads()).toBe(1);
  });

  it("reads again after an in-flight read whose request left before the bootstrap request", async () => {
    const { batch, load: focus } = await heldLoad();
    const mark = allGroupsRequestMark();
    const visible = loadVisibleGroups(mark);
    await vi.waitFor(() => expect(requestGroupKeys).toHaveBeenCalledOnce());
    expect(portfolioReads()).toBe(1);

    batch.resolve(BATCH);
    await Promise.all([focus, visible]);

    expect(portfolioReads()).toBe(2);
  });

  it("reads again when the bootstrap changed metadata", async () => {
    await loadAllGroups();

    await loadVisibleGroups(null);

    expect(portfolioReads()).toBe(2);
  });

  it("reads again when a group is still pending after the reused read", async () => {
    const [id] = GROUPS;
    const edit = expenseVersion({ groupId: id, expenseId: EXPENSE, seq: 0, versionNo: 2, totalCents: 3000 });
    const unstage = stageLedgerFact(id, edit, content("Almoço e café"));
    try {
      const mark = allGroupsRequestMark();
      await loadAllGroups();
      expect(useAppStore.getState().ledgerRead[id]).toMatchObject({ kind: "ready", pending: true });

      await loadVisibleGroups(mark);

      expect(portfolioReads()).toBe(2);
    } finally {
      unstage();
    }
  });

  it("does not reuse a read answered for another account", async () => {
    const mark = allGroupsRequestMark();
    await loadAllGroups();
    startNewSession();

    await loadVisibleGroups(mark);

    expect(portfolioReads()).toBe(2);
  });

  it("sends its own read when the reused read fails", async () => {
    const mark = allGroupsRequestMark();
    const batch = holdBatch();
    const focus = loadAllGroups();
    await batch.started;
    const visible = loadVisibleGroups(mark);
    await vi.waitFor(() => expect(requestGroupKeys).toHaveBeenCalledOnce());

    batch.reject(new RequestError("network"));

    await expect(focus).rejects.toMatchObject({ code: "network" });
    await expect(visible).resolves.toBeUndefined();
    expect(portfolioReads()).toBe(2);
    for (const id of GROUPS) expect(useAppStore.getState().ledgerRead[id]?.kind).toBe("ready");
  });

  it("re-reads a group in error after the reused read fails", async () => {
    const [id] = GROUPS;
    await loadAllGroups();
    const snapshot = useAppStore.getState().groups[id];
    useAppStore.getState().applyLedgerProjection({ snapshot, status: { kind: "error", code: "network" }, health: {} });
    vi.mocked(loadLedgerFrom).mockClear();
    const mark = allGroupsRequestMark();
    const { batch, load: focus } = await heldLoad();
    const visible = loadVisibleGroups(mark);
    await vi.waitFor(() => expect(requestGroupKeys).toHaveBeenCalledOnce());

    batch.reject(new RequestError("network"));
    await expect(focus).rejects.toMatchObject({ code: "network" });
    await visible;

    expect(portfolioReads()).toBe(3);
    const fallbackRead = rpcMock.mock.invocationCallOrder.filter((_, index) => rpcMock.mock.calls[index][0] === RPC)[2];
    const groupReads = vi
      .mocked(loadLedgerFrom)
      .mock.calls.flatMap(([groupId], index) =>
        groupId === id ? [vi.mocked(loadLedgerFrom).mock.invocationCallOrder[index]] : [],
      );
    expect(groupReads).toHaveLength(1);
    expect(groupReads[0]).toBeGreaterThan(fallbackRead);
    expect(useAppStore.getState().ledgerRead[id]?.kind).toBe("ready");
  });
});

describe("loadVisibleGroups with an answer that left with the bootstrap", () => {
  const answered = BATCH.groups.flatMap(({ change }) => (change === null ? [] : [change.metadata]));

  function bootstrapAnswers(early: EarlyReads, sealed: readonly SealedGroupLedgerMetadata[] = answered): Promise<void> {
    return loadVisibleGroups(null, { ...early, sealed, shown: useAppStore.getState().groups });
  }

  it("opens every group from it once the keys that left with it are in, without another request", async () => {
    const keys = Promise.withResolvers<void>();
    vi.mocked(requestGroupKeys).mockReturnValue(keys.promise);
    const visible = bootstrapAnswers(startEarlyReads());
    await vi.waitFor(() => expect(portfolioReads()).toBe(1));
    expect(loadLedgerFrom).not.toHaveBeenCalled();

    keys.resolve();
    await visible;

    expect(portfolioReads()).toBe(1);
    expect(requestGroupKeys).toHaveBeenCalledOnce();
    expect(moneyReads()).toEqual(["ready", "ready", "ready"]);
  });

  it.each<[string, { lost?: boolean; sealed?: SealedGroupLedgerMetadata[]; before?: () => void; after?: () => void }]>([
    ["the answer was lost", { lost: true }],
    ["the bootstrap shows something it does not", { sealed: answered.map((group) => ({ ...group, unreadCount: 4 })) }],
    [
      "a group came in after the request left",
      {
        before: () => useAppStore.getState().applyLedgerMetadata([metadata(INVITED)]),
      },
    ],
    [
      "the screen moved on after the bootstrap",
      {
        after: () => useAppStore.getState().setGroupArchivedAt(GROUPS[0], AT),
      },
    ],
  ])("asks again when %s", async (_why, { lost, sealed, before, after }) => {
    if (lost) rpcMock.mockRejectedValueOnce(new RequestError("network"));
    const early = startEarlyReads();
    await early.ask;
    before?.();
    const visible = bootstrapAnswers(early, sealed);
    after?.();
    await visible;

    expect(portfolioReads()).toBe(2);
    expect(moneyReads()).toEqual(["ready", "ready", "ready"]);
  });

  it("keeps groups the server calls unchanged, unless the bootstrap changed them since", async () => {
    await loadAllGroups();
    const unchanged = { groups: BATCH.groups.map((group) => ({ ...group, change: null })) };
    rpcMock.mockResolvedValueOnce(unchanged);
    await bootstrapAnswers(startEarlyReads());
    expect(portfolioReads()).toBe(2);

    rpcMock.mockResolvedValueOnce(unchanged);
    const early = startEarlyReads();
    await early.ask;
    useAppStore.getState().applyLedgerMetadata([{ ...metadata(GROUPS[0]), unreadCount: 4 }]);
    await bootstrapAnswers(early);

    expect(portfolioReads()).toBe(4);
  });

  it("sends nothing else once a normal opening has shown every group", async () => {
    await bootstrapAnswers(startEarlyReads());

    expect(moneyReads()).toEqual(["ready", "ready", "ready"]);
    expect(GROUPS.filter((id) => readInFlight(groupReadKey(id)))).toEqual([]);
    expect(rpcMock.mock.calls.map(([name]) => name)).toEqual([RPC]);
  });

  describe("when the group moves on while the first answer is opening", () => {
    const [id] = GROUPS;
    const [group] = BATCH.groups;
    const bootstrap = (name: string, unreadCount = 3) => {
      const shown = metadata(id, { lastActivityAt: ACTIVITIES[0] });
      useAppStore.getState().applyLedgerBootstrap({
        me,
        groups: [{ ...shown, unreadCount, group: { ...shown.group, name } }],
        serverTime: AT,
      });
    };

    async function openFirst() {
      bootstrap(UNOPENED_GROUP_NAME);
      rpcMock.mockImplementation(async (name, args) => (name === RPC ? { groups: [group] } : ledgerRpc(name, args)));
      const opening = Promise.withResolvers<void>();
      const ledger = Promise.withResolvers<CachedGroupLedger>();
      vi.mocked(loadLedgerFrom).mockImplementationOnce(async () => {
        opening.resolve();
        return ledger.promise;
      });
      const load = bootstrapAnswers(startEarlyReads());
      await opening.promise;
      return { load, finish: () => ledger.resolve(ledgerOf(id)) };
    }

    async function expectOneMoreRead(portfolios: number): Promise<void> {
      await vi.waitFor(() => expect(selectMoneyRead(useAppStore.getState(), id)).toBe("ready"));
      expect(rpcMock.mock.calls.map(([name]) => name)).toEqual([
        ...Array.from({ length: portfolios }, () => RPC),
        "get_group_ledger_metadata",
      ]);
    }

    it("reads it once more after a second load skipped it", async () => {
      const first = await openFirst();
      bootstrap("Viagem");
      await loadVisibleGroups(null);
      first.finish();
      await first.load;

      await expectOneMoreRead(2);
      expect(useAppStore.getState().groups[id].group.name).toBe("Viagem");
    });

    it("reads it once more after a second and a third load skipped it", async () => {
      const first = await openFirst();
      bootstrap("Viagem");
      await loadVisibleGroups(null);
      bootstrap("Viagem", 4);
      await loadVisibleGroups(null);
      first.finish();
      await first.load;

      await expectOneMoreRead(3);
    });

    it("leaves it to a load still under way", async () => {
      const first = await openFirst();
      const batch = holdBatch();
      bootstrap("Viagem");
      const second = loadVisibleGroups(null);
      await batch.started;
      first.finish();
      await first.load;
      expect(readInFlight(groupReadKey(id))).toBe(false);

      batch.resolve({ groups: [group] });
      await second;

      expect(selectMoneyRead(useAppStore.getState(), id)).toBe("ready");
      expect(rpcMock.mock.calls.map(([name]) => name)).toEqual([RPC, RPC]);
    });

    it("reads it once more when the load still under way fails", async () => {
      const first = await openFirst();
      bootstrap("Viagem");
      const { batch, load: list } = await heldLoad();
      first.finish();
      await first.load;
      batch.reject(new Error("offline"));
      await expect(list).rejects.toThrow("offline");

      await expectOneMoreRead(2);
    });

    it("reads it once more after a message arrived", async () => {
      const first = await openFirst();
      useAppStore.getState().patch((state) =>
        mergeChatBroadcast(state, id, {
          id: groupId(5),
          clientId: groupId(6),
          groupId: id,
          senderId: PEER,
          sender: null,
          createdAt: AT,
          erased: false,
          content: "Cheguei",
        }),
      );
      first.finish();
      await first.load;

      await expectOneMoreRead(1);
    });
  });

  it("sends no second request beside a read already under way", async () => {
    const batch = holdBatch();
    const mark = allGroupsRequestMark();
    const focus = loadAllGroups();

    const early = startEarlyReads();
    await expect(early.ask).resolves.toBeNull();
    const visible = loadVisibleGroups(mark, { ...early, sealed: answered, shown: useAppStore.getState().groups });
    await batch.started;
    batch.resolve(BATCH);
    await Promise.all([focus, visible]);

    expect(portfolioReads()).toBe(1);
  });
});
