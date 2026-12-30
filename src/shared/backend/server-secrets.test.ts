import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromPgBytea } from "@/shared/kernel/bytes";
import {
  ServerSecretError,
  hashEndpoint,
  openServerSecret,
  sealServerSecret,
  type ServerSecretScope,
} from "./server-secrets";

describe("hashEndpoint", () => {
  it("returns \\x prefixed sha256 hex digest", () => {
    const digest = hashEndpoint("https://push.example.com/sub/123");
    expect(digest).toMatch(/^\\x[0-9a-f]{64}$/);
  });

  it("is deterministic", () => {
    const url = "https://push.example.com/sub/123";
    expect(hashEndpoint(url)).toBe(hashEndpoint(url));
  });
});

const SERVER_ROOT_A = "aa".repeat(32);
const SERVER_ROOT_B = "bb".repeat(32);
const SERVER_USER = "4f9c7a52-2b1e-4c3d-9a11-0e5f6a7b8c9d";
const SERVER_SUBJECT = "001234.abcdef.5678";

function serverKeyset(active: string, keys: Record<string, string>): string {
  return JSON.stringify({ active, keys });
}

function withKeys<T>(raw: string | undefined, run: () => T): T {
  const saved = process.env.SERVER_SECRET_KEYS;
  if (raw === undefined) delete process.env.SERVER_SECRET_KEYS;
  else process.env.SERVER_SECRET_KEYS = raw;
  try {
    return run();
  } finally {
    if (saved === undefined) delete process.env.SERVER_SECRET_KEYS;
    else process.env.SERVER_SECRET_KEYS = saved;
  }
}

function failOf(run: () => unknown): ServerSecretError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ServerSecretError);
    return error as ServerSecretError;
  }
  throw new Error("expected a ServerSecretError");
}

function pushScope(
  patch: Partial<{ userId: string; channel: "web" | "fcm"; endpointDigest: Uint8Array }> = {},
): ServerSecretScope {
  return {
    kind: "push-subscription",
    userId: SERVER_USER,
    channel: "web",
    endpointDigest: fromPgBytea(hashEndpoint("https://push.example.com/sub/abc")),
    ...patch,
  };
}

function appleScope(patch: Partial<{ userId: string; appleSubject: string }> = {}): ServerSecretScope {
  return { kind: "apple-refresh", userId: SERVER_USER, appleSubject: SERVER_SUBJECT, ...patch };
}

describe("server secrets", () => {
  beforeAll(() => {
    process.env.SERVER_SECRET_KEYS = serverKeyset("k1", { k1: SERVER_ROOT_A });
  });

  afterAll(() => {
    delete process.env.SERVER_SECRET_KEYS;
  });

  describe("sealServerSecret / openServerSecret", () => {
    it("round-trips push subscription and Apple refresh secrets", () => {
      const pushWire = sealServerSecret(pushScope(), "pix-key-123");
      expect(pushWire).toMatch(/^v1\.k1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$/);
      expect(openServerSecret(pushScope(), pushWire)).toBe("pix-key-123");
      const appleWire = sealServerSecret(appleScope(), "refresh-token-xyz");
      expect(openServerSecret(appleScope(), appleWire)).toBe("refresh-token-xyz");
    });

    it("uses a fresh random IV each seal", () => {
      expect(sealServerSecret(pushScope(), "same")).not.toBe(sealServerSecret(pushScope(), "same"));
    });

    it("accepts equivalent bytea casing of the endpoint digest", () => {
      const hex = hashEndpoint("https://push.example.com/sub/abc").slice(2);
      const upper = fromPgBytea(`\\x${hex.toUpperCase()}`);
      const wire = sealServerSecret(pushScope({ endpointDigest: upper }), "cased");
      expect(openServerSecret(pushScope(), wire)).toBe("cased");
    });
  });

  describe("rotation", () => {
    const oldKeyset = serverKeyset("k1", { k1: SERVER_ROOT_A });

    it("opens a wire sealed under a previous active key still present in keys", () => {
      const wire = withKeys(oldKeyset, () => sealServerSecret(pushScope(), "rotating"));
      withKeys(serverKeyset("k2", { k1: SERVER_ROOT_A, k2: SERVER_ROOT_B }), () => {
        expect(openServerSecret(pushScope(), wire)).toBe("rotating");
        expect(sealServerSecret(pushScope(), "fresh").startsWith("v1.k2.")).toBe(true);
        expect(openServerSecret(pushScope(), wire)).toBe("rotating");
      });
    });

    it("rejects a wire whose key id now maps to different root bytes", () => {
      const wire = withKeys(oldKeyset, () => sealServerSecret(pushScope(), "rotating"));
      withKeys(serverKeyset("k1", { k1: SERVER_ROOT_B }), () => {
        expect(failOf(() => openServerSecret(pushScope(), wire)).code).toBe("server_secret_invalid");
      });
    });
  });

  describe("scope misbinding", () => {
    it.each([
      [
        "push wire with a swapped user id",
        () => openServerSecret(pushScope({ userId: "other-user" }), sealServerSecret(pushScope(), "bound")),
      ],
      [
        "push wire with a swapped channel",
        () => openServerSecret(pushScope({ channel: "fcm" }), sealServerSecret(pushScope(), "bound")),
      ],
      [
        "push wire with a swapped endpoint digest",
        () =>
          openServerSecret(
            pushScope({ endpointDigest: fromPgBytea(hashEndpoint("https://push.example.com/sub/other")) }),
            sealServerSecret(pushScope(), "bound"),
          ),
      ],
      [
        "push wire opened as apple-refresh",
        () => openServerSecret(appleScope(), sealServerSecret(pushScope(), "bound")),
      ],
      [
        "apple wire with a swapped subject",
        () => openServerSecret(appleScope({ appleSubject: "other-subject" }), sealServerSecret(appleScope(), "bound")),
      ],
      [
        "apple wire with a swapped user id",
        () => openServerSecret(appleScope({ userId: "other-user" }), sealServerSecret(appleScope(), "bound")),
      ],
      [
        "apple wire opened as push-subscription",
        () => openServerSecret(pushScope(), sealServerSecret(appleScope(), "bound")),
      ],
    ])("rejects %s", (_name, run) => {
      expect(failOf(run).code).toBe("server_secret_invalid");
    });
  });

  describe("wire caps", () => {
    it("seals an apple credential under the 2048 cap", () => {
      expect(sealServerSecret(appleScope(), "a".repeat(1400)).length).toBeLessThanOrEqual(2048);
    });

    it("rejects an apple credential over the 2048 cap", () => {
      expect(failOf(() => sealServerSecret(appleScope(), "a".repeat(1700))).code).toBe("server_secret_invalid");
    });

    it("seals a push secret under the 16384 cap", () => {
      expect(sealServerSecret(pushScope(), "a".repeat(12000)).length).toBeLessThanOrEqual(16384);
    });

    it("rejects a push secret over the 16384 cap", () => {
      expect(failOf(() => sealServerSecret(pushScope(), "a".repeat(12500))).code).toBe("server_secret_invalid");
    });

    it("rejects an over-cap wire before opening", () => {
      const wire = sealServerSecret(pushScope(), "a".repeat(12000));
      expect(failOf(() => openServerSecret(pushScope(), `${wire}${"A".repeat(400)}`)).code).toBe(
        "server_secret_invalid",
      );
    });
  });

  describe("malformed wires", () => {
    const iv = "AAAAAAAAAAAAAAAA";
    it.each([
      ["empty wire", ""],
      ["plain text wire", "not-a-wire"],
      ["truncated version", "v1"],
      ["missing segments", `v1.k1.${iv}`],
      ["extra segment", `v1.k1.${iv}.AAAA.`],
      ["unknown version", `v2.k1.${iv}.AAAA`],
      ["uppercase kid", `v1.K1.${iv}.AAAA`],
      ["overlong kid", `v1.k11111111111111111.${iv}.AAAA`],
      ["punctuation kid", `v1.k;1.${iv}.AAAA`],
      ["short iv", `v1.k1.${"A".repeat(15)}.AAAA`],
      ["padded iv", `v1.k1.${iv}==.AAAA`],
      ["non-base64url iv", `v1.k1.${iv.slice(0, 15)}+.AAAA`],
      ["short ciphertext", `v1.k1.${iv}.AAAA`],
    ])("rejects %s", (_name, wire) => {
      expect(failOf(() => openServerSecret(pushScope(), wire)).code).toBe("server_secret_invalid");
    });

    it("rejects an unknown key id as unavailable", () => {
      const parts = sealServerSecret(pushScope(), "bound").split(".");
      const wire = [parts[0], "ghost", parts[2], parts[3]].join(".");
      expect(failOf(() => openServerSecret(pushScope(), wire)).code).toBe("server_secret_key_unavailable");
    });

    it("rejects tampered ciphertext after canonical parsing", () => {
      const wire = sealServerSecret(pushScope(), "bound");
      const tampered = `${wire.slice(0, -1)}${wire.endsWith("A") ? "B" : "A"}`;
      expect(failOf(() => openServerSecret(pushScope(), tampered)).code).toBe("server_secret_invalid");
    });
  });

  describe("scope bounds", () => {
    it.each([
      ["a 31-byte endpoint digest", () => sealServerSecret(pushScope({ endpointDigest: new Uint8Array(31) }), "x")],
      ["a 33-byte endpoint digest", () => sealServerSecret(pushScope({ endpointDigest: new Uint8Array(33) }), "x")],
      ["a foreign channel", () => sealServerSecret(pushScope({ channel: "gcm" as "web" }), "x")],
      ["a foreign scope kind", () => sealServerSecret({ kind: "other" } as unknown as ServerSecretScope, "x")],
      ["lone surrogate secret text", () => sealServerSecret(pushScope(), "bad \ud800 token")],
    ])("rejects %s", (_name, run) => {
      expect(failOf(run).code).toBe("server_secret_invalid");
    });
  });

  describe("key config", () => {
    let wire: string;
    beforeAll(() => {
      wire = sealServerSecret(pushScope(), "config");
    });

    it.each<[string, string | undefined]>([
      ["a missing env", undefined],
      ["invalid JSON", "{nope"],
      ["a JSON array", "[]"],
      ["missing keys", '{"active":"k1"}'],
      ["missing active", `{"keys":{"k1":"${SERVER_ROOT_A}"}}`],
      ["empty keys", serverKeyset("k1", {})],
      ["an active id without an entry", serverKeyset("k2", { k1: SERVER_ROOT_A })],
      ["a bad active grammar", serverKeyset("K1", { K1: SERVER_ROOT_A })],
      ["a bad kid grammar", serverKeyset("k1", { "k;1": SERVER_ROOT_A })],
      ["short root hex", serverKeyset("k1", { k1: "aa".repeat(31) })],
      ["long root hex", serverKeyset("k1", { k1: "aa".repeat(33) })],
      ["non-hex root", serverKeyset("k1", { k1: "zz".repeat(32) })],
      ["uppercase root hex", serverKeyset("k1", { k1: "AA".repeat(32) })],
      ["an extra top-level key", `{"active":"k1","keys":{"k1":"${SERVER_ROOT_A}"},"extra":1}`],
      ["a non-string active", `{"active":1,"keys":{"k1":"${SERVER_ROOT_A}"}}`],
      ["a keys array", '{"active":"k1","keys":[]}'],
    ])("rejects %s", (_name, raw) => {
      withKeys(raw, () => {
        expect(failOf(() => sealServerSecret(pushScope(), "x")).code).toBe("server_secret_key_unavailable");
        expect(failOf(() => openServerSecret(pushScope(), wire)).code).toBe("server_secret_key_unavailable");
      });
    });

    it("seals again once a valid config is restored", () => {
      expect(sealServerSecret(pushScope(), "still works").startsWith("v1.k1.")).toBe(true);
      expect(openServerSecret(pushScope(), wire)).toBe("config");
    });
  });
});
