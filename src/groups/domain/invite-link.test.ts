import { describe, expect, it, vi } from "vitest";
import { PRODUCTION_CLAIM_ORIGIN } from "./claim-link";
import { parseGroupInviteQrCode, parseProfileQrCode } from "./invite-link";

const TOKEN = "a".repeat(32);
const CODE = "Ab3xK9fQ";
const SECRET = "AAECAwQFBgcICQoLDA0ODw";
const production = (path: string) => `${PRODUCTION_CLAIM_ORIGIN}${path}`;

describe("parseGroupInviteQrCode", () => {
  it("reads the code and the secret of a short link", () => {
    expect(parseGroupInviteQrCode(production(`/join/${CODE}#${SECRET}`))).toEqual({ token: CODE, linkKey: SECRET });
    expect(parseGroupInviteQrCode(production(`/join/${CODE}`))).toEqual({ token: CODE, linkKey: null });
  });

  it("accepts a production join URL", () => {
    expect(parseGroupInviteQrCode(production(`/join/${TOKEN}`))).toEqual({ token: TOKEN, linkKey: null });
  });

  it("accepts a loopback join URL outside production", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(parseGroupInviteQrCode(`http://localhost:3000/join/${TOKEN}`)).toEqual({
      token: TOKEN,
      linkKey: null,
    });
    vi.unstubAllEnvs();
  });

  it("reads the link key a keyringed group's invite carries", () => {
    const linkKey = "k".repeat(43);
    expect(parseGroupInviteQrCode(production(`/join/${TOKEN}#${linkKey}`))).toEqual({ token: TOKEN, linkKey });
  });

  it.each([7, 9, 31, 33])("rejects a path of %d characters", (length) => {
    expect(parseGroupInviteQrCode(production(`/join/${"a".repeat(length)}`))).toBeNull();
  });

  it("rejects a foreign origin", () => {
    expect(parseGroupInviteQrCode(`https://evil.example.com/join/${TOKEN}`)).toBeNull();
  });

  it("rejects query strings and malformed fragments", () => {
    expect(parseGroupInviteQrCode(production(`/join/${TOKEN}?x=1`))).toBeNull();
    expect(parseGroupInviteQrCode(production(`/join/${TOKEN}#frag`))).toBeNull();
  });

  it("rejects lookalike paths and whitespace", () => {
    expect(parseGroupInviteQrCode(production(`/joinx/${TOKEN}`))).toBeNull();
    expect(parseGroupInviteQrCode(production(`/join/${TOKEN}/`))).toBeNull();
    expect(parseGroupInviteQrCode(` ${production(`/join/${TOKEN}`)}`)).toBeNull();
  });
});

describe("parseProfileQrCode", () => {
  it("accepts a profile URL and lowercases the handle", () => {
    expect(parseProfileQrCode(production("/u/Fulano"))).toEqual({ handle: "fulano" });
  });

  it("rejects handles that are too short", () => {
    expect(parseProfileQrCode(production("/u/ab"))).toBeNull();
  });

  it("rejects whitespace in the payload", () => {
    expect(parseProfileQrCode(production("/u/nome com espaço"))).toBeNull();
  });

  it("rejects a path-like handle", () => {
    expect(parseProfileQrCode(production("/u/ana/more"))).toBeNull();
  });
});
