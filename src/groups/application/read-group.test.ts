import {
  AT,
  content,
  EXPENSE,
  expenseVersion,
  GROUP,
  groupId,
  ledgerOf,
  me,
  ME_ID,
  metadata,
  PEER,
  sealedMetadata,
  resetLedgerRefreshTest,
} from "@/test/encrypted-ledger-refresh-test-support";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SealedGroupLedgerMetadata } from "@/groups/infrastructure/group-metadata-wire";
import type { ContentV1 } from "@/ledger/domain/facts";
import { selectInvitations } from "@/groups/application/group-lists";
import { selectMoneyPending } from "@/groups/application/money-read";
import { useAppStore } from "@/store/app-store";
import { conversationReadKey, expensePageReadKey, groupReadKey, openRoomsReadKey } from "@/store/read-keys";
import { conversationState } from "@/conversations/domain/conversation-state";
import { attemptIdFor, attemptScope, beginAttempt, clearAttemptIds } from "@/ledger/infrastructure/attempt-storage";
import { catchUpChat } from "@/conversations/application/catch-up-chat";
import { rpc } from "@/shared/backend/rpc";
import { fenceDroppedGroupReads, showPendingFacts, readGroup } from "./read-group";
import { loadLockedGroups } from "@/conversations/application/load-locked-groups";
import { RequestError } from "@/shared/kernel/request-error";
import { currentEpochKey, requestGroupKeys } from "@/keys/application/load-group-keys";
import { sessionUserId } from "@/keys/application/unlock-account";
import { deleteCachedLedger, readCachedContents, readCachedLedger } from "@/ledger/infrastructure/ledger-cache";
import { type CachedGroupLedger } from "@/ledger/domain/fold";
import { stageLedgerFact } from "@/ledger/application/pending-facts";
import { loadContentVersions, loadLedger } from "@/ledger/application/load-ledger";
import { requireReadyLedger } from "@/ledger/application/ready-ledger";
import { loadGroup } from "@/groups/application/load-group";
import { openGroupProfileWire } from "./group-profile";
import { currentSession, startNewSession } from "@/shared/backend/session";
import { personIn } from "@/groups/domain/event-names";

beforeEach(resetLedgerRefreshTest);

describe("readGroup", () => {
  it("reads metadata beside an accepted ledger and publishes the projection with the page's content", async () => {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP)]);
    const meta = Promise.withResolvers<SealedGroupLedgerMetadata>();
    vi.mocked(rpc).mockImplementation(async () => meta.promise);

    const refresh = readGroup(GROUP);
    await vi.waitFor(() => expect(loadLedger).toHaveBeenCalledWith(GROUP, expect.any(Function)));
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
      balances: [
        { kind: "user", participantId: ME_ID, netCents: 500 },
        { kind: "user", participantId: PEER, netCents: -500 },
      ],
      recentExpenses: [{ id: EXPENSE, title: "Almoço", myShareCents: 500, myPaidCents: 1000 }],
    });
    expect(state.expenseHealth[EXPENSE]).toMatchObject({ contentInconsistent: false, lastRecordedVersionNo: 1 });
  });

  it("reads a group as the session's account when the store has no viewer yet", async () => {
    useAppStore.setState({ me: null });
    vi.mocked(sessionUserId).mockResolvedValue(ME_ID);

    await readGroup(GROUP);

    expect(useAppStore.getState().ledgerRead[GROUP]).toEqual({ kind: "ready", lastSeq: 3 });
    expect(useAppStore.getState().reads[groupReadKey(GROUP)]).toEqual({ status: "ready" });
  });

  it("forgets a write id the verified ledger holds for the viewer", async () => {
    const scope = attemptScope(ME_ID, GROUP);
    const randomUUID = vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(EXPENSE);
    try {
      expect(attemptIdFor("dm-charge", scope, "charge")).toBe(EXPENSE);

      await readGroup(GROUP);

      beginAttempt("dm-charge", scope);
      expect(attemptIdFor("dm-charge", scope, "charge")).not.toBe(EXPENSE);
    } finally {
      clearAttemptIds();
      randomUUID.mockRestore();
    }
  });

  it("reads a server that keeps answering an older version only once more, without waiting for it", async () => {
    const shown = metadata(GROUP);
    useAppStore.getState().applyLedgerMetadata([{ ...shown, group: { ...shown.group, ledgerVersion: 9 } }]);
    const followUp = Promise.withResolvers<SealedGroupLedgerMetadata>();
    vi.mocked(rpc)
      .mockImplementationOnce(async () => sealedMetadata(GROUP))
      .mockImplementationOnce(async () => followUp.promise);

    await readGroup(GROUP);
    await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));

    followUp.resolve(sealedMetadata(GROUP));
    await vi.waitFor(() => expect(useAppStore.getState().reads[groupReadKey(GROUP)]).toEqual({ status: "ready" }));
    await readGroup(GROUP);

    expect(rpc).toHaveBeenCalledTimes(3);
  });

  it("publishes only metadata for an invitation and never reads its ledger", async () => {
    vi.mocked(rpc).mockImplementation(async () => sealedMetadata(GROUP, { status: "invited" }));
    await readGroup(GROUP);

    expect(loadLedger).not.toHaveBeenCalled();
    expect(useAppStore.getState().groups[GROUP]).toMatchObject({ balances: [], recentExpenses: [] });
    expect(useAppStore.getState().ledgerRead[GROUP]).toBeUndefined();
  });

  it("keeps the last ready money while the ledger is blocked or the current epoch is missing", async () => {
    await readGroup(GROUP);
    const ready = useAppStore.getState().groups[GROUP];

    vi.mocked(loadLedger).mockResolvedValue(ledgerOf(GROUP, 4));
    await readGroup(GROUP);
    expect(useAppStore.getState().ledgerRead[GROUP]).toEqual({ kind: "locked", blockedAtSeq: 4 });
    expect(useAppStore.getState().groups[GROUP]?.balances).toEqual(ready?.balances);

    vi.mocked(loadLedger).mockResolvedValue(ledgerOf(GROUP));
    vi.mocked(currentEpochKey).mockRejectedValue(new RequestError("group_locked"));
    await readGroup(GROUP);
    expect(useAppStore.getState().ledgerRead[GROUP]).toEqual({ kind: "locked", blockedAtSeq: null });
    expect(useAppStore.getState().groups[GROUP]?.recentExpenses).toEqual(ready?.recentExpenses);
    await expect(requireReadyLedger(GROUP)).rejects.toMatchObject({ code: "group_locked" });
  });

  it("purges a group the caller left and records any other failure as its status", async () => {
    await readGroup(GROUP);
    vi.mocked(rpc).mockRejectedValue(new RequestError("network"));
    await expect(readGroup(GROUP)).rejects.toMatchObject({ code: "network" });
    expect(useAppStore.getState().ledgerRead[GROUP]).toEqual({ kind: "error", code: "network" });
    expect(useAppStore.getState().groups[GROUP]?.recentExpenses).toHaveLength(1);

    vi.mocked(rpc).mockRejectedValue(new RequestError("not_a_member"));
    await expect(readGroup(GROUP)).rejects.toMatchObject({ code: "not_a_member" });
    expect(useAppStore.getState().groups[GROUP]).toBeUndefined();
    expect(useAppStore.getState().ledgerRead[GROUP]).toBeUndefined();
    expect(deleteCachedLedger).toHaveBeenCalledWith(GROUP);
  });

  it("shows the name and avatar from the opened profile", async () => {
    vi.mocked(openGroupProfileWire).mockResolvedValueOnce({
      v: 1,
      name: "Férias",
      avatar: { kind: "emoji", emoji: "🍻" },
    });

    await readGroup(GROUP);

    expect(openGroupProfileWire).toHaveBeenCalledWith(GROUP, { epoch: 1, revision: 1, ct: "\\x0102" });
    expect(useAppStore.getState().groups[GROUP]).toMatchObject({
      group: { name: "Férias" },
      overview: { avatar: { kind: "emoji", emoji: "🍻" } },
    });
  });

  it.each(["group_locked", "invalid_payload"] as const)(
    "locks a group whose profile does not open (%s) under the fallback name",
    async (code) => {
      vi.mocked(openGroupProfileWire).mockRejectedValueOnce(new RequestError(code));

      await readGroup(GROUP);

      expect(useAppStore.getState().ledgerRead[GROUP]).toEqual({ kind: "locked", blockedAtSeq: null });
      expect(useAppStore.getState().groups[GROUP]).toMatchObject({
        group: { name: "Grupo" },
        overview: { avatar: { kind: "initials" } },
      });
    },
  );

  it("records a failure to open the profile as the group's status", async () => {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP)]);
    vi.mocked(openGroupProfileWire).mockRejectedValueOnce(new RequestError("network"));

    await expect(readGroup(GROUP)).rejects.toMatchObject({ code: "network" });
    expect(useAppStore.getState().ledgerRead[GROUP]).toEqual({ kind: "error", code: "network" });
  });
});

describe("loadGroup", () => {
  it("coalesces a burst into one flight and one follow-up", async () => {
    const first = Promise.withResolvers<CachedGroupLedger>();
    vi.mocked(loadLedger).mockReturnValueOnce(first.promise);

    const running = readGroup(GROUP);
    const second = loadGroup(GROUP);
    const third = loadGroup(GROUP);
    expect(third).toBe(second);

    first.resolve(ledgerOf(GROUP));
    await Promise.all([running, second]);
    expect(loadLedger).toHaveBeenCalledTimes(2);
  });

  it("drops the queued follow-up after the auth generation changes", async () => {
    const first = Promise.withResolvers<CachedGroupLedger>();
    vi.mocked(loadLedger).mockReturnValueOnce(first.promise);

    const running = readGroup(GROUP);
    const queued = loadGroup(GROUP);
    startNewSession();
    first.resolve(ledgerOf(GROUP));

    await running;
    await expect(queued).resolves.toBeUndefined();
    expect(loadLedger).toHaveBeenCalledTimes(1);
  });

  it("lets a newer read own the state when an older one settles late", async () => {
    const first = Promise.withResolvers<CachedGroupLedger>();
    const second = Promise.withResolvers<CachedGroupLedger>();
    vi.mocked(loadLedger)
      .mockImplementationOnce((_id, onReached) => {
        onReached?.(5);
        return first.promise;
      })
      .mockImplementationOnce((_id, onReached) => {
        onReached?.(5);
        return second.promise;
      });

    const running = readGroup(GROUP);
    const queued = loadGroup(GROUP);

    first.resolve(ledgerOf(GROUP));
    await running;
    await vi.waitFor(() => expect(loadLedger).toHaveBeenCalledTimes(2));
    expect(useAppStore.getState().reads[groupReadKey(GROUP)]).toEqual({ status: "loading" });

    second.resolve(ledgerOf(GROUP));
    await queued;
    expect(useAppStore.getState().reads[groupReadKey(GROUP)]).toEqual({ status: "ready" });
  });

  it("settles the projection while the open-rooms read is pending", async () => {
    const rooms = Promise.withResolvers<unknown>();
    vi.mocked(rpc).mockReturnValueOnce(rooms.promise);

    await loadGroup(GROUP);

    expect(useAppStore.getState().reads[groupReadKey(GROUP)]).toEqual({ status: "ready" });
    expect(useAppStore.getState().openAssignmentRoomsByGroupId[GROUP]).toBeUndefined();

    rooms.resolve([]);
    await vi.waitFor(() => {
      expect(useAppStore.getState().reads[openRoomsReadKey(GROUP)]).toEqual({
        status: "ready",
      });
    });
    expect(useAppStore.getState().openAssignmentRoomsByGroupId[GROUP]).toEqual([]);
  });

  it("records a failed open-rooms read without failing the projection", async () => {
    vi.mocked(rpc).mockRejectedValueOnce(new RequestError("network"));

    await expect(loadGroup(GROUP)).resolves.toBeUndefined();
    await vi.waitFor(() => {
      expect(useAppStore.getState().reads[openRoomsReadKey(GROUP)]).toEqual({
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
    await readGroup(GROUP);

    expect(loadContentVersions).not.toHaveBeenCalled();
    expect(useAppStore.getState().ledgerRead[GROUP]).toEqual({ kind: "ready", lastSeq: 3, pending: true });
    expect(selectMoneyPending(useAppStore.getState(), GROUP)).toBe(true);
    expect(useAppStore.getState().groups[GROUP]?.recentExpenses).toMatchObject([
      { id: EXPENSE, title: "Almoço e café", totalCents: 3000, versionNo: 2 },
    ]);
  });

  it("clears the pending mark once the pending edit is withdrawn", async () => {
    await readGroup(GROUP);
    vi.mocked(readCachedLedger).mockResolvedValue(ledgerOf(GROUP));
    const edit = expenseVersion({ groupId: GROUP, expenseId: EXPENSE, seq: 0, versionNo: 2, totalCents: 3000 });
    const unstage = stageLedgerFact(GROUP, edit, content("Almoço e café"));
    staged.push(unstage);
    await showPendingFacts(GROUP, currentSession());
    expect(selectMoneyPending(useAppStore.getState(), GROUP)).toBe(true);

    unstage();
    await showPendingFacts(GROUP, currentSession());
    expect(useAppStore.getState().ledgerRead[GROUP]).toEqual({ kind: "ready", lastSeq: 3 });
  });

  it("keeps the name of someone who left since the last read while a write is shown", async () => {
    await readGroup(GROUP);
    const tobias = { id: groupId(9), handle: "tobias", name: "Tobias Neri", avatarUrl: null, isBot: false };
    useAppStore.getState().applyLedgerBootstrap({
      me,
      groups: [{ ...metadata(GROUP), formerMembers: [tobias] }],
      serverTime: AT,
    });
    vi.mocked(readCachedLedger).mockResolvedValue(ledgerOf(GROUP));
    const edit = expenseVersion({ groupId: GROUP, expenseId: EXPENSE, seq: 0, versionNo: 2, totalCents: 3000 });
    staged.push(stageLedgerFact(GROUP, edit, content("Almoço e café")));

    await showPendingFacts(GROUP, currentSession());

    expect(selectMoneyPending(useAppStore.getState(), GROUP)).toBe(true);
    expect(personIn(useAppStore.getState().groups[GROUP], tobias.id)?.name).toBe("Tobias Neri");
  });

  it("keeps a withdrawn edit's version out of the recorded versions", async () => {
    const edit = expenseVersion({ groupId: GROUP, expenseId: EXPENSE, seq: 0, versionNo: 2, totalCents: 3000 });
    const unstage = stageLedgerFact(GROUP, edit, content("Almoço e café"));
    staged.push(unstage);
    await readGroup(GROUP);
    expect(useAppStore.getState().expenseHealth[EXPENSE]?.lastRecordedVersionNo).toBe(1);

    unstage();
    await readGroup(GROUP);
    expect(useAppStore.getState().expenseHealth[EXPENSE]?.lastRecordedVersionNo).toBe(1);
  });

  it("republishes a pending create without reading the ledger and drops it once refused", async () => {
    vi.mocked(readCachedContents).mockResolvedValue(new Map([[EXPENSE, new Map([[1, content("Almoço")]])]]));
    await readGroup(GROUP);
    vi.clearAllMocks();
    vi.mocked(readCachedLedger).mockResolvedValue(ledgerOf(GROUP));
    const create = expenseVersion({
      groupId: GROUP,
      expenseId: COFFEE,
      seq: 0,
      versionNo: 1,
      totalCents: 400,
      createdAt: "2026-11-02T11:00:00.000Z",
    });
    const unstage = stageLedgerFact(GROUP, create, content("Café"));
    staged.push(unstage);

    await showPendingFacts(GROUP, currentSession());
    expect(useAppStore.getState().groups[GROUP]?.recentExpenses.map(({ title }) => title)).toEqual(["Café", "Almoço"]);
    expect(useAppStore.getState().expenseLists[GROUP]?.ids).toEqual([COFFEE, EXPENSE]);
    expect(useAppStore.getState().ledgerRead[GROUP]).toEqual({ kind: "ready", lastSeq: 3, pending: true });
    expect(rpc).not.toHaveBeenCalled();
    expect(loadLedger).not.toHaveBeenCalled();
    expect(loadContentVersions).not.toHaveBeenCalled();

    unstage();
    await showPendingFacts(GROUP, currentSession());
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

    const refresh = readGroup(GROUP);
    await vi.waitFor(() => expect(loadLedger).toHaveBeenCalledWith(GROUP, expect.any(Function)));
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
    await readGroup(GROUP);
    vi.mocked(readCachedContents).mockClear();
    const contents = Promise.withResolvers<Map<string, Map<number, ContentV1>>>();
    vi.mocked(readCachedContents).mockReturnValueOnce(contents.promise);
    vi.mocked(readCachedLedger).mockResolvedValueOnce(ledgerOf(GROUP));

    const overlay = showPendingFacts(GROUP, currentSession());
    await vi.waitFor(() => expect(readCachedContents).toHaveBeenCalledTimes(1));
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

describe("someone removed and invited again", () => {
  function invited(): SealedGroupLedgerMetadata {
    const sealed = sealedMetadata(GROUP, { status: "invited" });
    return { ...sealed, group: { ...sealed.group, ledgerVersion: 0 }, lastEventId: 0 };
  }

  it("starts over from the invite when a read finds it, without the money of the old membership", async () => {
    await readGroup(GROUP);
    expect(useAppStore.getState().groups[GROUP]?.balances).toHaveLength(2);
    vi.mocked(rpc).mockImplementation(async () => invited());

    await readGroup(GROUP);

    const state = useAppStore.getState();
    expect(selectInvitations(state).map(({ groupId: id }) => id)).toEqual([GROUP]);
    expect(state.groups[GROUP]).toMatchObject({ balances: [], recentExpenses: [] });
    expect(state.expenses[EXPENSE]).toBeUndefined();
    expect(state.ledgerRead[GROUP]).toBeUndefined();
    expect(state.reads[groupReadKey(GROUP)]).toEqual({ status: "ready" });
  });

  it("keeps the acceptance that landed while a read that saw the invite was in flight", async () => {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP, { status: "invited" })]);
    const answer = Promise.withResolvers<SealedGroupLedgerMetadata>();
    vi.mocked(rpc).mockImplementation(async () => answer.promise);

    const read = readGroup(GROUP);
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP)]);
    answer.resolve(invited());
    await read;

    expect(selectInvitations(useAppStore.getState())).toEqual([]);
    expect(useAppStore.getState().groups[GROUP]?.group.ledgerVersion).toBe(5);
  });
});

describe("requireReadyLedger", () => {
  it("returns the complete fold of a readable group", async () => {
    const state = await requireReadyLedger(GROUP);
    expect(state.lastSeq).toBe(3);
    vi.mocked(loadLedger).mockResolvedValue(ledgerOf(GROUP, 3));
    await expect(requireReadyLedger(GROUP)).rejects.toMatchObject({ code: "group_locked" });
  });
});

describe("loadLockedGroups", () => {
  const readsOf = (ids: string[]) => ids.map((id) => useAppStore.getState().ledgerRead[id]);

  it("checks acceptance and readiness after keys settle, then reads every group with one request", async () => {
    const [ready, locked, failed, loading, unseen, invited] = [1, 2, 3, 4, 5, 6].map(groupId);
    useAppStore
      .getState()
      .applyLedgerMetadata([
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
    vi.mocked(requestGroupKeys).mockReturnValue(keys.promise);

    const refresh = loadLockedGroups();
    expect(requestGroupKeys).toHaveBeenCalledOnce();
    await Promise.resolve();
    expect(rpc).not.toHaveBeenCalled();
    useAppStore.setState(({ ledgerRead }) => ({
      ledgerRead: { ...ledgerRead, [ready]: { kind: "ready", lastSeq: 3 } },
    }));
    keys.resolve();
    await refresh;

    expect(vi.mocked(rpc).mock.calls.map(([name]) => name)).toEqual(["get_ledger_portfolio_since"]);
    expect(new Set(readsOf([locked, failed, loading, unseen]).map((read) => read?.kind))).toEqual(new Set(["ready"]));
    expect(readsOf([invited])).toEqual([undefined]);
  });

  it("repeats a group's own read that left before the keys arrived", async () => {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP)]);
    const beforeTheKeys = Promise.withResolvers<CachedGroupLedger>();
    vi.mocked(loadLedger).mockReturnValueOnce(beforeTheKeys.promise);
    const ownRead = readGroup(GROUP);

    const refresh = loadLockedGroups();
    await vi.waitFor(() =>
      expect(rpc).toHaveBeenCalledWith("get_ledger_portfolio_since", expect.anything(), expect.any(Function)),
    );
    beforeTheKeys.resolve(ledgerOf(GROUP, 3));
    await Promise.all([ownRead, refresh]);

    expect(readsOf([GROUP])).toEqual([{ kind: "ready", lastSeq: 3 }]);
  });

  it("does not read groups after the auth generation changes while keys sync", async () => {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP)]);
    const keys = Promise.withResolvers<void>();
    vi.mocked(requestGroupKeys).mockReturnValue(keys.promise);

    const refresh = loadLockedGroups();
    startNewSession();
    keys.resolve();
    await refresh;

    expect(rpc).not.toHaveBeenCalled();
    expect(loadLedger).not.toHaveBeenCalled();
  });

  it("reconciles a locked conversation while its ledger is ready", async () => {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP)]);
    useAppStore.setState({
      ledgerRead: { [GROUP]: { kind: "ready", lastSeq: 3 } },
      conversations: {
        [GROUP]: conversationState({
          messages: [
            {
              id: "m1",
              clientId: "m1",
              groupId: GROUP,
              senderId: PEER,
              createdAt: AT,
              sender: null,
              erased: false,
              content: null,
              status: "locked",
            },
          ],
        }),
      },
    });

    await loadLockedGroups();

    expect(catchUpChat).toHaveBeenCalledWith(GROUP);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("leaves a ready ledger with an open conversation alone", async () => {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP)]);
    useAppStore.setState({
      ledgerRead: { [GROUP]: { kind: "ready", lastSeq: 3 } },
      conversations: { [GROUP]: conversationState({ messages: [] }) },
    });

    await loadLockedGroups();

    expect(catchUpChat).not.toHaveBeenCalled();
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

    await loadLockedGroups();

    expect(readsOf([pending, confirmed])).toEqual([
      { kind: "ready", lastSeq: 3 },
      { kind: "ready", lastSeq: 3 },
    ]);
  });
});
