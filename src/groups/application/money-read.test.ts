import { beforeEach, describe, expect, it } from "vitest";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import { balance, me, member, READY, readyReads, snapshot } from "@/test/store-fixtures";
import { useAppStore } from "../../store/app-store";
import {
  personMoneyGroupIds,
  selectAggregateMoneyRead,
  selectDisplayedArchivedGroupIds,
  selectPersonMoneyRead,
  selectGroupDisplayedArchived,
  selectLedgerRead,
  selectMoneyPending,
  selectMoneyRead,
} from "@/groups/application/money-read";

beforeEach(() => {
  useAppStore.getState().reset();
});

describe("selectLedgerRead", () => {
  it("reads a group without a finished encrypted read as loading", () => {
    expect(selectLedgerRead(useAppStore.getState(), "g1")).toEqual({ kind: "loading" });
    useAppStore.setState({ ledgerRead: { g1: { kind: "locked", blockedAtSeq: 4 } } });
    expect(selectLedgerRead(useAppStore.getState(), "g1")).toEqual({ kind: "locked", blockedAtSeq: 4 });
  });
});

describe("selectMoneyRead", () => {
  it("is the group's read kind, loading until a read finishes", () => {
    expect(selectMoneyRead(useAppStore.getState(), "g1")).toBe("loading");
    useAppStore.setState({ ledgerRead: { g1: { kind: "error", code: "network" } } });
    expect(selectMoneyRead(useAppStore.getState(), "g1")).toBe("error");
  });

  it("reads a cached paint as loading", () => {
    useAppStore.setState({ ledgerRead: { g1: { kind: "stale", lastSeq: 1 } } });
    expect(selectMoneyRead(useAppStore.getState(), "g1")).toBe("loading");
  });
});

describe("selectMoneyPending", () => {
  it("is true only for a ready read that shows this device's unconfirmed facts", () => {
    useAppStore.setState({ ledgerRead: { g1: { kind: "ready", lastSeq: 1, pending: true } } });
    expect(selectMoneyPending(useAppStore.getState(), "g1")).toBe(true);
    expect(selectMoneyRead(useAppStore.getState(), "g1")).toBe("ready");

    useAppStore.setState({ ledgerRead: { g1: { kind: "ready", lastSeq: 1 } } });
    expect(selectMoneyPending(useAppStore.getState(), "g1")).toBe(false);

    useAppStore.setState({ ledgerRead: { g1: { kind: "stale", lastSeq: 1 } } });
    expect(selectMoneyPending(useAppStore.getState(), "g1")).toBe(false);
  });
});

describe("selectAggregateMoneyRead", () => {
  it("is ready only when every accepted group not displayed as archived is, preferring loading, then error, then locked", () => {
    const accepted = [member(me.id, "accepted")];
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", { members: accepted }),
        g2: snapshot("g2", { members: accepted }),
        g3: snapshot("g3", { members: accepted }),
        archived: snapshot("archived", { members: accepted, archivedAt: "2026-01-03T00:00:00Z" }),
        invited: snapshot("invited", { members: [member(me.id, "invited")] }),
      },
      groupOrder: ["g1", "g2", "g3", "archived", "invited"],
    });
    const aggregateWith = (ledgerRead: Record<string, LedgerReadStatus>) => {
      useAppStore.setState({ ledgerRead });
      return selectAggregateMoneyRead(useAppStore.getState());
    };
    const locked: LedgerReadStatus = { kind: "locked", blockedAtSeq: null };
    const failed: LedgerReadStatus = { kind: "error", code: "network" };

    expect(aggregateWith(readyReads("g1", "g2", "g3", "archived"))).toBe("ready");
    expect(aggregateWith(readyReads("g1", "g2", "g3"))).toBe("loading");
    expect(aggregateWith({ ...readyReads("g1", "g2", "g3"), archived: { kind: "stale", lastSeq: 1 } })).toBe("loading");
    expect(aggregateWith({ g1: READY, g2: locked, g3: READY, archived: READY })).toBe("locked");
    expect(aggregateWith({ g1: READY, g2: READY, g3: READY, archived: locked })).toBe("locked");
    expect(aggregateWith({ g1: locked, g2: failed, g3: READY, archived: READY })).toBe("error");
    expect(aggregateWith({ g1: locked, g2: failed })).toBe("loading");
  });

  it("is loading without the viewer's identity", () => {
    useAppStore.setState({
      me: null,
      groups: { g1: snapshot("g1", { members: [member(me.id, "accepted")] }) },
      groupOrder: ["g1"],
      ledgerRead: readyReads("g1"),
    });
    expect(selectAggregateMoneyRead(useAppStore.getState())).toBe("loading");
  });
});

describe("selectPersonMoneyRead", () => {
  const carol = "user-2";
  const carolUser = member(carol, "accepted").user;
  const withCarol = [member(me.id, "accepted"), member(carol, "accepted")];

  it("holds a person's money until every group they share, former ones included, is ready", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", { members: withCarol }),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          formerMembers: [carolUser],
          archivedAt: "2026-01-03T00:00:00Z",
        }),
      },
      groupOrder: ["g1", "g2"],
      ledgerRead: { g1: READY },
    });
    expect(selectPersonMoneyRead(useAppStore.getState(), carol)).toBe("loading");

    useAppStore.setState({ ledgerRead: readyReads("g1", "g2") });
    expect(selectPersonMoneyRead(useAppStore.getState(), carol)).toBe("ready");
  });

  it("holds a person's money at the locked read of an archived shared group", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", { members: withCarol, archivedAt: "2026-01-03T00:00:00Z" }) },
      groupOrder: ["g1"],
      ledgerRead: { g1: { kind: "locked", blockedAtSeq: null } },
    });
    expect(selectPersonMoneyRead(useAppStore.getState(), carol)).toBe("locked");

    useAppStore.setState({ me: null });
    expect(selectPersonMoneyRead(useAppStore.getState(), carol)).toBe("loading");
  });

  it("lists the groups that carry money with a person: both accepted, or the person left", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", { members: withCarol }),
        g2: snapshot("g2", { members: [member(me.id, "accepted")], formerMembers: [carolUser] }),
        g3: snapshot("g3", { members: [member(me.id, "accepted"), member(carol, "invited")] }),
      },
      groupOrder: ["g1", "g2", "g3"],
    });
    expect(personMoneyGroupIds(useAppStore.getState(), carol)).toEqual(["g1", "g2"]);
  });
});

describe("selectGroupDisplayedArchived", () => {
  const archived = snapshot("g1", {
    members: [member(me.id, "accepted")],
    archivedAt: "2026-01-03T00:00:00Z",
  });

  it("is true only for an archived group the viewer has joined, with money ready and settled", () => {
    useAppStore.setState({ me, ledgerRead: readyReads("g1") });
    expect(selectGroupDisplayedArchived(useAppStore.getState(), archived)).toBe(true);
  });

  it("is false while the money read is missing, locked, or unsettled", () => {
    useAppStore.setState({ me, ledgerRead: {} });
    expect(selectGroupDisplayedArchived(useAppStore.getState(), archived)).toBe(false);

    useAppStore.setState({ ledgerRead: { g1: { kind: "locked", blockedAtSeq: null } } });
    expect(selectGroupDisplayedArchived(useAppStore.getState(), archived)).toBe(false);

    useAppStore.setState({ ledgerRead: readyReads("g1") });
    const unsettled = { ...archived, balances: [balance(me.id, 100)] };
    expect(selectGroupDisplayedArchived(useAppStore.getState(), unsettled)).toBe(false);
  });

  it("is false for an active group, an invitation, or no signed-in viewer", () => {
    useAppStore.setState({ me, ledgerRead: readyReads("g1") });
    const active = { ...archived, archivedAt: null };
    const invited = snapshot("g1", {
      members: [member(me.id, "invited")],
      archivedAt: "2026-01-03T00:00:00Z",
    });
    expect(selectGroupDisplayedArchived(useAppStore.getState(), active)).toBe(false);
    expect(selectGroupDisplayedArchived(useAppStore.getState(), invited)).toBe(false);

    useAppStore.setState({ me: null });
    expect(selectGroupDisplayedArchived(useAppStore.getState(), archived)).toBe(false);
  });

  it("is false while the money read is pending on staged facts", () => {
    useAppStore.setState({ me, ledgerRead: { g1: { kind: "ready", lastSeq: 3, pending: true } } });
    expect(selectGroupDisplayedArchived(useAppStore.getState(), archived)).toBe(false);
  });
});

describe("selectDisplayedArchivedGroupIds", () => {
  it("keeps the same set across a refresh that leaves the displayed ids unchanged", () => {
    const archived = snapshot("g1", {
      members: [member(me.id, "accepted")],
      archivedAt: "2026-01-03T00:00:00Z",
    });
    useAppStore.setState({ me, groups: { g1: archived }, ledgerRead: readyReads("g1") });
    const before = selectDisplayedArchivedGroupIds(useAppStore.getState());
    expect([...before]).toEqual(["g1"]);

    useAppStore.setState({ groups: { g1: { ...archived, unreadCount: 3 } } });
    expect(selectDisplayedArchivedGroupIds(useAppStore.getState())).toBe(before);

    useAppStore.setState({ ledgerRead: {} });
    expect([...selectDisplayedArchivedGroupIds(useAppStore.getState())]).toEqual([]);
  });
});
