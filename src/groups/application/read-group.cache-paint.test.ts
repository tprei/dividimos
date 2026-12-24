import {
  AT,
  content,
  EXPENSE,
  GROUP,
  ledgerOf,
  me,
  ME_ID,
  metadata,
  PEER,
  resetLedgerRefreshTest,
  setBrowserSessionUser,
} from "@/test/encrypted-ledger-refresh-test-support";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { selectDebtRows } from "@/groups/domain/debts";
import { selectMoneyRead } from "@/groups/application/money-read";
import { useAppStore } from "@/store/app-store";
import { rpc } from "@/shared/backend/rpc";
import { getAuthGeneration } from "@/shared/backend/session";
import { fenceDroppedGroupReads, showCachedGroups } from "./read-group";
import {
  readCachedContents,
  readCachedLedger,
  type CachedGroupLedger,
} from "@/ledger/infrastructure/ledger-cache";
import { loadContentVersions, loadLedger } from "@/ledger/application/load-ledger";

beforeEach(resetLedgerRefreshTest);

describe("showCachedGroups", () => {
  beforeEach(() => {
    setBrowserSessionUser(ME_ID);
  });
  function persistedFor(accountId: string): void {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP)]);
    useAppStore.setState({ lastBootstrappedAccountId: accountId });
  }

  it("paints the cached fold as stale, with its cached content and no network read", async () => {
    persistedFor(ME_ID);
    vi.mocked(readCachedLedger).mockResolvedValueOnce(ledgerOf(GROUP));
    vi.mocked(readCachedContents).mockResolvedValueOnce(new Map([[EXPENSE, new Map([[1, content("Almoço")]])]]));

    await showCachedGroups();

    const painted = useAppStore.getState();
    expect(painted.ledgerRead[GROUP]).toEqual({ kind: "stale", lastSeq: 3 });
    expect(selectMoneyRead(painted, GROUP)).toBe("loading");
    expect(selectDebtRows(painted)).toEqual([]);
    expect(painted.groups[GROUP]?.recentExpenses).toEqual([
      expect.objectContaining({ id: EXPENSE, title: "Almoço" }),
    ]);
    expect(painted.groups[GROUP]?.balances).toEqual(expect.arrayContaining([
      { kind: "user", participantId: ME_ID, netCents: 500 },
      { kind: "user", participantId: PEER, netCents: -500 },
    ]));
    expect(painted.groups[GROUP]?.pairwiseEdges).toHaveLength(1);
    expect(rpc).not.toHaveBeenCalled();
    expect(loadLedger).not.toHaveBeenCalled();
    expect(loadContentVersions).not.toHaveBeenCalled();
  });

  it("paints nothing from a blocked fold", async () => {
    persistedFor(ME_ID);
    vi.mocked(readCachedLedger).mockResolvedValueOnce(ledgerOf(GROUP, 3));

    await showCachedGroups();

    expect(useAppStore.getState().ledgerRead[GROUP]).toBeUndefined();
  });

  it("paints nothing when the cache belongs to another account", async () => {
    persistedFor(PEER);

    await showCachedGroups();

    expect(readCachedLedger).not.toHaveBeenCalled();
  });

  it("paints nothing from a restored account's cache when the browser session is another account", async () => {
    persistedFor(ME_ID);
    setBrowserSessionUser(PEER);

    await showCachedGroups();

    expect(readCachedLedger).not.toHaveBeenCalled();
    expect(readCachedContents).not.toHaveBeenCalled();
    expect(useAppStore.getState().ledgerRead[GROUP]).toBeUndefined();
  });

  it("publishes nothing when the auth generation changes while the cached fold loads", async () => {
    persistedFor(ME_ID);
    let generation = 1;
    vi.mocked(getAuthGeneration).mockImplementation(() => generation);
    vi.mocked(readCachedLedger).mockImplementationOnce(async () => {
      generation = 2;
      return ledgerOf(GROUP);
    });

    await showCachedGroups();

    expect(readCachedContents).not.toHaveBeenCalled();
    expect(useAppStore.getState().ledgerRead[GROUP]).toBeUndefined();
  });

  it("paints nothing for a group the viewer has not accepted", async () => {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP, { status: "invited" })]);
    useAppStore.setState({ lastBootstrappedAccountId: ME_ID });

    await showCachedGroups();

    expect(readCachedLedger).not.toHaveBeenCalled();
  });

  it("leaves a group a read already published untouched", async () => {
    persistedFor(ME_ID);
    useAppStore.setState({ ledgerRead: { [GROUP]: { kind: "locked", blockedAtSeq: 3 } } });

    await showCachedGroups();

    expect(readCachedLedger).not.toHaveBeenCalled();
  });

  it("keeps a status published while the cached fold was loading", async () => {
    persistedFor(ME_ID);
    const cached = Promise.withResolvers<CachedGroupLedger | null>();
    vi.mocked(readCachedLedger).mockReturnValueOnce(cached.promise);

    const painting = showCachedGroups();
    await vi.waitFor(() => expect(readCachedLedger).toHaveBeenCalledWith(GROUP));
    useAppStore.setState({ ledgerRead: { [GROUP]: { kind: "locked", blockedAtSeq: 3 } } });
    cached.resolve(ledgerOf(GROUP));
    await painting;

    expect(useAppStore.getState().ledgerRead[GROUP]).toEqual({ kind: "locked", blockedAtSeq: 3 });
  });

  it("keeps a ready fold published while the cached fold was loading", async () => {
    persistedFor(ME_ID);
    const cached = Promise.withResolvers<CachedGroupLedger | null>();
    vi.mocked(readCachedLedger).mockReturnValueOnce(cached.promise);

    const painting = showCachedGroups();
    await vi.waitFor(() => expect(readCachedLedger).toHaveBeenCalledWith(GROUP));
    useAppStore.setState({ ledgerRead: { [GROUP]: { kind: "ready", lastSeq: 4 } } });
    cached.resolve(ledgerOf(GROUP));
    await painting;

    expect(useAppStore.getState().ledgerRead[GROUP]).toEqual({ kind: "ready", lastSeq: 4 });
  });

  it("does not resurrect a group dropped while its cached fold was loading", async () => {
    persistedFor(ME_ID);
    const cached = Promise.withResolvers<CachedGroupLedger | null>();
    vi.mocked(readCachedLedger).mockReturnValueOnce(cached.promise);

    const painting = showCachedGroups();
    await vi.waitFor(() => expect(readCachedLedger).toHaveBeenCalledWith(GROUP));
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
    vi.mocked(readCachedLedger).mockResolvedValueOnce(ledgerOf(GROUP));

    await showCachedGroups();

    const painted = useAppStore.getState();
    expect(painted.ledgerRead[GROUP]).toEqual({ kind: "stale", lastSeq: 3 });
    expect(painted.groups[GROUP]?.recentExpenses).toEqual([]);
    expect(painted.expenseHealth[EXPENSE]).toBeUndefined();
  });
});
