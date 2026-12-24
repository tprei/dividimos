import { beforeEach, describe, expect, it } from "vitest";
import { balance, me, snapshot } from "@/test/store-fixtures";
import { useAppStore } from "../../store/app-store";
import { selectTransfers } from "@/groups/application/group-transfers";

beforeEach(() => {
  useAppStore.getState().reset();
});

describe("selectTransfers", () => {
  it("minimizes balances into transfers", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", { balances: [balance("user-1", -500), balance("user-2", 500)] }) },
      groupOrder: ["g1"],
    });
    expect(selectTransfers(useAppStore.getState(), "g1")).toEqual([
      { fromKind: "user", fromId: "user-1", toId: "user-2", amountCents: 500 },
    ]);
  });

  it("returns the same array identity while ledgerVersion and balances identity are unchanged", () => {
    const snapshotA = snapshot("g1", { balances: [balance("user-1", -500), balance("user-2", 500)] });
    useAppStore.setState({ me, groups: { g1: snapshotA }, groupOrder: ["g1"] });

    const first = selectTransfers(useAppStore.getState(), "g1");
    const second = selectTransfers(useAppStore.getState(), "g1");

    expect(second).toBe(first);
  });

  it("recomputes when the balances array identity changes without a ledgerVersion bump", () => {
    const balances = [balance("user-1", -500), balance("user-2", 500)];
    useAppStore.setState({ me, groups: { g1: snapshot("g1", { balances }) }, groupOrder: ["g1"] });
    const before = selectTransfers(useAppStore.getState(), "g1");

    useAppStore.setState({
      groups: { g1: snapshot("g1", { balances: [...balances, balance("user-3", 0)] }) },
    });
    const after = selectTransfers(useAppStore.getState(), "g1");

    expect(after).not.toBe(before);
    expect(after).toEqual(before);
  });
});
