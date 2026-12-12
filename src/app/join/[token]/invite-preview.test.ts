import { describe, expect, it } from "vitest";
import { parseInvitePreview } from "./invite-preview";

const ready = {
  memberCount: 3,
  creatorName: "Ana",
  valid: true,
  groupId: "g-1",
  currentEpoch: 1,
  sealedKeyring: "\\x01",
  profilePreview: { epoch: 1, revision: 2, ct: "\\x0102" },
};

describe("parseInvitePreview", () => {
  it("keeps a ready preview with its sealed profile", () => {
    expect(parseInvitePreview(ready)).toEqual(ready);
  });

  it("treats a valid preview without a well-formed profile as invalid", () => {
    expect(parseInvitePreview({ ...ready, profilePreview: null })?.valid).toBe(false);
    expect(parseInvitePreview({ ...ready, profilePreview: { ...ready.profilePreview, epoch: 0 } })?.valid).toBe(false);
  });

  it("returns null for values that are not objects", () => {
    expect(parseInvitePreview(null)).toBeNull();
    expect(parseInvitePreview("x")).toBeNull();
  });

  it("treats a non-boolean valid flag as invalid", () => {
    expect(parseInvitePreview({ valid: "yes" })?.valid).toBe(false);
  });
});
