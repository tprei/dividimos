import { describe, expect, it } from "vitest";
import { GROUP_PROFILE_CT_MAX_BYTES, INVITE_PROFILE_CT_MAX_BYTES } from "@/groups/infrastructure/group-profile-format";
import { wireMutations } from "@/test/wire-mutations";
import { decodeGroupPhotoCt, decodeGroupProfileWire, decodeInviteProfileWire } from "./group-profile-wire";

const VALID = { epoch: 1, revision: 1, ct: "\\x00" };

function byteaOfBytes(bytes: number): string {
  return `\\x${"00".repeat(bytes)}`;
}

function invalidAt(path: readonly (string | number)[]) {
  return { ok: false, issue: { code: "invalid_wire", path } };
}

describe("decodeGroupProfileWire", () => {
  it("accepts a valid profile", () => {
    expect(decodeGroupProfileWire(VALID)).toEqual({ ok: true, value: VALID });
  });

  it("accepts null", () => {
    expect(decodeGroupProfileWire(null)).toEqual({ ok: true, value: null });
  });

  it.each([0, 2 ** 31])("rejects epoch %s", (epoch) => {
    expect(decodeGroupProfileWire({ ...VALID, epoch })).toEqual(invalidAt(["epoch"]));
  });

  it("rejects revision 0", () => {
    expect(decodeGroupProfileWire({ ...VALID, revision: 0 })).toEqual(invalidAt(["revision"]));
  });

  it("bounds ct to the group profile maximum", () => {
    const atMax = byteaOfBytes(GROUP_PROFILE_CT_MAX_BYTES);
    expect(decodeGroupProfileWire({ ...VALID, ct: atMax })).toEqual({ ok: true, value: { ...VALID, ct: atMax } });
    expect(decodeGroupProfileWire({ ...VALID, ct: byteaOfBytes(GROUP_PROFILE_CT_MAX_BYTES + 1) })).toEqual(
      invalidAt(["ct"]),
    );
  });

  it("bounds ct to the invite maximum for invite previews", () => {
    const atMax = byteaOfBytes(INVITE_PROFILE_CT_MAX_BYTES);
    expect(decodeInviteProfileWire({ ...VALID, ct: atMax })).toEqual({ ok: true, value: { ...VALID, ct: atMax } });
    expect(decodeInviteProfileWire({ ...VALID, ct: byteaOfBytes(INVITE_PROFILE_CT_MAX_BYTES + 1) })).toEqual(
      invalidAt(["ct"]),
    );
  });

  it("accepts only the single-field mutations the schema allows", () => {
    const accepted = wireMutations(VALID)
      .filter((mutation) => decodeGroupProfileWire(mutation.value).ok)
      .map((mutation) => mutation.label);
    expect(accepted).toEqual(["epoch=1", "revision=1", "ct=bytea"]);
  });
});

describe("decodeGroupPhotoCt", () => {
  it("accepts null", () => {
    expect(decodeGroupPhotoCt(null)).toEqual({ ok: true, value: null });
  });
});
