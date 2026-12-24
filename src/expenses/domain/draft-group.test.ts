import { describe, expect, it } from "vitest";
import { decideExpenseGroup, effectiveGroupSelection } from "./draft-group";

const pair = {
  selection: null,
  dmForced: false,
  otherUserIds: ["user-bob"],
  hasGuests: false,
  createGroupEnabled: true,
  createGroupName: "",
  defaultGroupName: "Jantar",
};

describe("decideExpenseGroup", () => {
  it("uses the direct conversation with the one other person when nothing is picked", () => {
    expect(decideExpenseGroup(pair)).toEqual({ kind: "dm", otherUserId: "user-bob" });
  });

  it("keeps a direct conversation pick while the bill is still a pair", () => {
    expect(decideExpenseGroup({ ...pair, selection: "dm" })).toEqual({ kind: "dm", otherUserId: "user-bob" });
  });

  it("creates the group for a direct conversation pick once a second person joins", () => {
    expect(decideExpenseGroup({ ...pair, selection: "dm", otherUserIds: ["user-bob", "user-carlos"] })).toEqual({
      kind: "create",
      name: "Jantar",
      memberIds: ["user-bob", "user-carlos"],
    });
  });

  it("creates the group for a direct conversation pick once a guest joins", () => {
    expect(decideExpenseGroup({ ...pair, selection: "dm", hasGuests: true })).toEqual({
      kind: "create",
      name: "Jantar",
      memberIds: ["user-bob"],
    });
  });

  it("refuses a stale direct conversation pick when group creation is off", () => {
    expect(
      decideExpenseGroup({
        ...pair,
        selection: "dm",
        otherUserIds: ["user-bob", "user-carlos"],
        createGroupEnabled: false,
      }),
    ).toEqual({ kind: "invalid", message: "Sem grupo escolhido e sem grupo novo marcado." });
  });

  it("refuses a forced direct conversation when the bill has more than one other person", () => {
    expect(
      decideExpenseGroup({ ...pair, selection: "dm", dmForced: true, otherUserIds: ["user-bob", "user-carlos"] }),
    ).toEqual({ kind: "invalid", message: "Conversa direta exige uma pessoa registrada." });
  });

  it("keeps a forced direct conversation for a pair", () => {
    expect(decideExpenseGroup({ ...pair, selection: "dm", dmForced: true })).toEqual({
      kind: "dm",
      otherUserId: "user-bob",
    });
  });

  it("prefers a picked existing group over the people in the bill", () => {
    expect(decideExpenseGroup({ ...pair, selection: "group-praia", otherUserIds: ["user-bob", "user-carlos"] })).toEqual({
      kind: "existing",
      groupId: "group-praia",
    });
  });
});

describe("effectiveGroupSelection", () => {
  it("drops a direct conversation pick once a second person joins", () => {
    expect(
      effectiveGroupSelection({
        selection: "dm",
        dmForced: false,
        otherUserIds: ["user-bob", "user-carlos"],
        hasGuests: false,
      }),
    ).toBeNull();
  });

  it("drops a direct conversation pick once a guest joins", () => {
    expect(
      effectiveGroupSelection({ selection: "dm", dmForced: false, otherUserIds: ["user-bob"], hasGuests: true }),
    ).toBeNull();
  });

  it("keeps a direct conversation pick for a pair", () => {
    expect(
      effectiveGroupSelection({ selection: "dm", dmForced: false, otherUserIds: ["user-bob"], hasGuests: false }),
    ).toBe("dm");
  });

  it("keeps a forced direct conversation whatever the people are", () => {
    expect(
      effectiveGroupSelection({
        selection: "dm",
        dmForced: true,
        otherUserIds: ["user-bob", "user-carlos"],
        hasGuests: false,
      }),
    ).toBe("dm");
  });
});
