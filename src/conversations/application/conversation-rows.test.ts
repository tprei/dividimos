import { beforeEach, describe, expect, it } from "vitest";
import { balance, dmSnapshot, me, member, readyReads, snapshot } from "@/test/store-fixtures";
import { useAppStore } from "../../store/app-store";
import {
  selectConversationListSections,
  selectUnreadTotal,
} from "@/conversations/application/conversation-rows";

beforeEach(() => {
  useAppStore.getState().reset();
});

describe("selectUnreadTotal", () => {
  it("sums unreadCount across groups", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", { unreadCount: 2 }), g2: snapshot("g2", { unreadCount: 5 }) },
    });

    expect(selectUnreadTotal(useAppStore.getState())).toBe(7);
  });

  it("skips archived groups", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", { unreadCount: 2 }),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          unreadCount: 5,
          archivedAt: "2026-01-03T00:00:00Z",
        }),
      },
      groupOrder: ["g1", "g2"],
      ledgerRead: readyReads("g2"),
    });

    expect(selectUnreadTotal(useAppStore.getState())).toBe(2);
  });

  it("counts an archived group again until its money is ready and settled", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", { unreadCount: 2 }),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          unreadCount: 5,
          archivedAt: "2026-01-03T00:00:00Z",
        }),
      },
      groupOrder: ["g1", "g2"],
      ledgerRead: readyReads("g2"),
    });
    expect(selectUnreadTotal(useAppStore.getState())).toBe(2);

    useAppStore.setState({ ledgerRead: {} });
    expect(selectUnreadTotal(useAppStore.getState())).toBe(7);

    useAppStore.setState({
      groups: {
        g1: snapshot("g1", { unreadCount: 2 }),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          unreadCount: 5,
          archivedAt: "2026-01-03T00:00:00Z",
          balances: [balance(me.id, -400)],
        }),
      },
      ledgerRead: readyReads("g2"),
    });
    expect(selectUnreadTotal(useAppStore.getState())).toBe(7);
  });

  it("skips groups where the viewer is still invited", () => {
    useAppStore.setState({
      me,
      groups: {
        dm1: snapshot("dm1", {
          group: {
            id: "dm1",
            kind: "dm",
            name: "",
            creatorId: "user-2",
            dmUserA: me.id,
            dmUserB: "user-2",
            ledgerVersion: 1,
            createdAt: "2026-01-01T00:00:00Z",
          },
          members: [member(me.id, "invited", "user-2"), member("user-2", "accepted")],
          unreadCount: 4,
        }),
        g1: snapshot("g1", { members: [member(me.id, "accepted")], unreadCount: 2 }),
      },
      groupOrder: ["dm1", "g1"],
    });

    expect(selectUnreadTotal(useAppStore.getState())).toBe(2);
  });
});

describe("selectConversationListSections", () => {
  it("builds one active row per conversable group in groupOrder order", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", { members: [member(me.id, "accepted")] }),
        dm1: dmSnapshot("dm1"),
      },
      groupOrder: ["dm1", "g1"],
    });

    const { active, archived, archivedUnreadCount } = selectConversationListSections(
      useAppStore.getState(),
    );

    expect(active.map((row) => row.groupId)).toEqual(["dm1", "g1"]);
    expect(active[0]?.kind).toBe("dm");
    expect(active[0]?.title).toBe("User user-2");
    expect(active[1]?.kind).toBe("group");
    expect(active[1]?.title).toBe("Group g1");
    expect(archived).toEqual([]);
    expect(archivedUnreadCount).toBe(0);
  });

  it("moves archived conversations into the archived section with their unread count", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", { members: [member(me.id, "accepted")], unreadCount: 2 }),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted")],
          unreadCount: 5,
          archivedAt: "2026-01-03T00:00:00Z",
        }),
        g3: snapshot("g3", {
          members: [member(me.id, "accepted")],
          archivedAt: "2026-01-03T00:00:00Z",
        }),
        dm1: {
          ...dmSnapshot("dm1"),
          archivedAt: "2026-01-04T00:00:00Z",
          balances: [{ kind: "user", participantId: me.id, netCents: 400 }],
        },
      },
      groupOrder: ["g1", "dm1", "g2", "g3"],
      ledgerRead: readyReads("g2", "g3"),
    });

    const { active, archived, archivedUnreadCount } = selectConversationListSections(
      useAppStore.getState(),
    );

    expect(active.map((row) => row.groupId)).toEqual(["g1", "dm1"]);
    expect(archived.map((row) => row.groupId)).toEqual(["g2", "g3"]);
    expect(archivedUnreadCount).toBe(1);
    expect(active[0]?.archiveAction).toBe("archive");
    expect(active[1]?.archiveAction).toBe("unarchive");
    expect(archived[0]?.archiveAction).toBe("unarchive");
    expect(archived[1]?.archiveAction).toBe("unarchive");
  });

  it("keeps an archived conversation active until its money is read and settled", () => {
    useAppStore.setState({
      me,
      groups: { dm1: { ...dmSnapshot("dm1"), archivedAt: "2026-01-04T00:00:00Z" } },
      groupOrder: ["dm1"],
      ledgerRead: readyReads("dm1"),
    });
    const settled = selectConversationListSections(useAppStore.getState());
    expect(settled.archived.map((row) => row.groupId)).toEqual(["dm1"]);

    useAppStore.setState({ ledgerRead: {} });
    const loading = selectConversationListSections(useAppStore.getState());
    expect(loading.active.map((row) => row.groupId)).toEqual(["dm1"]);
    expect(loading.archived).toEqual([]);
  });

  it("returns no rows without a viewer", () => {
    useAppStore.setState({
      me: null,
      groups: { g1: snapshot("g1") },
      groupOrder: ["g1"],
    });

    expect(selectConversationListSections(useAppStore.getState()).active).toEqual([]);
    expect(selectConversationListSections(useAppStore.getState()).archived).toEqual([]);
  });

  it("keeps the sections when a store write touches no group snapshot", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", { members: [member(me.id, "accepted")] }) },
      groupOrder: ["g1"],
    });
    const before = selectConversationListSections(useAppStore.getState());
    expect(before.active).toHaveLength(1);

    useAppStore.setState({ reads: { charges: { status: "ready" } } });

    expect(selectConversationListSections(useAppStore.getState())).toBe(before);
  });

  it("keeps the arrays when groupOrder is rebuilt with identical snapshots", () => {
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", { members: [member(me.id, "accepted")] }) },
      groupOrder: ["g1"],
    });
    const before = selectConversationListSections(useAppStore.getState());

    const state = useAppStore.getState();
    useAppStore.setState({ groups: { ...state.groups }, groupOrder: ["g1"] });

    expect(selectConversationListSections(useAppStore.getState())).toBe(before);
  });

  it("rebuilds only the changed conversation's row", () => {
    const original = snapshot("g1", { members: [member(me.id, "accepted")] });
    const other = snapshot("g2", { members: [member(me.id, "accepted")] });
    useAppStore.setState({
      me,
      groups: { g1: original, g2: other },
      groupOrder: ["g1", "g2"],
    });
    const before = selectConversationListSections(useAppStore.getState());

    useAppStore.setState({
      groups: {
        g1: { ...original, unreadCount: 7 },
        g2: useAppStore.getState().groups.g2,
      },
    });
    const after = selectConversationListSections(useAppStore.getState());

    expect(after.active).not.toBe(before.active);
    expect(after.active[0]?.unreadCount).toBe(7);
    expect(after.active[1]).toBe(before.active[1]);
  });

  it("leaves a row's net balance unknown until its group's money is ready", () => {
    const dm = { ...dmSnapshot("dm1"), balances: [balance(me.id, -400), balance("user-2", 400)] };
    const other = snapshot("g1", { members: [member(me.id, "accepted")] });
    useAppStore.setState({ me, groups: { dm1: dm, g1: other }, groupOrder: ["dm1", "g1"], ledgerRead: readyReads("g1") });
    const before = selectConversationListSections(useAppStore.getState());
    expect(before.active[0]?.netCents).toBeNull();

    useAppStore.setState({ ledgerRead: readyReads("dm1", "g1") });
    const after = selectConversationListSections(useAppStore.getState());

    expect(after.active[0]?.netCents).toBe(-400);
    expect(after.active[1]).toBe(before.active[1]);
  });
});
