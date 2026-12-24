import { beforeEach, describe, expect, it } from "vitest";
import { dmSnapshot, me, member, readyReads, snapshot } from "@/test/store-fixtures";
import { useAppStore } from "../../store/app-store";
import {
  groupNameOf,
  selectPendingInvitations,
  selectGroupListSections,
} from "@/groups/application/group-lists";

beforeEach(() => {
  useAppStore.getState().reset();
});

describe("selectGroupListSections", () => {
  it("splits accepted groups by archive state, keeping groupOrder order", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", { members: [member(me.id, "accepted")] }),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          unreadCount: 3,
          archivedAt: "2026-01-03T00:00:00Z",
        }),
        g3: snapshot("g3", {
          members: [member(me.id, "accepted")],
          archivedAt: "2026-01-03T00:00:00Z",
        }),
        g4: snapshot("g4", {
          members: [member(me.id, "accepted")],
          archivedAt: "2026-01-04T00:00:00Z",
          balances: [{ kind: "user", participantId: me.id, netCents: -400 }],
        }),
      },
      ledgerRead: readyReads("g2", "g3", "g4"),
      groupOrder: ["g2", "g1", "g4", "g3"],
    });

    const sections = selectGroupListSections(useAppStore.getState());

    expect(sections.active.map((s) => s.group.id)).toEqual(["g1", "g4"]);
    expect(sections.archived.map((s) => s.group.id)).toEqual(["g2", "g3"]);
    expect(sections.archivedUnreadCount).toBe(1);
  });

  it("applies today's joined rule: only kind group with my accepted membership", () => {
    useAppStore.setState({
      me,
      groups: {
        invited: snapshot("invited", { members: [member(me.id, "invited", "user-2")] }),
        dm: snapshot("dm", {
          members: [member(me.id, "accepted")],
          group: {
            id: "dm",
            kind: "dm",
            name: "",
            creatorId: me.id,
            dmUserA: me.id,
            dmUserB: "user-2",
            ledgerVersion: 1,
            createdAt: "2026-01-01T00:00:00Z",
          },
        }),
      },
      groupOrder: ["invited", "dm"],
    });

    const sections = selectGroupListSections(useAppStore.getState());

    expect(sections.active).toEqual([]);
    expect(sections.archived).toEqual([]);
  });

  it("keeps the sections while groups identity is unchanged", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", { members: [member(me.id, "accepted")] }) },
      groupOrder: ["g1"],
    });
    const before = selectGroupListSections(useAppStore.getState());

    useAppStore.setState({ activityViewedAt: { [me.id]: "2026-02-01T00:00:00Z" } });

    expect(selectGroupListSections(useAppStore.getState())).toBe(before);
  });

  it("keeps an archived group active until its money is read and settled", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", {
          members: [member(me.id, "accepted")],
          archivedAt: "2026-01-03T00:00:00Z",
        }),
      },
      groupOrder: ["g1"],
      ledgerRead: readyReads("g1"),
    });
    const settled = selectGroupListSections(useAppStore.getState());
    expect(settled.archived.map((s) => s.group.id)).toEqual(["g1"]);

    useAppStore.setState({ ledgerRead: {} });
    const loading = selectGroupListSections(useAppStore.getState());
    expect(loading.active.map((s) => s.group.id)).toEqual(["g1"]);
    expect(loading.archived).toEqual([]);
  });
});

describe("selectPendingInvitations", () => {
  it("returns groups where the viewer is invited, in groupOrder order", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", {
          members: [member("user-2", "accepted"), member("user-1", "invited", "user-2")],
        }),
        g2: snapshot("g2", { members: [member("user-2", "accepted")] }),
        g3: snapshot("g3", {
          members: [member("user-1", "invited", "user-2"), member("user-2", "accepted")],
        }),
      },
      groupOrder: ["g1", "g2", "g3"],
    });

    expect(
      selectPendingInvitations(useAppStore.getState()).map((s) => s.group.id),
    ).toEqual(["g1", "g3"]);
  });

  it("includes invited DMs alongside invited groups, in groupOrder order", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", {
          members: [member("user-2", "accepted"), member("user-1", "invited", "user-2")],
        }),
        dm1: snapshot("dm1", {
          members: [member("user-1", "invited", "user-2"), member("user-2", "accepted")],
          group: {
            id: "dm1",
            kind: "dm",
            name: "DM",
            creatorId: "user-2",
            dmUserA: "user-1",
            dmUserB: "user-2",
            ledgerVersion: 1,
            createdAt: "2026-01-01T00:00:00Z",
          },
        }),
        g2: snapshot("g2", { members: [member("user-2", "accepted")] }),
      },
      groupOrder: ["g1", "dm1", "g2"],
    });

    expect(
      selectPendingInvitations(useAppStore.getState()).map((s) => s.group.id),
    ).toEqual(["g1", "dm1"]);
  });

  it("excludes groups where the viewer already accepted", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", {
          members: [member("user-1", "accepted"), member("user-2", "accepted")],
        }),
      },
      groupOrder: ["g1"],
    });

    expect(selectPendingInvitations(useAppStore.getState())).toEqual([]);
  });

  it("returns an empty list when there is no viewer", () => {
    useAppStore.setState({
      me: null,
      groups: { g1: snapshot("g1", { members: [member("user-1", "invited", "user-2")] }) },
      groupOrder: ["g1"],
    });

    expect(selectPendingInvitations(useAppStore.getState())).toEqual([]);
  });

  it("returns the cached array while groups identity is unchanged and recomputes on change", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", { members: [member("user-1", "invited", "user-2")] }) },
      groupOrder: ["g1"],
    });

    const first = selectPendingInvitations(useAppStore.getState());
    expect(selectPendingInvitations(useAppStore.getState())).toBe(first);

    useAppStore.setState({
      groups: {
        g1: snapshot("g1", {
          members: [member("user-1", "accepted"), member("user-2", "accepted")],
        }),
      },
    });

    const second = selectPendingInvitations(useAppStore.getState());
    expect(second).not.toBe(first);
    expect(second).toEqual([]);
  });
});

describe("groupNameOf", () => {
  it("returns an empty string without a snapshot", () => {
    expect(groupNameOf(undefined, me.id)).toBe("");
  });

  it("names a DM by the counterparty and a group by its own name", () => {
    expect(groupNameOf(dmSnapshot("dm1"), me.id)).toBe("User user-2");
    expect(groupNameOf(snapshot("g1"), me.id)).toBe("Group g1");
  });

  it("names a DM by the counterparty projection when the membership is gone", () => {
    const retained = snapshot("dm2", {
      group: {
        id: "dm2",
        kind: "dm",
        name: "",
        creatorId: me.id,
        dmUserA: me.id,
        dmUserB: "user-gone",
        ledgerVersion: 1,
        createdAt: "2026-01-01T00:00:00Z",
      },
      dmState: "normal",
      dmCounterparty: { id: "user-gone", handle: "gone", name: "Conta excluída", avatarUrl: null, isBot: false },
      members: [member(me.id, "accepted")],
    });
    expect(groupNameOf(retained, me.id)).toBe("Conta excluída");
  });
});
