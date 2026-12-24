import { beforeEach, describe, expect, it } from "vitest";
import type { Person } from "@/people/domain/person";
import { dmSnapshot, dmSnapshotWith, me, member, namedMember, snapshot } from "@/test/store-fixtures";
import { useAppStore } from "../../store/app-store";
import { rankKnownPeople, selectKnownUser, sharedGroupsWith } from "@/groups/application/known-people";

beforeEach(() => {
  useAppStore.getState().reset();
});

describe("selectKnownUser", () => {
  it("prefers the current member profile over a former-member copy", () => {
    const currentProfile: Person = { id: "user-2", handle: "bob", name: "Bob Atual", avatarUrl: null, isBot: false };
    const formerCopy: Person = { id: "user-2", handle: "bob", name: "Bob Antigo", avatarUrl: null, isBot: false };
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", { members: [member(me.id, "accepted")], formerGuests: [], formerMembers: [formerCopy] }),
        g2: snapshot("g2", {
          members: [member(me.id, "accepted"), { ...member("user-2", "accepted"), user: currentProfile }],
        }),
      },
      groupOrder: ["g1", "g2"],
    });

    expect(selectKnownUser(useAppStore.getState(), "user-2")).toBe(currentProfile);
  });

  it("resolves a DM counterparty missing from the member rows", () => {
    const counterparty: Person = { id: "user-2", handle: "bob", name: "Bob", avatarUrl: null, isBot: false };
    useAppStore.setState({
      me,
      groups: {
        dm1: { ...dmSnapshot("dm1"), dmCounterparty: counterparty, members: [member(me.id, "accepted")] },
      },
      groupOrder: ["dm1"],
    });

    expect(selectKnownUser(useAppStore.getState(), "user-2")).toBe(counterparty);
  });

  it("falls back to blockedUsers when no group knows the user", () => {
    const blockedProfile: Person = { id: "user-9", handle: "mala", name: "Mala", avatarUrl: null, isBot: false };
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", { members: [member(me.id, "accepted")] }) },
      groupOrder: ["g1"],
      blockedUsers: [blockedProfile],
    });

    expect(selectKnownUser(useAppStore.getState(), "user-9")).toBe(blockedProfile);
  });

  it("finds someone who settled up and left", () => {
    const caio: Person = { id: "user-3", handle: "caio", name: "Caio", avatarUrl: null, isBot: false };
    useAppStore.setState({
      me,
      groups: { g1: snapshot("g1", { members: [member(me.id, "accepted")], formerMembers: [], departedMembers: [caio] }) },
      groupOrder: ["g1"],
    });

    expect(selectKnownUser(useAppStore.getState(), "user-3")).toEqual(caio);
  });

  it("returns null for an unknown user", () => {
    useAppStore.setState({
      me,
      groups: {
        g1: snapshot("g1", {
          members: [member(me.id, "accepted")],
          formerGuests: [],
          formerMembers: [member("user-3", "accepted").user],
        }),
      },
      groupOrder: ["g1"],
    });

    expect(selectKnownUser(useAppStore.getState(), "stranger")).toBeNull();
  });
});

describe("sharedGroupsWith", () => {
  it("keeps kind-group snapshots where both are accepted, in groupOrder order", () => {
    const groups = {
      g1: snapshot("g1", { members: [member(me.id, "accepted"), member("user-2", "accepted")] }),
      g2: snapshot("g2", { members: [member(me.id, "accepted"), member("user-2", "invited", me.id)] }),
      g3: snapshot("g3", { members: [member(me.id, "accepted"), member("user-2", "accepted")] }),
      g4: snapshot("g4", { members: [member(me.id, "accepted")] }),
      dm1: dmSnapshot("dm1"),
    };
    useAppStore.setState({ me, groups, groupOrder: ["g3", "dm1", "g1", "g2", "g4"] });

    const state = useAppStore.getState();
    expect(sharedGroupsWith(state.groups, state.groupOrder, me.id, "user-2").map((s) => s.group.id)).toEqual(["g3", "g1"]);
  });

  it("returns nothing when the other user shares no accepted group", () => {
    const groups = { g1: snapshot("g1", { members: [member(me.id, "accepted")] }) };
    useAppStore.setState({ me, groups, groupOrder: ["g1"] });

    const state = useAppStore.getState();
    expect(sharedGroupsWith(state.groups, state.groupOrder, me.id, "user-2")).toEqual([]);
  });
});

describe("rankKnownPeople", () => {
  it("excludes the viewer, blocked users and invited group members", () => {
    const groups = {
      g1: snapshot("g1", {
        members: [
          member(me.id, "accepted"),
          member("user-2", "accepted"),
          member("user-3", "invited", me.id),
        ],
      }),
      g2: snapshot("g2", { members: [member(me.id, "accepted"), member("user-4", "accepted")] }),
    };
    useAppStore.setState({
      me,
      groups,
      groupOrder: ["g1", "g2"],
      blockedUsers: [member("user-4", "accepted").user],
    });

    const state = useAppStore.getState();
    expect(
      rankKnownPeople(state.groups, state.groupOrder, me.id, state.blockedUsers).map((p) => p.id),
    ).toEqual(["user-2"]);
  });

  it("includes a DM counterparty regardless of member status, falling back to dmCounterparty", () => {
    const groups = {
      dm1: dmSnapshotWith("dm1", [member(me.id, "accepted"), member("user-2", "invited", me.id)]),
      dm2: snapshot("dm2", {
        group: {
          id: "dm2",
          kind: "dm",
          name: "",
          creatorId: me.id,
          dmUserA: me.id,
          dmUserB: "user-5",
          ledgerVersion: 1,
          createdAt: "2026-01-01T00:00:00Z",
        },
        members: [member(me.id, "accepted")],
        dmState: "normal",
        dmCounterparty: namedMember("user-5", "invited", me.id).user,
      }),
    };
    useAppStore.setState({ me, groups, groupOrder: ["dm1", "dm2"] });

    const state = useAppStore.getState();
    expect(
      rankKnownPeople(state.groups, state.groupOrder, me.id, state.blockedUsers).map((p) => p.id),
    ).toEqual(["user-2", "user-5"]);
  });

  it("skips snapshots where the viewer is only invited", () => {
    const groups = {
      g1: snapshot("g1", {
        members: [member(me.id, "invited", "user-2"), member("user-3", "accepted")],
      }),
      g2: snapshot("g2", { members: [member(me.id, "accepted"), member("user-2", "accepted")] }),
    };
    useAppStore.setState({ me, groups, groupOrder: ["g1", "g2"] });

    const state = useAppStore.getState();
    expect(
      rankKnownPeople(state.groups, state.groupOrder, me.id, state.blockedUsers).map((p) => p.id),
    ).toEqual(["user-2"]);
  });

  it("orders by most recent snapshot first, then pt-BR name within one snapshot", () => {
    const groups = {
      g1: snapshot("g1", {
        members: [
          member(me.id, "accepted"),
          namedMember("user-3", "accepted", "Zeca"),
          namedMember("user-4", "accepted", "Áquila"),
        ],
      }),
      g2: snapshot("g2", { members: [member(me.id, "accepted"), member("user-2", "accepted")] }),
    };
    useAppStore.setState({ me, groups, groupOrder: ["g2", "g1"] });

    const state = useAppStore.getState();
    expect(
      rankKnownPeople(state.groups, state.groupOrder, me.id, state.blockedUsers).map((p) => p.id),
    ).toEqual(["user-2", "user-4", "user-3"]);
  });

  it("counts shared snapshots within a first-seen snapshot, once per person, with the most recent profile", () => {
    const groups = {
      g1: snapshot("g1", {
        members: [member(me.id, "accepted"), namedMember("user-2", "accepted", "Dandara Nóbrega")],
      }),
      g2: snapshot("g2", {
        members: [
          member(me.id, "accepted"),
          member("user-2", "accepted"),
          member("user-3", "accepted"),
        ],
      }),
    };
    useAppStore.setState({ me, groups, groupOrder: ["g2", "g1"] });

    const state = useAppStore.getState();
    const ranked = rankKnownPeople(state.groups, state.groupOrder, me.id, state.blockedUsers);
    expect(ranked.map((p) => p.id)).toEqual(["user-2", "user-3"]);
    expect(ranked[0]).toEqual(member("user-2", "accepted").user);
  });
});
