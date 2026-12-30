import {
  AT,
  content,
  EXPENSE,
  expenseVersion,
  GROUP,
  groupId,
  ledgerOf,
  ledgerRpc,
  me,
  ME_ID,
  PEER,
  resetLedgerRefreshTest,
  sealedMetadata,
} from "@/test/encrypted-ledger-refresh-test-support";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleLedgerBroadcast } from "@/account/application/live-broadcasts";
import { loadGroup } from "@/groups/application/load-group";
import { loadContentVersions, loadLedger } from "@/ledger/application/load-ledger";
import { encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import type { DecryptedExpenseVersion, DecryptedFact, MoneyV1 } from "@/ledger/domain/facts";
import { foldGroupLedger, type CachedGroupLedger } from "@/ledger/domain/fold";
import { FOLD_VERSION, readCachedContents, readCachedLedger } from "@/ledger/infrastructure/ledger-cache";
import { rpc } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { usePullToRefresh } from "@/shell/ui/frame/use-pull-to-refresh";
import { useAppStore } from "@/store/app-store";
import { MY_EXPENSES_READ_KEY } from "@/store/read-keys";
import { HistoryContent } from "./history-content";

vi.mock("next/navigation", () => ({
  usePathname: () => "/app/bills",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));

const GASOLINE = "31000000-0000-4000-8000-000000000999";
const WEEKEND = groupId(2);
const titles = new Map<string, string>();
let facts: DecryptedFact[];
let online: boolean;

const minutesAfterLunch = (minutes: number) => new Date(Date.parse(AT) + minutes * 60_000).toISOString();

function dudaPays(input: {
  groupId?: string;
  expenseId: string;
  seq: number;
  totalCents: number;
  createdAt: string;
}): DecryptedExpenseVersion {
  const bill = expenseVersion({ groupId: GROUP, versionNo: 1, ...input });
  const half = input.totalCents / 2;
  const money: MoneyV1 = {
    v: 1,
    expenseType: "single_amount",
    totalCents: input.totalCents,
    participants: [
      { kind: "user", userId: PEER },
      { kind: "user", userId: ME_ID },
    ],
    shares: [half, half],
    payers: [{ participantIndex: 0, amountCents: input.totalCents }],
    assignmentRoomId: null,
  };
  return { ...bill, authorId: PEER, money, moneyJson: encodeMoneyV1(money) };
}

function lands(fact: DecryptedFact) {
  facts = [...facts, fact];
  act(() =>
    handleLedgerBroadcast(GROUP, { group_id: GROUP, ledger_version: fact.seq + 100, event_id: fact.seq + 100 }),
  );
}

function dudaAddsGasoline() {
  titles.set(GASOLINE, "Gasolina até Floripa");
  lands(
    dudaPays({ expenseId: GASOLINE, seq: 4 + facts.length, totalCents: 38_650, createdAt: minutesAfterLunch(600) }),
  );
}

async function gasolineReachesThePhone() {
  await waitFor(() => expect(useAppStore.getState().groups[GROUP].recentExpenses[0].id).toBe(GASOLINE));
}

/** Every bill came after lunch, and a page holds fifty. */
function aTripOf(stops: number) {
  facts = Array.from({ length: stops }, (_, index) => {
    const expenseId = `31000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
    titles.set(expenseId, `Parada ${index + 1}`);
    return dudaPays({
      expenseId,
      seq: 4 + index,
      totalCents: 2_000 + 2 * index,
      createdAt: minutesAfterLunch(10 * (1 + index)),
    });
  });
}

function ledgerWith(id: string, bills: DecryptedFact[]): CachedGroupLedger {
  const joined = [ME_ID, PEER].map((userId, index): DecryptedFact => ({
    kind: "membership",
    seq: 1 + index,
    groupId: id,
    userId,
    change: "accepted",
    createdAt: AT,
  }));
  const state = foldGroupLedger(id, [...joined, ...bills]);
  return { foldVersion: FOLD_VERSION, groupId: id, lastSeq: state.lastSeq, state, blockedAtSeq: null };
}

/** A group Ana comes back to: one bill is newer than the whole trip, the other sits right above lunch. */
function weekendLedger(): CachedGroupLedger {
  const bills = [
    ["Cinema", minutesAfterLunch(5)],
    ["Pizza", minutesAfterLunch(5_000)],
  ].map(([title, createdAt], index) => {
    const expenseId = `32000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
    titles.set(expenseId, title);
    return dudaPays({ groupId: WEEKEND, expenseId, seq: 3 + index, totalCents: 5_000, createdAt });
  });
  return ledgerWith(WEEKEND, bills);
}

function ledgerNow(id: string): CachedGroupLedger {
  return id === WEEKEND ? weekendLedger() : ledgerOf(id, null, facts);
}

async function fromTheServer<T>(answer: () => T): Promise<T> {
  if (!online) throw new RequestError("network");
  return answer();
}

async function serverRpc(name: unknown, args: unknown): Promise<unknown> {
  if (name === "bootstrap_ledger") return { me, groups: [sealedMetadata(GROUP)], serverTime: AT };
  if (name === "get_ledger_portfolio_since") {
    const { p_known: known } = args as { p_known: { groupId: string }[] };
    return {
      groups: known.map(({ groupId: id }) => ({ groupId: id, digest: "0".repeat(32), currentEpoch: 1, change: null })),
    };
  }
  if (name === "get_user_blocks" || name === "list_hosted_assignment_rooms" || name === "list_my_open_assignment_rooms")
    return [];
  return ledgerRpc(name, args);
}

function billTitles(): (string | undefined)[] {
  return screen
    .getAllByRole("link")
    .map((link) => [...titles.values(), "Almoço"].find((title) => link.textContent?.includes(title)));
}

async function everyReadSettles() {
  await act(
    () =>
      new Promise((resolve) => {
        setTimeout(resolve, 20);
      }),
  );
}

function BillsWithPull() {
  const { screenRefresh } = usePullToRefresh({
    routeOnUnauthenticated: () => "/",
    keyboardOpen: false,
    notificationsOpen: false,
    pendingHref: null,
  });
  return (
    <>
      <button type="button" onClick={screenRefresh.refresh}>
        Puxar
      </button>
      <HistoryContent />
    </>
  );
}

beforeEach(async () => {
  await resetLedgerRefreshTest();
  titles.clear();
  facts = [];
  online = true;
  vi.mocked(rpc).mockImplementation(serverRpc);
  vi.mocked(readCachedLedger).mockImplementation(async (id: string) => ledgerNow(id));
  vi.mocked(readCachedContents).mockImplementation(async () => new Map());
  vi.mocked(loadLedger).mockImplementation((id: string) => fromTheServer(() => ledgerNow(id)));
  vi.mocked(loadContentVersions).mockImplementation((id, versions) =>
    fromTheServer(() =>
      versions.map(({ expenseId, versionNo }) => ({
        groupId: id,
        expenseId,
        versionNo,
        content: content(titles.get(expenseId) ?? "Almoço"),
      })),
    ),
  );
  useAppStore.setState({ hydrated: true });
  await loadGroup(GROUP);
});

describe("a bill somebody else made for a guest", () => {
  it("is in my list once I claimed that guest", async () => {
    const barbecue = "31000000-0000-4000-8000-000000000998";
    const guestId = "33000000-0000-4000-8000-000000000001";
    titles.set(barbecue, "Churrasco");
    const money: MoneyV1 = {
      v: 1,
      expenseType: "single_amount",
      totalCents: 8_000,
      participants: [
        { kind: "user", userId: PEER },
        { kind: "guest", guestId, displayName: "Ana" },
      ],
      shares: [4_000, 4_000],
      payers: [{ participantIndex: 0, amountCents: 8_000 }],
      assignmentRoomId: null,
    };
    facts = [
      {
        ...dudaPays({ expenseId: barbecue, seq: 4, totalCents: 8_000, createdAt: minutesAfterLunch(60) }),
        participantUserIds: [PEER],
        guestIds: [guestId],
        money,
        moneyJson: encodeMoneyV1(money),
      },
      { kind: "guest_claim", seq: 5, groupId: GROUP, guestId, userId: ME_ID, createdAt: minutesAfterLunch(90) },
    ];
    await loadGroup(GROUP);

    render(<HistoryContent />);

    expect(await screen.findByRole("link", { name: /Churrasco/ })).toBeInTheDocument();
    expect(screen.getByText("2 contas no total")).toBeInTheDocument();
  });
});

describe("a bill that lands after Contas was read", () => {
  it("joins the list while it is open", async () => {
    render(<HistoryContent />);
    expect(await screen.findByRole("link", { name: /Almoço/ })).toBeInTheDocument();
    expect(screen.getByText("1 conta no total")).toBeInTheDocument();

    dudaAddsGasoline();
    await gasolineReachesThePhone();

    expect(await screen.findByRole("link", { name: /Gasolina até Floripa.*R\$\s386,50/ })).toBeInTheDocument();
    expect(screen.getByText("2 contas no total")).toBeInTheDocument();
  });

  it("asks the server only for the group it landed in", async () => {
    render(<HistoryContent />);
    expect(await screen.findByRole("link", { name: /Almoço/ })).toBeInTheDocument();
    await everyReadSettles();
    vi.mocked(loadLedger).mockClear();

    dudaAddsGasoline();

    expect(await screen.findByRole("link", { name: /Gasolina até Floripa/ })).toBeInTheDocument();
    expect(loadLedger).toHaveBeenCalledTimes(1);
  });

  it("joins the list on a pull after the reads on opening failed", async () => {
    const { unmount } = render(<BillsWithPull />);
    expect(await screen.findByRole("link", { name: /Almoço/ })).toBeInTheDocument();
    await everyReadSettles();
    unmount();
    dudaAddsGasoline();
    await gasolineReachesThePhone();

    online = false;
    render(<BillsWithPull />);
    await waitFor(() => expect(useAppStore.getState().reads[MY_EXPENSES_READ_KEY].status).toBe("error"));
    await everyReadSettles();
    expect(screen.queryByRole("link", { name: /Gasolina até Floripa/ })).not.toBeInTheDocument();
    online = true;
    fireEvent.click(screen.getByRole("button", { name: "Puxar" }));

    expect(await screen.findByRole("link", { name: /Gasolina até Floripa/ })).toBeInTheDocument();
  });

  it("does not drop the older bills Carregar mais is bringing", async () => {
    aTripOf(51);
    await loadGroup(GROUP);
    render(<HistoryContent />);
    const more = await screen.findByRole("button", { name: "Carregar mais" });
    const older = Promise.withResolvers<CachedGroupLedger>();
    await everyReadSettles();
    vi.mocked(readCachedLedger).mockReturnValueOnce(older.promise);
    const beforeGasoline = ledgerOf(GROUP, null, facts);
    fireEvent.click(more);

    dudaAddsGasoline();
    expect(await screen.findByRole("link", { name: /Gasolina até Floripa/ })).toBeInTheDocument();
    await act(async () => older.resolve(beforeGasoline));

    expect(await screen.findByRole("link", { name: /Almoço/ })).toBeInTheDocument();
    expect(screen.getAllByRole("link")).toHaveLength(53);
    expect(screen.getByText("53 contas no total")).toBeInTheDocument();
  });

  it("is not dropped by a tap on Carregar mais while the list reloads", async () => {
    aTripOf(51);
    await loadGroup(GROUP);
    const { unmount } = render(<HistoryContent />);
    expect(await screen.findByRole("link", { name: /Parada 51/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Almoço/ })).not.toBeInTheDocument();
    unmount();
    dudaAddsGasoline();
    await gasolineReachesThePhone();

    const reload = Promise.withResolvers<CachedGroupLedger>();
    vi.mocked(loadLedger).mockReturnValueOnce(reload.promise);
    render(<HistoryContent />);
    fireEvent.click(await screen.findByRole("button", { name: "Carregar mais" }));
    expect(await screen.findByRole("link", { name: /Almoço/ })).toBeInTheDocument();
    await act(async () => reload.resolve(ledgerOf(GROUP, null, facts)));

    expect(await screen.findByRole("link", { name: /Gasolina até Floripa/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Almoço/ })).toBeInTheDocument();
    expect(screen.getByText("53 contas no total")).toBeInTheDocument();
  });

  it("leaves no gap when bills of a group Ana came back to land between the ones listed", async () => {
    aTripOf(59);
    await loadGroup(GROUP);
    render(<HistoryContent />);
    fireEvent.click(await screen.findByRole("button", { name: "Carregar mais" }));
    expect(await screen.findByRole("link", { name: /Almoço/ })).toBeInTheDocument();

    await act(() => loadGroup(WEEKEND));

    expect(await screen.findByText("62 contas no total")).toBeInTheDocument();
    const shown = billTitles();
    expect(shown).toHaveLength(62);
    expect(shown[0]).toBe("Pizza");
    expect(shown.slice(-2)).toEqual(["Cinema", "Almoço"]);
  });

  it("does not go back to the old amount when a slow read answers after an edit", async () => {
    const opening = Promise.withResolvers<CachedGroupLedger>();
    vi.mocked(readCachedLedger).mockReturnValueOnce(opening.promise);
    const beforeTheEdit = ledgerOf(GROUP);
    render(<HistoryContent />);
    lands(expenseVersion({ groupId: GROUP, expenseId: EXPENSE, seq: 4, versionNo: 2, totalCents: 1_300 }));
    await waitFor(() => expect(useAppStore.getState().expenses[EXPENSE].totalCents).toBe(1_300));

    await act(async () => opening.resolve(beforeTheEdit));

    expect(await screen.findByRole("link", { name: /Almoço.*R\$\s13,00/ })).toBeInTheDocument();
  });

  it.each([
    { answer: "the server has not answered", read: { kind: "ready", lastSeq: 3, pending: true }, deletedRows: 1 },
    { answer: "the server refused it", read: { kind: "ready", lastSeq: 3 }, deletedRows: 0 },
  ] as const)("shows a delete by what became of it: $answer", async ({ read, deletedRows }) => {
    const { expenses } = useAppStore.getState();
    useAppStore.setState({
      expenses: { [EXPENSE]: { ...expenses[EXPENSE], versionNo: 2, status: "deleted" } },
      ledgerRead: { [GROUP]: read },
    });
    render(<HistoryContent />);
    await screen.findByRole("link", { name: /Almoço/ });
    await everyReadSettles();

    expect(screen.queryAllByText("Excluída")).toHaveLength(deletedRows);
  });

  it("does not take an old copy on the phone for the whole list when the server cannot be reached", async () => {
    useAppStore.setState({ expenses: {}, ledgerRead: { [GROUP]: { kind: "stale", lastSeq: 2 } } });
    vi.mocked(readCachedLedger).mockImplementation(async (id: string) => ledgerWith(id, []));
    online = false;
    render(<HistoryContent />);
    await screen.findByRole("button", { name: "Tentar novamente" });
    act(() => useAppStore.setState({ lastBootstrapAt: AT }));
    await everyReadSettles();

    expect(screen.getByRole("button", { name: "Tentar novamente" })).toBeInTheDocument();
    expect(screen.queryByText("Nenhuma conta por aqui")).not.toBeInTheDocument();
  });
});
