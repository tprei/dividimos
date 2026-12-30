import { AT, EXPENSE, GROUP, ledgerOf, resetLedgerRefreshTest } from "@/test/encrypted-ledger-refresh-test-support";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "@/store/app-store";
import { expensePageReadKey } from "@/store/read-keys";
import { RequestError } from "@/shared/kernel/request-error";
import type { CachedGroupLedger } from "@/ledger/domain/fold";
import { loadMoreExpenses } from "./load-expenses";
import { loadLedger } from "@/ledger/application/load-ledger";
beforeEach(resetLedgerRefreshTest);

describe("expense pages", () => {
  const cursor = { createdAt: AT, id: EXPENSE };
  const list = { ids: [EXPENSE], cursor, complete: false, total: null };

  it("keeps the cursor and rows when an older page fails", async () => {
    useAppStore.setState({ expenseLists: { [GROUP]: list } });
    vi.mocked(loadLedger).mockRejectedValueOnce(new RequestError("network"));

    await expect(loadMoreExpenses(GROUP)).rejects.toBeInstanceOf(RequestError);

    expect(useAppStore.getState().expenseLists[GROUP]).toEqual(list);
    expect(useAppStore.getState().reads[expensePageReadKey(GROUP)]).toEqual({ status: "error", code: "network" });
  });

  it("does not ask again for a page already loading", async () => {
    useAppStore.setState({ expenseLists: { [GROUP]: list } });
    const pending = Promise.withResolvers<CachedGroupLedger>();
    vi.mocked(loadLedger).mockReturnValueOnce(pending.promise);

    const first = loadMoreExpenses(GROUP);
    await vi.waitFor(() => expect(loadLedger).toHaveBeenCalledTimes(1));
    await loadMoreExpenses(GROUP);
    expect(loadLedger).toHaveBeenCalledTimes(1);

    pending.resolve(ledgerOf(GROUP));
    await first;
  });

  it("leaves out a page that starts below a list replaced while it loaded", async () => {
    useAppStore.setState({ expenseLists: { [GROUP]: list } });
    const pending = Promise.withResolvers<CachedGroupLedger>();
    vi.mocked(loadLedger).mockReturnValueOnce(pending.promise);

    const page = loadMoreExpenses(GROUP);
    await vi.waitFor(() => expect(loadLedger).toHaveBeenCalledTimes(1));
    const newer = "c0000000-0000-4000-8000-000000000099";
    const replaced = {
      ids: [newer],
      cursor: { createdAt: "2027-01-01T00:00:00.000Z", id: newer },
      complete: false,
      total: null,
    };
    useAppStore.setState({ expenseLists: { [GROUP]: replaced } });
    pending.resolve(ledgerOf(GROUP));
    await page;

    expect(useAppStore.getState().expenseLists[GROUP]).toEqual(replaced);
    expect(useAppStore.getState().reads[expensePageReadKey(GROUP)]).toEqual({ status: "ready" });
  });
});
