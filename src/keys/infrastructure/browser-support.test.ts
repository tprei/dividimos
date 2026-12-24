import { afterEach, describe, expect, it, vi } from "vitest";

import { detectE2eeSupport } from "./browser-support";

type ProbeRequestLike = {
  result: { close(): void };
  onsuccess: ((event: Event) => void) | null;
  onerror: ((event: Event) => void) | null;
  onblocked: ((event: Event) => void) | null;
};

function fakeIndexedDbFactory(): {
  open(name: string): ProbeRequestLike;
  deleteDatabase(name: string): ProbeRequestLike;
} {
  const database = { close: () => undefined };
  const request = (): ProbeRequestLike => {
    const req: ProbeRequestLike = { result: database, onsuccess: null, onerror: null, onblocked: null };
    queueMicrotask(() => req.onsuccess?.(new Event("success")));
    return req;
  };
  return {
    open: () => request(),
    deleteDatabase: () => request(),
  };
}

function subtleRejectingEd25519(): SubtleCrypto {
  const real = globalThis.crypto.subtle;
  return new Proxy(real, {
    get(target, property, receiver) {
      if (property !== "generateKey") {
        const value = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      }
      return (algorithm: AlgorithmIdentifier, extractable: boolean, keyUsages: KeyUsage[]) => {
        const name = typeof algorithm === "string" ? algorithm : algorithm.name;
        if (name === "Ed25519") {
          return Promise.reject(new DOMException("not allowed", "NotSupportedError"));
        }
        return real.generateKey(algorithm, extractable, keyUsages);
      };
    },
  });
}

function subtleRejectingExportKey(): SubtleCrypto {
  const real = globalThis.crypto.subtle;
  return new Proxy(real, {
    get(target, property, receiver) {
      if (property !== "exportKey") {
        const value = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      }
      return () => Promise.reject(new DOMException("not allowed", "NotSupportedError"));
    },
  });
}

function subtleRejectingEmptyMessageSignatures(): SubtleCrypto {
  const real = globalThis.crypto.subtle;
  return new Proxy(real, {
    get(target, property, receiver) {
      if (property !== "verify") {
        const value = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      }
      return (
        algorithm: AlgorithmIdentifier,
        key: CryptoKey,
        signature: BufferSource,
        data: BufferSource,
      ) => (data.byteLength === 0 ? Promise.resolve(false) : real.verify(algorithm, key, signature, data));
    },
  });
}

function withoutPromiseWithResolvers(): () => void {
  const withResolvers = Promise.withResolvers;
  Reflect.deleteProperty(Promise, "withResolvers");
  return () => {
    Object.defineProperty(Promise, "withResolvers", { value: withResolvers, writable: true, configurable: true });
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("detectE2eeSupport", () => {
  it("only misses indexeddb in the node test environment", async () => {
    expect(await detectE2eeSupport()).toEqual({ ok: false, failures: [{ reason: "indexeddb", detail: "undefined" }] });
  });

  it("reports ok with a working indexeddb", async () => {
    vi.stubGlobal("indexedDB", fakeIndexedDbFactory());
    expect(await detectE2eeSupport()).toEqual({ ok: true });
  });

  it("accepts an engine that rejects Ed25519 signatures over an empty message", async () => {
    vi.stubGlobal("crypto", {
      getRandomValues: globalThis.crypto.getRandomValues,
      subtle: subtleRejectingEmptyMessageSignatures(),
    });
    vi.stubGlobal("indexedDB", fakeIndexedDbFactory());
    expect(await detectE2eeSupport()).toEqual({ ok: true });
  });

  it("reports subtle when crypto.subtle is absent", async () => {
    vi.stubGlobal("crypto", { getRandomValues: globalThis.crypto.getRandomValues });
    vi.stubGlobal("indexedDB", fakeIndexedDbFactory());
    expect(await detectE2eeSupport()).toEqual({ ok: false, failures: [{ reason: "subtle", detail: "undefined" }] });
  });

  it("reports ed25519 when Ed25519 key generation fails but X25519 works", async () => {
    vi.stubGlobal("crypto", { getRandomValues: globalThis.crypto.getRandomValues, subtle: subtleRejectingEd25519() });
    vi.stubGlobal("indexedDB", fakeIndexedDbFactory());
    expect(await detectE2eeSupport()).toEqual({
      ok: false,
      failures: [{ reason: "ed25519", detail: "generateKey: NotSupportedError: not allowed" }],
    });
  });

  it("reports ed25519 and x25519 when exportKey fails", async () => {
    vi.stubGlobal("crypto", { getRandomValues: globalThis.crypto.getRandomValues, subtle: subtleRejectingExportKey() });
    vi.stubGlobal("indexedDB", fakeIndexedDbFactory());
    expect(await detectE2eeSupport()).toEqual({
      ok: false,
      failures: [
        { reason: "ed25519", detail: "exportKey: NotSupportedError: not allowed" },
        { reason: "x25519", detail: "exportKey: NotSupportedError: not allowed" },
      ],
    });
  });

  it("reports indexeddb when the probe database cannot be opened", async () => {
    vi.stubGlobal("indexedDB", {
      open: () => {
        throw new Error("blocked");
      },
      deleteDatabase: () => {
        throw new Error("blocked");
      },
    });
    expect(await detectE2eeSupport()).toEqual({
      ok: false,
      failures: [{ reason: "indexeddb", detail: "open: Error: blocked" }],
    });
  });

  it("never throws even without any platform support", async () => {
    vi.stubGlobal("crypto", undefined);
    vi.stubGlobal("indexedDB", undefined);
    expect(await detectE2eeSupport()).toEqual({
      ok: false,
      failures: [
        { reason: "subtle", detail: "undefined" },
        { reason: "indexeddb", detail: "undefined" },
      ],
    });
  });

  it("reports only promise-with-resolvers on an engine without it", async () => {
    vi.stubGlobal("indexedDB", fakeIndexedDbFactory());
    const restore = withoutPromiseWithResolvers();
    try {
      expect(await detectE2eeSupport()).toEqual({
        ok: false,
        failures: [{ reason: "promise-with-resolvers", detail: "undefined" }],
      });
    } finally {
      restore();
    }
  });

  it("reports an indexeddb probe that throws as a failure instead of rejecting", async () => {
    vi.stubGlobal("indexedDB", {});
    expect(await detectE2eeSupport()).toEqual({
      ok: false,
      failures: [{ reason: "indexeddb", detail: expect.stringMatching(/^open: TypeError/) }],
    });
  });
});
