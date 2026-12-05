import {
AT, content, EXPENSE, expenseVersion, GROUP, groupId, ledgerOf, me, ME_ID, metadata, PEER, sealedMetadata,
resetLedgerRefreshTest,
} from "./encrypted-ledger-refresh-test-support";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SealedGroupLedgerMetadata } from "@/lib/ledger/decode-group-overview";
import type { ContentV1 } from "@/lib/ledger/facts/types";
import { selectMoneyPending } from "@/stores/app-selectors";
import {
conversationReadKey, expensePageReadKey, groupReadKey, openAssignmentRoomsReadKey, useAppStore,
} from "@/stores/app-store";
import { conversationState } from "@/stores/app-store-merge";
import { reconcileChat } from "./chat-reconcile";
import { getAuthGeneration, rpc } from "./client";
import {
fenceDroppedGroupReads, publishLedgerOverlay, refreshLedgerProjection,
refreshLockedLedgers, syncVisibleLedgers,
} from "./encrypted-ledger-refresh";
import { LedgerError } from "./errors";
import { currentEpochKey, requestKeyringSync } from "./keyring";
import { sessionUserId } from "./keys";
import { deleteGroupLedger, loadContents, loadGroupLedger, type CachedGroupLedger } from "./ledger-cache";
import { stageLedgerFact } from "./ledger-optimistic";
import { loadContentVersions, syncGroupLedger } from "./ledger-read";
import { requireReadyLedger } from "./ledger-read-context";
import { refreshGroup } from "./refresh";
import { openGroupProfileWire } from "./sealed-group-profile";

beforeEach(resetLedgerRefreshTest);

describe("refreshLedgerProjection", () => {
  it("reads metadata beside an accepted ledger and publishes the projection with the page's content", async () => {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP)]);
    const meta = Promise.withResolvers<SealedGroupLedgerMetadata>();
    vi.mocked(rpc).mockImplementation(async () => meta.promise);

    const refresh = refreshLedgerProjection(GROUP);
    await vi.waitFor(() => expect(syncGroupLedger).toHaveBeenCalledWith(GROUP));
    meta.resolve(sealedMetadata(GROUP));
    await refresh;

    expect(loadContentVersions).toHaveBeenCalledWith(GROUP, [{ expenseId: EXPENSE, versionNo: 1 }]);
    expect(rpc).toHaveBeenCalledWith(
      "get_group_ledger_metadata",
      { p_group_id: GROUP, p_chat_version: 1 },
      expect.any(Function),
    );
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
    vi.mocked(rpc).mockImplementation(async () => sealedMetadata(GROUP, { status: "invited" }));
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

  it("shows the name and avatar from the opened profile", async () => {
    vi.mocked(openGroupProfileWire).mockResolvedValueOnce({ v: 1, name: "Férias", avatar: { kind: "emoji", emoji: "🍻" } });

    await refreshLedgerProjection(GROUP);

    expect(openGroupProfileWire).toHaveBeenCalledWith(GROUP, { epoch: 1, revision: 1, ct: "\\x0102" });
    expect(useAppStore.getState().groups[GROUP]).toMatchObject({
      group: { name: "Férias" },
      overview: { avatar: { kind: "emoji", emoji: "🍻" } },
    });
  });

  it.each(["group_locked", "invalid_payload"] as const)(
    "locks a group whose profile does not open (%s) under the fallback name",
    async (code) => {
      vi.mocked(openGroupProfileWire).mockRejectedValueOnce(new LedgerError(code));

      await refreshLedgerProjection(GROUP);

      expect(useAppStore.getState().ledgerRead[GROUP]).toEqual({ kind: "locked", blockedAtSeq: null });
      expect(useAppStore.getState().groups[GROUP]).toMatchObject({
        group: { name: "Grupo" },
        overview: { avatar: { kind: "initials" } },
      });
    },
  );

  it("records a failure to open the profile as the group's status", async () => {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP)]);
    vi.mocked(openGroupProfileWire).mockRejectedValueOnce(new LedgerError("network"));

    await expect(refreshLedgerProjection(GROUP)).rejects.toMatchObject({ code: "network" });
    expect(useAppStore.getState().ledgerRead[GROUP]).toEqual({ kind: "error", code: "network" });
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
    expect(useAppStore.getState().ledgerRead[GROUP]).toEqual({ kind: "ready", lastSeq: 3, pending: true });
    expect(selectMoneyPending(useAppStore.getState(), GROUP)).toBe(true);
    expect(useAppStore.getState().groups[GROUP]?.recentExpenses).toMatchObject([
      { id: EXPENSE, title: "Almoço e café", totalCents: 3000, versionNo: 2 },
    ]);
  });

  it("clears the pending mark once the pending edit is withdrawn", async () => {
    await refreshLedgerProjection(GROUP);
    vi.mocked(loadGroupLedger).mockResolvedValue(ledgerOf(GROUP));
    const edit = expenseVersion({ groupId: GROUP, expenseId: EXPENSE, seq: 0, versionNo: 2, totalCents: 3000 });
    const unstage = stageLedgerFact(GROUP, edit, content("Almoço e café"));
    staged.push(unstage);
    await publishLedgerOverlay(GROUP, 1);
    expect(selectMoneyPending(useAppStore.getState(), GROUP)).toBe(true);

    unstage();
    await publishLedgerOverlay(GROUP, 1);
    expect(useAppStore.getState().ledgerRead[GROUP]).toEqual({ kind: "ready", lastSeq: 3 });
  });

  it("keeps a withdrawn edit's version out of the recorded versions", async () => {
    const edit = expenseVersion({ groupId: GROUP, expenseId: EXPENSE, seq: 0, versionNo: 2, totalCents: 3000 });
    const unstage = stageLedgerFact(GROUP, edit, content("Almoço e café"));
    staged.push(unstage);
    await refreshLedgerProjection(GROUP);
    expect(useAppStore.getState().expenseHealth[EXPENSE]?.lastRecordedVersionNo).toBe(1);

    unstage();
    await refreshLedgerProjection(GROUP);
    expect(useAppStore.getState().expenseHealth[EXPENSE]?.lastRecordedVersionNo).toBe(1);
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
    expect(useAppStore.getState().ledgerRead[GROUP]).toEqual({ kind: "ready", lastSeq: 3, pending: true });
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
    const meta = Promise.withResolvers<SealedGroupLedgerMetadata>();
    vi.mocked(rpc).mockImplementation(async () => meta.promise);

    const refresh = refreshLedgerProjection(GROUP);
    await vi.waitFor(() => expect(syncGroupLedger).toHaveBeenCalledWith(GROUP));
    useAppStore.getState().setResourceRead(conversationReadKey(GROUP), { status: "ready" });
    useAppStore.getState().setResourceRead(expensePageReadKey(GROUP), { status: "ready" });
    const previous = useAppStore.getState();
    expect(previous.reads[groupReadKey(GROUP)]).toEqual({ status: "loading" });
    useAppStore.getState().applyLedgerBootstrap({ me, groups: [], serverTime: AT }, [GROUP]);
    fenceDroppedGroupReads([GROUP], previous);
    meta.resolve(sealedMetadata(GROUP));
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

  it("reconciles a locked conversation while its ledger is ready", async () => {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP)]);
    useAppStore.setState({
      ledgerRead: { [GROUP]: { kind: "ready", lastSeq: 3 } },
      conversations: {
        [GROUP]: conversationState({
          messages: [{
            id: "m1", clientId: "m1", groupId: GROUP, senderId: PEER, createdAt: AT, sender: null,
            erased: false, content: null, status: "locked",
          }],
        }),
      },
    });

    await refreshLockedLedgers();

    expect(reconcileChat).toHaveBeenCalledWith(GROUP);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("leaves a ready ledger with an open conversation alone", async () => {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP)]);
    useAppStore.setState({
      ledgerRead: { [GROUP]: { kind: "ready", lastSeq: 3 } },
      conversations: { [GROUP]: conversationState({ messages: [] }) },
    });

    await refreshLockedLedgers();

    expect(reconcileChat).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refreshes a pending overlay too, since only the server's fold confirms it", async () => {
    const [pending, confirmed] = [7, 8].map(groupId);
    useAppStore.getState().applyLedgerMetadata([metadata(pending), metadata(confirmed)]);
    useAppStore.setState({
      ledgerRead: {
        [pending]: { kind: "ready", lastSeq: 3, pending: true },
        [confirmed]: { kind: "ready", lastSeq: 3 },
      },
    });

    await refreshLockedLedgers();

    expect(vi.mocked(syncGroupLedger).mock.calls.map(([id]) => id)).toEqual([pending]);
  });
});
