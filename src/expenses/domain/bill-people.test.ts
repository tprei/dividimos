import { describe, expect, it } from "vitest";
import { me, namedMember, snapshot } from "@/test/store-fixtures";
import { inviteNote } from "./bill-people";

const bob = namedMember("user-2", "accepted", "Bob Reis");
const carla = namedMember("user-3", "accepted", "Carla Dias");
const LABELS = new Map([
  ["user-2", "Bob"],
  ["user-3", "Carla"],
]);

describe("inviteNote", () => {
  const group = snapshot("g1", { members: [namedMember(me.id, "accepted", me.name), bob] });

  it("names only who is not in the group yet", () => {
    expect(inviteNote(group, [bob.user, carla.user], LABELS)).toBe("Carla vai receber um convite pro grupo.");
    expect(inviteNote(group, [bob.user], LABELS)).toBeNull();
  });

  it("says nothing while there is no group to be invited to", () => {
    expect(inviteNote(null, [bob.user, carla.user], LABELS)).toBeNull();
  });
});
