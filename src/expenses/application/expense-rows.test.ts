import { beforeEach, describe, expect, it } from "vitest";
import { makeExpenseDetail } from "@/test/fixtures";
import { balance, dmSnapshot, me, member, readyReads, snapshot, summary } from "@/test/store-fixtures";
import { useAppStore } from "../../store/app-store";
import {
  selectHomeRecentBills,
  selectRecentExpenses,
  selectExpenseList,
  selectMyExpenseRows,
  selectRecordedExpenseDetail,
} from "@/expenses/application/expense-rows";

beforeEach(() => {
  useAppStore.getState().reset();
});

describe("selectExpenseList", () => {
  it("maps ids to summaries in list order, skipping missing ones", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1") },
      expenses: { e1: summary("e1", "g1"), e3: summary("e3", "g1") },
      expenseLists: { g1: { ids: ["e1", "e2", "e3"], cursor: null, complete: false, total: null } },
    });

    expect(selectExpenseList(useAppStore.getState(), "g1").map((row) => row.id)).toEqual(["e1", "e3"]);
  });
});

describe("selectMyExpenseRows", () => {
  it("maps history ids to rows in server order, naming a DM by the counterparty", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1"), dm1: dmSnapshot("dm1") },
      expenses: { e1: summary("e1", "g1"), e2: summary("e2", "dm1") },
      myExpenses: {
        ids: ["e1", "e2"],
        cursor: { createdAt: "2026-01-01T00:00:00Z", id: "e2" },
        complete: false,
        total: 2,
      },
    });

    const rows = selectMyExpenseRows(useAppStore.getState());

    expect(rows.map((row) => row.id)).toEqual(["e1", "e2"]);
    expect(rows[0]?.groupName).toBe("Group g1");
    expect(rows[1]?.groupName).toBe("User user-2");
    expect(rows[0]?.deleted).toBe(false);
  });

  it("keeps the previous array when an unrelated group is patched", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1"), g2: snapshot("g2") },
      expenses: { e1: summary("e1", "g1") },
      myExpenses: { ids: ["e1"], cursor: null, complete: true, total: 1 },
    });
    const before = selectMyExpenseRows(useAppStore.getState());

    // What applyLedgerProjection produces for a refresh of g2: a new record, a new g2
    // snapshot, and a reordered groupOrder. Nothing g1's rows render changed.
    useAppStore.setState({
      groups: {
        g2: { ...snapshot("g2"), lastActivityAt: "2026-02-02T00:00:00Z" },
        g1: useAppStore.getState().groups.g1,
      },
      groupOrder: ["g2", "g1"],
    });

    expect(selectMyExpenseRows(useAppStore.getState())).toBe(before);
  });

  it("recomputes a row when its own expense or group changes", () => {
    const original = snapshot("g1");
    useAppStore.setState({
      me,
      groups: { g1: original },
      expenses: { e1: summary("e1", "g1") },
      myExpenses: { ids: ["e1"], cursor: null, complete: true, total: 1 },
    });
    const before = selectMyExpenseRows(useAppStore.getState());

    useAppStore.setState({
      groups: { g1: { ...original, group: { ...original.group, name: "Renamed" } } },
    });
    const renamed = selectMyExpenseRows(useAppStore.getState());
    expect(renamed).not.toBe(before);
    expect(renamed[0]?.groupName).toBe("Renamed");

    useAppStore.setState({ expenses: { e1: { ...summary("e1", "g1"), title: "Novo título" } } });
    const retitled = selectMyExpenseRows(useAppStore.getState());
    expect(retitled).not.toBe(renamed);
    expect(retitled[0]?.title).toBe("Novo título");
  });

  it("keeps expenses of archived groups and after an unarchive", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1"),
        g2: snapshot("g2", { archivedAt: "2026-01-03T00:00:00Z" }),
      },
      expenses: { e1: summary("e1", "g1"), e2: summary("e2", "g2") },
      myExpenses: { ids: ["e1", "e2"], cursor: null, complete: true, total: 2 },
    });

    expect(selectMyExpenseRows(useAppStore.getState()).map((row) => row.id)).toEqual(["e1", "e2"]);

    useAppStore.setState({
      groups: {
        g1: snapshot("g1"),
        g2: snapshot("g2"),
      },
    });

    expect(selectMyExpenseRows(useAppStore.getState()).map((row) => row.id)).toEqual(["e1", "e2"]);
  });
});

describe("selectHomeRecentBills", () => {
  it("returns the first non-deleted bills with formatted dates and dm names", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1"), dm1: dmSnapshot("dm1") },
      expenses: {
        e1: summary("e1", "g1"),
        e2: summary("e2", "dm1"),
        e3: { ...summary("e3", "g1"), status: "deleted" as const },
      },
      myExpenses: { ids: ["e3", "e1", "e2"], cursor: null, complete: true, total: 3 },
    });

    const bills = selectHomeRecentBills(useAppStore.getState());

    expect(bills.map((bill) => bill.id)).toEqual(["e1", "e2"]);
    expect(bills[0]).toMatchObject({ title: "Expense e1", occurredOn: "01/01/2026", groupName: "Group g1" });
    expect(bills[1]?.groupName).toBe("User user-2");
  });

  it("keeps the array across store writes it does not read", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1") },
      expenses: { e1: summary("e1", "g1") },
      myExpenses: { ids: ["e1"], cursor: null, complete: true, total: 1 },
    });
    const before = selectHomeRecentBills(useAppStore.getState());

    useAppStore.setState({ activityViewedAt: { [me.id]: "2026-02-01T00:00:00Z" } });
    expect(selectHomeRecentBills(useAppStore.getState())).toBe(before);
  });

  it("recomputes when the history or its expenses change", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1") },
      expenses: { e1: summary("e1", "g1") },
      myExpenses: { ids: ["e1"], cursor: null, complete: true, total: 1 },
    });
    const before = selectHomeRecentBills(useAppStore.getState());

    useAppStore.setState({
      expenses: { e1: summary("e1", "g1"), e2: summary("e2", "g1") },
      myExpenses: { ids: ["e2", "e1"], cursor: null, complete: true, total: 2 },
    });
    const after = selectHomeRecentBills(useAppStore.getState());

    expect(after).not.toBe(before);
    expect(after.map((bill) => bill.id)).toEqual(["e2", "e1"]);
  });

  it("skips bills from archived groups, filling from the remaining history", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1"),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          archivedAt: "2026-01-03T00:00:00Z",
        }),
      },
      expenses: { e1: summary("e1", "g2"), e2: summary("e2", "g1") },
      myExpenses: { ids: ["e1", "e2"], cursor: null, complete: true, total: 2 },
      ledgerRead: readyReads("g2"),
    });

    expect(selectHomeRecentBills(useAppStore.getState()).map((bill) => bill.id)).toEqual(["e2"]);
  });

  it("shows bills of an archived group again while its money is loading or unsettled", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1"),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          archivedAt: "2026-01-03T00:00:00Z",
        }),
      },
      expenses: { e1: summary("e1", "g2"), e2: summary("e2", "g1") },
      myExpenses: { ids: ["e1", "e2"], cursor: null, complete: true, total: 2 },
      ledgerRead: readyReads("g2"),
    });
    expect(selectHomeRecentBills(useAppStore.getState()).map((bill) => bill.id)).toEqual(["e2"]);

    useAppStore.setState({ ledgerRead: {} });
    expect(selectHomeRecentBills(useAppStore.getState()).map((bill) => bill.id)).toEqual([
      "e1",
      "e2",
    ]);

    useAppStore.setState({
      groups: {
        g1: snapshot("g1"),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          archivedAt: "2026-01-03T00:00:00Z",
          balances: [balance(me.id, -400)],
        }),
      },
      ledgerRead: readyReads("g2"),
    });
    expect(selectHomeRecentBills(useAppStore.getState()).map((bill) => bill.id)).toEqual([
      "e1",
      "e2",
    ]);
  });
});

describe("selectRecentExpenses", () => {
  it("returns up to the limit of active expenses, skipping deleted ones", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1") },
      expenses: {
        e1: summary("e1", "g1"),
        e2: { ...summary("e2", "g1"), status: "deleted" as const },
        e3: summary("e3", "g1"),
        e4: summary("e4", "g1"),
        e5: summary("e5", "g1"),
      },
      myExpenses: { ids: ["e1", "e2", "e3", "e4", "e5"], cursor: null, complete: true, total: 5 },
    });

    const recent = selectRecentExpenses(useAppStore.getState(), 3);

    expect(recent.map((bill) => bill.title)).toEqual([
      "Expense e1",
      "Expense e3",
      "Expense e4",
    ]);
    expect(recent[0]?.occurredOn).toBe("01/01/2026");
    expect(recent[0]?.groupName).toBe("Group g1");
  });

  it("returns nothing without a viewer", () => {
    useAppStore.setState({
      me: null,
      groups: { g1: snapshot("g1") },
      expenses: { e1: summary("e1", "g1") },
      myExpenses: { ids: ["e1"], cursor: null, complete: true, total: 1 },
    });

    expect(selectRecentExpenses(useAppStore.getState(), 3)).toEqual([]);
  });
});

describe("selectRecordedExpenseDetail", () => {
  const detail = makeExpenseDetail({ expense: { lastRecordedVersionNo: 5 } });

  function healthAt(lastRecordedVersionNo: number) {
    return {
      invalidLatest: false,
      unsupported: false,
      contentInconsistent: false,
      chainValid: true,
      lastRecordedVersionNo,
    };
  }

  it("returns the detail when health records the same version", () => {
    expect(
      selectRecordedExpenseDetail(
        { expenseDetails: { e1: detail }, expenseHealth: { e1: healthAt(5) } },
        "e1",
      ),
    ).toBe(detail);
  });

  it("refuses a detail that health has moved past", () => {
    expect(
      selectRecordedExpenseDetail(
        { expenseDetails: { e1: detail }, expenseHealth: { e1: healthAt(6) } },
        "e1",
      ),
    ).toBeNull();
  });

  it("refuses a detail without a read health or without the detail itself", () => {
    expect(
      selectRecordedExpenseDetail({ expenseDetails: {}, expenseHealth: { e1: healthAt(5) } }, "e1"),
    ).toBeNull();
    expect(
      selectRecordedExpenseDetail({ expenseDetails: { e1: detail }, expenseHealth: {} }, "e1"),
    ).toBeNull();
  });
});
