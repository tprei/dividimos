import {
  content, EXPENSE, groupId, ledgerOf, ledgerRpc, metadata, resetLedgerRefreshTest, sealedMetadata,
} from "./encrypted-ledger-refresh-test-support";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "@/stores/app-store";
import { getAuthGeneration, rpc } from "./client";
import { refreshLedgerProjection } from "./encrypted-ledger-refresh";
import { LedgerError } from "./errors";
import { knownCurrentEpoch, requestKeyringSync } from "./keyring";
import { deleteGroupLedger, loadContents, loadGroupLedger } from "./ledger-cache";
import { syncLedgerPortfolio, syncVisibleLedgers } from "./ledger-portfolio-sync";
import type { LedgerPortfolio, PortfolioGroup } from "./ledger-portfolio-wire";
import { loadContentVersions, syncGroupLedger, syncGroupLedgerFrom } from "./ledger-read";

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
      metadata: sealedMetadata(id, { lastActivityAt: ACTIVITIES[index] }),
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
  return { started: started.promise, resolve: answer.resolve };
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

  const sync = syncVisibleLedgers();
  expect(rpcMock).not.toHaveBeenCalled();
  keys.resolve();
  await sync;

  expect(rpcMock.mock.calls.map(([name]) => name)).toEqual([RPC]);
});
