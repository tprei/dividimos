import { describe, expect, it } from "vitest";
import * as z from "zod/mini";
import { decodeWire, rejectAt, WireInt, WireString } from "./wire";

function invalidAt(path: readonly (string | number)[]) {
  return { ok: false, issue: { code: "invalid_wire", path } };
}

describe("decodeWire paths", () => {
  it("reports a missing key at its name", () => {
    expect(decodeWire(z.strictObject({ a: WireString }), {})).toEqual(invalidAt(["a"]));
  });

  it("reports a wrong-typed key at its name", () => {
    expect(decodeWire(z.strictObject({ a: WireString }), { a: 1 })).toEqual(invalidAt(["a"]));
  });

  it("reports the first unknown key", () => {
    expect(decodeWire(z.strictObject({ a: WireString }), { a: "x", y: 1, z: 2 })).toEqual(invalidAt(["y"]));
  });

  it("reports an own __proto__ key as unknown", () => {
    expect(decodeWire(z.strictObject({ a: WireString }), JSON.parse('{"__proto__":1,"a":"x"}'))).toEqual(
      invalidAt(["__proto__"]),
    );
  });

  it("reports a non-object at the base path", () => {
    expect(decodeWire(z.strictObject({ a: WireString }), "x", ["p"])).toEqual(invalidAt(["p"]));
  });

  it("reports an array element by its index", () => {
    expect(decodeWire(z.array(z.strictObject({ a: WireString })), [{ a: 1 }])).toEqual(invalidAt([0, "a"]));
  });

  it("reports a discriminant that matches no variant at kind", () => {
    const Variant = z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("a") }),
      z.strictObject({ kind: z.literal("b") }),
    ]);
    expect(decodeWire(Variant, { kind: "c" })).toEqual(invalidAt(["kind"]));
  });

  it("reports a cross-field refinement at the path it names", () => {
    const Pair = z
      .strictObject({ a: WireString, b: WireString })
      .check(z.refine((value) => value.a === value.b, { path: ["b"] }));
    expect(decodeWire(Pair, { a: "x", b: "y" })).toEqual(invalidAt(["b"]));
  });

  it("reports a rejectAt inside a transform at the path it names", () => {
    const Positive = z.pipe(
      z.strictObject({ epoch: WireInt }),
      z.transform((value, ctx) => (value.epoch > 0 ? value : rejectAt(ctx, ["epoch"]))),
    );
    expect(decodeWire(Positive, { epoch: 0 })).toEqual(invalidAt(["epoch"]));
  });

  it("keeps the base path as a prefix of the field path", () => {
    expect(decodeWire(z.strictObject({ a: WireString }), {}, ["p"])).toEqual(invalidAt(["p", "a"]));
  });
});

describe("WireInt", () => {
  it("accepts integers beyond the safe range", () => {
    expect(decodeWire(WireInt, 2 ** 53 + 2)).toEqual({ ok: true, value: 2 ** 53 + 2 });
  });

  it.each([1.5, Number.NaN, Number.POSITIVE_INFINITY])("rejects %s", (value) => {
    expect(decodeWire(WireInt, value)).toEqual(invalidAt([]));
  });
});

describe("exactOptional fields", () => {
  const Optional = z.strictObject({ a: z.exactOptional(WireString) });

  it("accepts an absent key", () => {
    expect(decodeWire(Optional, {})).toEqual({ ok: true, value: {} });
  });

  it("rejects an explicit undefined", () => {
    expect(decodeWire(Optional, { a: undefined })).toEqual(invalidAt(["a"]));
  });
});
