import { describe, expect, it } from "vitest";
import { inviteLinkPath } from "./invite-link-key";
import { parseJoinQrCode } from "./scanned-link";

const TOKEN = "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6";
const CODE = "a1B2c3D4";
const SECRET = "AAECAwQFBgcICQoLDA0ODw";

describe("parseJoinQrCode", () => {
  it("reads the payload the invite modal advertises", () => {
    const path = inviteLinkPath(TOKEN, SECRET);
    expect(`https://www.dividimos.ai${path}`).toHaveLength(61);
    expect(parseJoinQrCode(`https://www.dividimos.ai${path}`)).toEqual({
      token: CODE,
      linkKey: SECRET,
      url: `/join/${CODE}#${SECRET}`,
    });
  });

  it("refuses the two halves of different links", () => {
    expect(parseJoinQrCode(`/join/${CODE}#${"Z".repeat(43)}`)).toBeNull();
    expect(parseJoinQrCode(`/join/${TOKEN}#${SECRET}`)).toBeNull();
  });

  it.each([SECRET.slice(1), `${SECRET}A`, `${SECRET.slice(0, 21)}x`])("refuses %s as a secret", (secret) => {
    expect(parseJoinQrCode(`/join/${CODE}#${secret}`)).toBeNull();
  });

  it("reads a link that lost what comes after the #", () => {
    expect(parseJoinQrCode(`https://www.dividimos.ai/join/${TOKEN}`)).toEqual({
      token: TOKEN,
      linkKey: null,
      url: `/join/${TOKEN}`,
    });
  });

  it("accepts a relative path against the production origin", () => {
    expect(parseJoinQrCode(`/join/${TOKEN}`)?.url).toBe(`/join/${TOKEN}`);
  });

  it("refuses a foreign origin", () => {
    expect(parseJoinQrCode(`https://evil.example.com/join/${TOKEN}`)).toBeNull();
  });

  it("refuses anything that is not exactly one invite token", () => {
    expect(parseJoinQrCode("https://www.dividimos.ai/join/not-a-uuid")).toBeNull();
    expect(parseJoinQrCode(`https://www.dividimos.ai/join/${TOKEN}/extra`)).toBeNull();
    expect(parseJoinQrCode("https://www.dividimos.ai/join")).toBeNull();
    // A claim credential is a different transport and must not resolve here.
    expect(parseJoinQrCode(`https://www.dividimos.ai/claim#gst1_${"a".repeat(43)}`)).toBeNull();
  });

  it("refuses a payload carrying extra data", () => {
    expect(parseJoinQrCode(`https://www.dividimos.ai/join/${TOKEN}?ref=x`)).toBeNull();
    expect(parseJoinQrCode(`https://www.dividimos.ai/join/${TOKEN}#frag`)).toBeNull();
    expect(parseJoinQrCode(` https://www.dividimos.ai/join/${TOKEN}`)).toBeNull();
  });

  it("still reads a link made before the short ones", () => {
    const linkKey = "Z".repeat(43);
    expect(parseJoinQrCode(`https://www.dividimos.ai/join/${TOKEN}#${linkKey}`)).toEqual({
      token: TOKEN,
      linkKey,
      url: `/join/${TOKEN}#${linkKey}`,
    });
  });
});
