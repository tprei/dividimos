import {
  AT,
  content,
  expenseVersion,
  GROUP,
  GUEST,
  ledgerOf,
  ME_ID,
  PEER,
  resetLedgerRefreshTest,
} from "@/test/encrypted-ledger-refresh-test-support";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleLedgerBroadcast } from "@/account/application/live-broadcasts";
import { loadExpense } from "@/expenses/application/load-expenses";
import { loadGroup } from "@/groups/application/load-group";
import {
  loadContentVersions,
  loadExpenseHistory,
  loadLedger,
  type ExpenseHistory,
} from "@/ledger/application/load-ledger";
import { readCachedContents, readCachedLedger, type CachedContent } from "@/ledger/infrastructure/ledger-cache";
import { encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import type { ContentV1, DecryptedExpenseVersion, DecryptedFact, MoneyV1 } from "@/ledger/domain/facts";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { GroupExpensesSection } from "./group-expenses-section";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));

const BILLS = 24;
const billId = (n: number): string => `31000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const FIREWOOD = billId(2);
const MARKET = billId(3);
const BOAT = billId(4);

const titles = new Map([
  [FIREWOOD, "Lenha do sítio"],
  [MARKET, "Mercado em Ibiúna"],
  [BOAT, "Passeio de barco"],
]);
let facts: DecryptedFact[];

function dudaRecords(input: {
  n: number;
  seq: number;
  versionNo: number;
  totalCents: number;
}): DecryptedExpenseVersion {
  const { n, seq, versionNo, totalCents } = input;
  const half = totalCents / 2;
  const money: MoneyV1 = {
    v: 1,
    expenseType: "single_amount",
    totalCents,
    participants: [
      { kind: "user", userId: PEER },
      { kind: "user", userId: ME_ID },
    ],
    shares: [half, half],
    payers: [{ participantIndex: 0, amountCents: totalCents }],
    assignmentRoomId: null,
  };
  return {
    ...expenseVersion({
      groupId: GROUP,
      expenseId: billId(n),
      seq,
      versionNo,
      totalCents,
      createdAt: new Date(Date.parse(AT) + n * 60_000).toISOString(),
    }),
    authorId: PEER,
    money,
    moneyJson: encodeMoneyV1(money),
  };
}

function boatWithGuest(seq: number): DecryptedExpenseVersion {
  const money: MoneyV1 = {
    v: 1,
    expenseType: "single_amount",
    totalCents: 9_000,
    participants: [
      { kind: "user", userId: PEER },
      { kind: "guest", guestId: GUEST, displayName: "Ana" },
    ],
    shares: [4_500, 4_500],
    payers: [{ participantIndex: 0, amountCents: 9_000 }],
    assignmentRoomId: null,
  };
  return {
    ...dudaRecords({ n: 4, seq, versionNo: 1, totalCents: 9_000 }),
    participantUserIds: [PEER],
    guestIds: [GUEST],
    money,
    moneyJson: encodeMoneyV1(money),
  };
}

/** Each bill's first version, as the phone keeps it once opened. */
async function keptContents(expenseIds: readonly string[]): Promise<Map<string, Map<number, ContentV1>>> {
  return new Map(expenseIds.map((id) => [id, new Map([[1, content(titles.get(id) ?? "Parada")]])]));
}

const nextSeq = () => 4 + facts.length;

async function lands(fact: DecryptedFact) {
  facts = [...facts, fact];
  const { ledgerVersion } = useAppStore.getState().groups[GROUP].group;
  await act(async () => {
    handleLedgerBroadcast(GROUP, { group_id: GROUP, ledger_version: ledgerVersion + 1, event_id: 4 });
    await vi.waitFor(() =>
      expect(useAppStore.getState().ledgerRead[GROUP]).toEqual({ kind: "ready", lastSeq: fact.seq }),
    );
  });
}

async function openWholeList() {
  render(<GroupExpensesSection groupId={GROUP} members={[]} />);
  expect(screen.queryByRole("link", { name: /Mercado em Ibiúna/ })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Carregar mais" }));
  expect(
    await screen.findByRole("link", { name: /Mercado em Ibiúna.*R\$\s129,68.*sua parte\s*R\$\s64,84/ }),
  ).toBeInTheDocument();
  expect(screen.getAllByRole("link")).toHaveLength(BILLS + 1);
}

beforeEach(async () => {
  await resetLedgerRefreshTest();
  facts = Array.from({ length: BILLS }, (_, index) => {
    const n = index + 1;
    if (n === 4) return boatWithGuest(4 + index);
    return dudaRecords({ n, seq: 4 + index, versionNo: 1, totalCents: n === 3 ? 12_968 : 2_000 + 2 * n });
  });
  vi.mocked(loadLedger).mockImplementation(async (id) => ledgerOf(id, null, facts));
  vi.mocked(readCachedLedger).mockImplementation(async (id) => ledgerOf(id, null, facts));
  vi.mocked(readCachedContents).mockImplementation(keptContents);
  vi.mocked(loadContentVersions).mockImplementation(async (id, versions) =>
    versions.map(({ expenseId, versionNo }) => ({
      groupId: id,
      expenseId,
      versionNo,
      content: content(titles.get(expenseId) ?? "Parada"),
    })),
  );
  useAppStore.setState({ hydrated: true });
  await loadGroup(GROUP);
});

describe("a change to a bill below the newest twenty", () => {
  it("shows the new amount when someone else edits it", async () => {
    await openWholeList();

    await lands(dudaRecords({ n: 3, seq: nextSeq(), versionNo: 2, totalCents: 15_480 }));

    expect(
      await screen.findByRole("link", { name: /Mercado em Ibiúna.*R\$\s154,80.*sua parte\s*R\$\s77,40/ }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("link")).toHaveLength(BILLS + 1);
    expect(loadContentVersions).toHaveBeenCalledExactlyOnceWith(GROUP, [{ expenseId: MARKET, versionNo: 2 }]);
  });

  it("shows the new amount on the next read when its answer was lost", async () => {
    await openWholeList();
    vi.mocked(loadContentVersions).mockRejectedValueOnce(new RequestError("network"));
    await lands(dudaRecords({ n: 3, seq: nextSeq(), versionNo: 2, totalCents: 15_480 }));
    await waitFor(() => expect(loadContentVersions).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("link", { name: /Mercado em Ibiúna.*R\$\s129,68/ })).toBeInTheDocument();

    await act(() => loadGroup(GROUP));

    expect(await screen.findByRole("link", { name: /Mercado em Ibiúna.*R\$\s154,80/ })).toBeInTheDocument();
  });

  it("keeps the last of two edits when the answer about the first one arrives late", async () => {
    await openWholeList();
    const late = Promise.withResolvers<CachedContent[]>();
    vi.mocked(loadContentVersions).mockReturnValueOnce(late.promise);
    await lands(dudaRecords({ n: 3, seq: nextSeq(), versionNo: 2, totalCents: 15_480 }));
    await waitFor(() => expect(loadContentVersions).toHaveBeenCalledTimes(1));
    await lands(dudaRecords({ n: 3, seq: nextSeq(), versionNo: 3, totalCents: 16_296 }));
    expect(await screen.findByRole("link", { name: /Mercado em Ibiúna.*R\$\s162,96/ })).toBeInTheDocument();

    await act(async () => {
      late.resolve([{ groupId: GROUP, expenseId: MARKET, versionNo: 2, content: content("Mercado em Ibiúna") }]);
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, 20);
      await promise;
    });

    expect(
      screen.getByRole("link", { name: /Mercado em Ibiúna.*R\$\s162,96.*sua parte\s*R\$\s81,48/ }),
    ).toBeInTheDocument();
  });

  it("shows the new amount when the edit lands while its page is loading", async () => {
    render(<GroupExpensesSection groupId={GROUP} members={[]} />);
    const page = Promise.withResolvers<void>();
    vi.mocked(readCachedContents).mockImplementationOnce(async (expenseIds) => {
      await page.promise;
      return keptContents(expenseIds);
    });
    await userEvent.click(screen.getByRole("button", { name: "Carregar mais" }));
    await lands(dudaRecords({ n: 3, seq: nextSeq(), versionNo: 2, totalCents: 15_480 }));

    await act(async () => page.resolve());

    expect(
      await screen.findByRole("link", { name: /Mercado em Ibiúna.*R\$\s154,80.*sua parte\s*R\$\s77,40/ }),
    ).toBeInTheDocument();
  });

  it("still opens when the edit lands while its details are loading", async () => {
    await openWholeList();
    const history = Promise.withResolvers<ExpenseHistory>();
    vi.mocked(loadExpenseHistory).mockReturnValueOnce(history.promise);
    const opening = loadExpense(MARKET);
    await waitFor(() => expect(loadExpenseHistory).toHaveBeenCalledTimes(1));
    const [, , recorded] = facts;
    await lands(dudaRecords({ n: 3, seq: nextSeq(), versionNo: 2, totalCents: 15_480 }));
    expect(await screen.findByRole("link", { name: /Mercado em Ibiúna.*R\$\s154,80/ })).toBeInTheDocument();

    if (recorded.kind !== "expense_version") throw new Error("The third bill is an expense");
    await act(async () => {
      history.resolve({
        versions: [recorded],
        contents: new Map([[1, content("Mercado em Ibiúna")]]),
        contentHashes: new Map(),
        chainValid: true,
      });
      await opening;
    });

    expect(useAppStore.getState().expenseDetails[MARKET]?.current.title).toBe("Mercado em Ibiúna");
    expect(screen.getByRole("link", { name: /Mercado em Ibiúna.*R\$\s154,80/ })).toBeInTheDocument();
  });

  it("says it was deleted when someone else deletes it", async () => {
    await openWholeList();
    expect(screen.queryByText("Conta excluída")).not.toBeInTheDocument();

    await lands({ ...dudaRecords({ n: 2, seq: nextSeq(), versionNo: 2, totalCents: 2_004 }), lifecycle: "deleted" });

    expect(await screen.findByRole("link", { name: /Lenha do sítio.*Conta excluída/ })).toBeInTheDocument();
  });

  it("shows the viewer's part once they claim the guest in it", async () => {
    await openWholeList();
    expect(screen.getByRole("link", { name: /Passeio de barco.*você não entrou/ })).toBeInTheDocument();

    await lands({ kind: "guest_claim", seq: nextSeq(), groupId: GROUP, guestId: GUEST, userId: ME_ID, createdAt: AT });

    expect(await screen.findByRole("link", { name: /Passeio de barco.*sua parte\s*R\$\s45,00/ })).toBeInTheDocument();
  });
});
