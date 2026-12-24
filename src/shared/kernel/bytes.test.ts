import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  concatBytes,
  encodeFields,
  equalBytes,
  fromBase64Url,
  fromPgBytea,
  fromUtf8,
  toBase64Url,
  toHex,
  toPgBytea,
  utf8,
} from "./bytes";
import { CryptoError } from "./crypto-error";
import { propertyConfig } from "@/test/property";

function hexBytes(hex: string): Uint8Array {
  return fromPgBytea(`\\x${hex}`);
}

function expectMalformed(run: () => unknown): void {
  try {
    run();
  } catch (error) {
    if (!(error instanceof CryptoError)) throw error;
    expect(error.code).toBe("malformed");
    return;
  }
  expect.unreachable("expected CryptoError malformed");
}

describe("utf8", () => {
  it("encodes and decodes roundtrip including multibyte characters", () => {
    const text = "Olá 💰 divisimos";
    expect(fromUtf8(utf8(text))).toBe(text);
    expect(toHex(utf8("a"))).toBe("61");
    expect(fromUtf8(hexBytes("c3a9"))).toBe("é");
  });

  it("rejects invalid utf-8 as malformed", () => {
    expectMalformed(() => fromUtf8(hexBytes("ff")));
    expectMalformed(() => fromUtf8(hexBytes("61c3")));
  });
});

describe("concatBytes", () => {
  it("concatenates parts and tolerates empty parts", () => {
    expect(concatBytes()).toEqual(new Uint8Array(0));
    expect(concatBytes(new Uint8Array(0))).toEqual(new Uint8Array(0));
    expect(toHex(concatBytes(hexBytes("0001"), new Uint8Array(0), hexBytes("fe")))).toBe("0001fe");
  });
});

describe("equalBytes", () => {
  it("returns true only for identical content and length", () => {
    expect(equalBytes(hexBytes("00ff10"), hexBytes("00ff10"))).toBe(true);
    expect(equalBytes(new Uint8Array(0), new Uint8Array(0))).toBe(true);
    expect(equalBytes(hexBytes("00ff10"), hexBytes("00ff11"))).toBe(false);
    expect(equalBytes(hexBytes("00ff"), hexBytes("00ff00"))).toBe(false);
    expect(equalBytes(hexBytes("00ff00"), hexBytes("00ff"))).toBe(false);
    expect(equalBytes(hexBytes(""), hexBytes("00"))).toBe(false);
  });
});

describe("base64url", () => {
  it("matches RFC 4648 test vectors without padding", () => {
    expect(toBase64Url(new Uint8Array(0))).toBe("");
    expect(toBase64Url(hexBytes("66"))).toBe("Zg");
    expect(toBase64Url(hexBytes("666f"))).toBe("Zm8");
    expect(toBase64Url(hexBytes("666f6f"))).toBe("Zm9v");
    expect(toBase64Url(hexBytes("666f6f626172"))).toBe("Zm9vYmFy");
    expect(toBase64Url(hexBytes("fbff"))).toBe("-_8");
    expect(fromBase64Url("Zg")).toEqual(hexBytes("66"));
    expect(fromBase64Url("Zm9vYmFy")).toEqual(hexBytes("666f6f626172"));
    expect(fromBase64Url("")).toEqual(new Uint8Array(0));
  });

  it("roundtrips arbitrary bytes", () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 512 }), (bytes) => {
        expect(fromBase64Url(toBase64Url(bytes))).toEqual(bytes);
        expect(toBase64Url(bytes)).not.toMatch(/[+/=]/);
      }),
      propertyConfig(100),
    );
  });

  it("rejects malformed input", () => {
    expectMalformed(() => fromBase64Url("+ab/"));
    expectMalformed(() => fromBase64Url("abcde"));
    expectMalformed(() => fromBase64Url("a=b"));
    expectMalformed(() => fromBase64Url("Zg!"));
  });
});

describe("hex and bytea", () => {
  it("encodes lowercase hex and \\x-prefixed bytea", () => {
    expect(toHex(hexBytes("0001feff"))).toBe("0001feff");
    expect(toHex(new Uint8Array(0))).toBe("");
    expect(toPgBytea(hexBytes("0001feff"))).toBe("\\x0001feff");
    expect(toPgBytea(new Uint8Array(0))).toBe("\\x");
  });

  it("roundtrips bytea and accepts uppercase hex", () => {
    expect(fromPgBytea("\\x0001FEFF")).toEqual(hexBytes("0001feff"));
    expect(fromPgBytea("\\x")).toEqual(new Uint8Array(0));
  });

  it("rejects non-bytea text", () => {
    expectMalformed(() => fromPgBytea("0001feff"));
    expectMalformed(() => fromPgBytea("0x0001"));
    expectMalformed(() => fromPgBytea("\\x0"));
    expectMalformed(() => fromPgBytea("\\xzz"));
    expectMalformed(() => fromPgBytea("\\x0001feff "));
  });
});

describe("encodeFields", () => {
  it("frames label then tag, u32 length, data", () => {
    expect(toHex(encodeFields("l", ["a"]))).toBe("6c" + "01" + "00000001" + "61");
    expect(toHex(encodeFields("x", [1]))).toBe("78" + "02" + "00000008" + "0000000000000001");
    expect(toHex(encodeFields("x", [hexBytes("beef")]))).toBe("78" + "03" + "00000002" + "beef");
  });

  it("encodes boundary integers as u64 big-endian", () => {
    expect(toHex(encodeFields("x", [0]))).toBe("78" + "0200000008" + "0000000000000000");
    expect(toHex(encodeFields("x", [Number.MAX_SAFE_INTEGER]))).toBe(
      "78" + "0200000008001fffffffffffff",
    );
  });

  it("keeps different field splits distinct even when contents concatenate equally", () => {
    const split = encodeFields("x", ["ab", "c"]);
    const merged = encodeFields("x", ["abc"]);
    expect(toHex(split)).not.toBe(toHex(merged));
    expect(encodeFields("x", ["ab", "c"])).not.toEqual(encodeFields("x", ["a", "bc"]));
    expect(encodeFields("x", [utf8("ab"), utf8("c")])).not.toEqual(encodeFields("x", [utf8("a"), utf8("bc")]));
  });

  it("distinguishes string from raw bytes with equal content", () => {
    expect(encodeFields("x", ["ab"])).not.toEqual(encodeFields("x", [utf8("ab")]));
  });

  it("distinguishes labels", () => {
    expect(encodeFields("one", [1])).not.toEqual(encodeFields("two", [1]));
    expect(encodeFields("a", [utf8("b")])).not.toEqual(encodeFields("ab", []));
  });

  it("rejects unsafe or negative integers", () => {
    expectMalformed(() => encodeFields("x", [-1]));
    expectMalformed(() => encodeFields("x", [1.5]));
    expectMalformed(() => encodeFields("x", [Number.MAX_SAFE_INTEGER + 1]));
    expectMalformed(() => encodeFields("x", [Number.NaN]));
    expectMalformed(() => encodeFields("x", [Number.POSITIVE_INFINITY]));
  });

  it("rejects labels outside the lowercase hyphenated vocabulary", () => {
    expectMalformed(() => encodeFields("", []));
    expectMalformed(() => encodeFields("Bad", []));
    expectMalformed(() => encodeFields("a--b", []));
    expectMalformed(() => encodeFields("-a", []));
    expectMalformed(() => encodeFields("a-", []));
    expectMalformed(() => encodeFields("a b", []));
    expectMalformed(() => encodeFields("chave🔑", []));
  });
});
