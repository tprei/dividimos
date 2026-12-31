import { describe, it, expect, beforeEach, vi, type Mock } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";

/**
 * Unit tests for the service worker (public/sw.js).
 *
 * We evaluate the SW script in a minimal mock environment that simulates
 * the ServiceWorkerGlobalScope APIs (caches, clients, fetch, events).
 */

const SW_SOURCE = readFileSync(resolve(__dirname, "../../../../public/sw.js"), "utf-8");
// Parsed from the source so a version bump in sw.js cannot silently desync
// the cache names these tests open and assert on.
const CACHE_VERSION = SW_SOURCE.match(/const CACHE_VERSION = "(v\d+)"/)![1];

// ── Helpers ──────────────────────────────────────────────────────────

/** Minimal Response mock */
class MockResponse {
  ok: boolean;
  status: number;
  body: string;
  headers: { get: (name: string) => string | null };
  type: string;
  url: string;
  constructor(body = "", init: { status?: number; contentType?: string; url?: string; type?: string } = {}) {
    this.body = body;
    this.status = init.status ?? 200;
    this.ok = this.status >= 200 && this.status < 300;
    const contentType = init.contentType ?? "text/html";
    this.headers = {
      get: (name) => (name.toLowerCase() === "content-type" ? contentType : null),
    };
    this.type = init.type ?? "basic";
    this.url = init.url ?? "";
  }
  clone() {
    return new MockResponse(this.body, {
      status: this.status,
      contentType: this.headers.get("content-type") ?? undefined,
      type: this.type,
      url: this.url,
    });
  }
}

/** Minimal Request mock */
class MockRequest {
  url: string;
  method: string;
  mode: string;
  destination: string;
  constructor(url: string, init: { method?: string; mode?: string; destination?: string } = {}) {
    this.url = url;
    this.method = init.method ?? "GET";
    this.mode = init.mode ?? "cors";
    this.destination = init.destination ?? "empty";
  }
}

/** Minimal Cache mock */
function createCacheMock() {
  const store = new Map<string, unknown>();
  return {
    addAll: vi.fn(async (urls: string[]) => {
      urls.forEach((u) => store.set(u, new MockResponse(u)));
    }),
    put: vi.fn(async (req: MockRequest | string, res: unknown) => {
      const key = typeof req === "string" ? req : req.url;
      store.set(key, res);
    }),
    delete: vi.fn(async (req: MockRequest | string) => {
      const key = typeof req === "string" ? req : req.url;
      return store.delete(key);
    }),
    match: vi.fn(async (req: MockRequest | string) => {
      const key = typeof req === "string" ? req : req.url;
      return store.get(key) ?? undefined;
    }),
    keys: vi.fn(async () => Array.from(store.keys()).map((url) => ({ url }))),
    _store: store,
  };
}
/** Minimal CacheStorage mock */
function createCacheStorageMock() {
  const caches = new Map<string, ReturnType<typeof createCacheMock>>();
  return {
    open: vi.fn(async (name: string) => {
      if (!caches.has(name)) caches.set(name, createCacheMock());
      return caches.get(name)!;
    }),
    keys: vi.fn(async () => Array.from(caches.keys())),
    delete: vi.fn(async (name: string) => {
      return caches.delete(name);
    }),
    match: vi.fn(async (req: MockRequest | string) => {
      const key = typeof req === "string" ? req : req.url;
      for (const cache of caches.values()) {
        const hit = cache._store.get(key);
        if (hit) return hit;
      }
      return undefined;
    }),
    _caches: caches,
  };
}

type EventHandler = (event: Record<string, unknown>) => void;

function createSWEnv(origin = "https://dividimos.app") {
  const listeners: Record<string, EventHandler[]> = {};
  const cacheStorage = createCacheStorageMock();
  const clientsClaimed = { value: false };

  const env: Record<string, unknown> = {
    self: {},
    caches: cacheStorage,
    clients: {
      claim: vi.fn(async () => {
        clientsClaimed.value = true;
      }),
    },
    location: new URL(origin),
    skipWaiting: vi.fn(),
    fetch: vi.fn((input: MockRequest | string) => {
      const requestUrl = typeof input === "string" ? input : input.url;
      const pathname = new URL(requestUrl, origin).pathname;
      const contentType = pathname.endsWith(".png") ? "image/png" : "text/html";
      return Promise.resolve(new MockResponse(pathname, { contentType, url: requestUrl }));
    }),
    addEventListener: (type: string, handler: EventHandler) => {
      (listeners[type] ??= []).push(handler);
    },
    Response: MockResponse,
    Request: MockRequest,
    URL: URL,
    Promise,
    Set,
    console,
  };
  // self === globalThis in SW
  env.self = env;

  return { env, listeners, cacheStorage, clientsClaimed };
}

function loadSW(env: Record<string, unknown>) {
  // Wrap in a function that receives the SW globals
  const keys = Object.keys(env);
  const values = keys.map((k) => env[k]);
  const factory = new Function(...keys, SW_SOURCE);
  factory(...values);
}

function makeExtendableEvent() {
  const promises: Promise<unknown>[] = [];
  return {
    waitUntil: (p: Promise<unknown>) => {
      promises.push(p);
    },
    _promises: promises,
  };
}

// ── Tests ────────────────────────────────────────────────────────────

describe("Service Worker", () => {
  let env: ReturnType<typeof createSWEnv>;

  beforeEach(() => {
    env = createSWEnv();
    loadSW(env.env);
  });

  describe("install event", () => {
    it("precaches offline page and icons", async () => {
      const event = makeExtendableEvent();
      env.listeners["install"]![0]!(event);
      await Promise.all(event._promises);

      const staticCache = await env.cacheStorage.open(`dividimos-static-${CACHE_VERSION}`);
      expect(staticCache.put).toHaveBeenCalledTimes(4);
      expect(Array.from(staticCache._store.keys())).toEqual([
        "/offline.html",
        "/icon-192.png",
        "/icon-512.png",
        "/badge-72.png",
      ]);
    });
    it("fails installation when a precached asset is not the expected content", async () => {
      (env.env.fetch as Mock).mockResolvedValue(
        new MockResponse("not an image", { status: 200, contentType: "text/html" }),
      );
      const event = makeExtendableEvent();
      env.listeners["install"]![0]!(event);

      await expect(Promise.all(event._promises)).rejects.toThrow("Invalid precache response");
      const staticCache = await env.cacheStorage.open(`dividimos-static-${CACHE_VERSION}`);
      expect(staticCache.put).toHaveBeenCalledTimes(1);
      expect(env.env.skipWaiting).not.toHaveBeenCalled();
    });
  });

  describe("activate event", () => {
    it("deletes old caches", async () => {
      // Pre-populate an old cache
      await env.cacheStorage.open("dividimos-static-v0");
      await env.cacheStorage.open("dividimos-runtime-v0");
      // Also create current caches so they exist
      await env.cacheStorage.open(`dividimos-static-${CACHE_VERSION}`);
      await env.cacheStorage.open(`dividimos-runtime-${CACHE_VERSION}`);

      const event = makeExtendableEvent();
      env.listeners["activate"]![0]!(event);
      await Promise.all(event._promises);
      const remaining = await env.cacheStorage.keys();

      expect(remaining).toContain(`dividimos-static-${CACHE_VERSION}`);
      expect(remaining).toContain(`dividimos-runtime-${CACHE_VERSION}`);
      expect(remaining).not.toContain("dividimos-static-v0");
      expect(remaining).not.toContain("dividimos-runtime-v0");
    });

    it("claims clients", async () => {
      const event = makeExtendableEvent();
      env.listeners["activate"]![0]!(event);
      await Promise.all(event._promises);
      expect(env.clientsClaimed.value).toBe(true);
    });

    it("deletes caches from every prior deployed version", async () => {
      const priorVersions = ["v2", "v3", "v4", "v5"];
      for (const version of priorVersions) {
        await env.cacheStorage.open(`dividimos-static-${version}`);
        await env.cacheStorage.open(`dividimos-runtime-${version}`);
      }
      await env.cacheStorage.open(`dividimos-static-${CACHE_VERSION}`);
      await env.cacheStorage.open(`dividimos-runtime-${CACHE_VERSION}`);

      const event = makeExtendableEvent();
      env.listeners["activate"]![0]!(event);
      await Promise.all(event._promises);

      const remaining = await env.cacheStorage.keys();
      for (const version of priorVersions) {
        expect(remaining).not.toContain(`dividimos-static-${version}`);
        expect(remaining).not.toContain(`dividimos-runtime-${version}`);
      }
      expect(remaining).toContain(`dividimos-static-${CACHE_VERSION}`);
      expect(remaining).toContain(`dividimos-runtime-${CACHE_VERSION}`);
    });
  });

  describe("fetch event", () => {
    function dispatchFetch(url: string, opts: { method?: string; mode?: string; destination?: string } = {}) {
      let response: unknown;
      const pending: Promise<unknown>[] = [];
      const event = {
        request: new MockRequest(url, opts),
        respondWith: (p: Promise<unknown> | unknown) => {
          response = p;
        },
        waitUntil: (p: Promise<unknown>) => {
          pending.push(p);
        },
        get _response() {
          return response;
        },
        get _pending() {
          return pending;
        },
      };
      env.listeners["fetch"]![0]!(event);
      return event;
    }

    it.each([
      ["ignores non-GET requests", "https://dividimos.app/api/test", { method: "POST" }],
      ["ignores cross-origin requests", "https://cdn.example.com/script.js", {}],
      ["ignores /api/ routes", "https://dividimos.app/api/account/delete", {}],
      ["ignores /auth/ routes", "https://dividimos.app/auth/continue", {}],
      ["never caches RSC payload requests", "https://dividimos.app/groups/abc?_rsc=1hash", {}],
      ["does not cache same-origin requests with empty destination", "https://dividimos.app/groups/abc/data", {}],
    ])("%s", (_, url, opts) => {
      const event = dispatchFetch(url, opts);
      expect(event._response).toBeUndefined();
    });

    it("caches successful asset responses in runtime cache", async () => {
      const mockRes = new MockResponse("body", { status: 200 });
      (env.env.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(mockRes);

      const event = dispatchFetch("https://dividimos.app/_next/static/chunk.js");
      const response = await event._response;

      expect(response).toBe(mockRes);

      // Give the cache.put a tick to complete
      await new Promise((r) => setTimeout(r, 10));
      const runtimeCache = await env.cacheStorage.open(`dividimos-runtime-${CACHE_VERSION}`);
      expect(runtimeCache.put).toHaveBeenCalled();
    });

    it("falls back to cache when asset fetch fails", async () => {
      // Pre-populate runtime cache
      const runtimeCache = await env.cacheStorage.open(`dividimos-runtime-${CACHE_VERSION}`);
      const cachedRes = new MockResponse("cached", { status: 200 });
      const assetUrl = "https://dividimos.app/_next/static/chunk.js";
      await runtimeCache.put(new MockRequest(assetUrl) as unknown as string, cachedRes);

      // Make fetch fail
      (env.env.fetch as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("offline"));

      const event = dispatchFetch(assetUrl);
      const response = await event._response;

      expect(response).toBe(cachedRes);
    });

    it("serves optimized avatar images cache-first so repeat views skip the network", async () => {
      const fetchMock = env.env.fetch as Mock;
      fetchMock.mockResolvedValue(new MockResponse("avatar", { status: 200, contentType: "image/webp" }));
      const avatarUrl =
        "https://dividimos.app/_next/image?url=https%3A%2F%2Flh3.googleusercontent.com%2Fa%2Fabc&w=96&q=75";

      const first = dispatchFetch(avatarUrl, { destination: "image" });
      await first._response;
      await Promise.all(first._pending);

      const second = dispatchFetch(avatarUrl, { destination: "image" });
      const cached = (await second._response) as MockResponse;

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(cached).toBeDefined();
      expect(cached.body).toBe("avatar");
      const avatarCache = await env.cacheStorage.open(`dividimos-avatars-${CACHE_VERSION}`);
      expect(avatarCache.put).toHaveBeenCalledTimes(1);
    });

    it("keeps the avatar cache bounded", async () => {
      const fetchMock = env.env.fetch as Mock;
      fetchMock.mockResolvedValue(new MockResponse("avatar", { status: 200, contentType: "image/webp" }));

      for (let i = 0; i < 305; i++) {
        const event = dispatchFetch(`https://dividimos.app/_next/image?url=p${i}&w=96&q=75`, {
          destination: "image",
        });
        await event._response;
        await Promise.all(event._pending);
      }

      const avatarCache = await env.cacheStorage.open(`dividimos-avatars-${CACHE_VERSION}`);
      expect(avatarCache._store.size).toBeLessThanOrEqual(300);
      // Oldest entries are evicted first.
      expect(avatarCache._store.has("https://dividimos.app/_next/image?url=p0&w=96&q=75")).toBe(false);
      expect(avatarCache._store.has("https://dividimos.app/_next/image?url=p304&w=96&q=75")).toBe(true);
    });

    it.each([502, 503, 504])("serves the offline page when a navigation gets %i", async (status) => {
      const staticCache = await env.cacheStorage.open(`dividimos-static-${CACHE_VERSION}`);
      const offline = new MockResponse("offline page", { status: 200 });
      await staticCache.put("/offline.html", offline);
      (env.env.fetch as Mock).mockResolvedValue(new MockResponse("gateway", { status }));

      const event = dispatchFetch("https://dividimos.app/sobre", { mode: "navigate" });

      expect(await event._response).toBe(offline);
    });

    it.each([200, 404, 500, 302])("passes a %i navigation through untouched", async (status) => {
      const real = new MockResponse("app said so", { status });
      (env.env.fetch as Mock).mockResolvedValue(real);

      const event = dispatchFetch("https://dividimos.app/sobre", { mode: "navigate" });

      expect(await event._response).toBe(real);
    });

    it("serves the offline page when a navigation never settles", async () => {
      vi.useFakeTimers();
      try {
        const staticCache = await env.cacheStorage.open(`dividimos-static-${CACHE_VERSION}`);
        const offline = new MockResponse("offline page", { status: 200 });
        await staticCache.put("/offline.html", offline);
        (env.env.fetch as Mock).mockReturnValue(new Promise(() => {}));

        const event = dispatchFetch("https://dividimos.app/sobre", { mode: "navigate" });

        await vi.advanceTimersByTimeAsync(8000);
        expect(await event._response).toBe(offline);
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps the fetch event alive until the asset cache write settles", async () => {
      (env.env.fetch as Mock).mockResolvedValue(new MockResponse("body", { status: 200 }));

      const event = dispatchFetch("https://dividimos.app/_next/static/chunk.js");
      await event._response;

      expect(event._pending).toHaveLength(1);
      await Promise.all(event._pending);

      const runtimeCache = await env.cacheStorage.open(`dividimos-runtime-${CACHE_VERSION}`);
      expect(runtimeCache.put).toHaveBeenCalled();
    });

    it("serves /app navigations cache-first from shell cache when cached", async () => {
      const shellCache = await env.cacheStorage.open(`dividimos-shell-${CACHE_VERSION}`);
      const cachedRes = new MockResponse("cached-shell", { status: 200 });
      const appUrl = "https://dividimos.app/app";
      await shellCache.put(appUrl, cachedRes);

      const freshRes = new MockResponse("fresh-shell", { status: 200 });
      (env.env.fetch as Mock).mockResolvedValue(freshRes);

      const event = dispatchFetch(appUrl, { mode: "navigate" });

      const response = await event._response;
      expect(response).toBe(cachedRes);
    });
    it("does not cache an authenticated redirect returned for /app", async () => {
      const authResponse = new MockResponse("login", {
        status: 200,
        contentType: "text/html",
        url: "https://dividimos.app/auth/login",
      });
      (env.env.fetch as Mock).mockResolvedValue(authResponse);

      const appUrl = "https://dividimos.app/app";
      const event = dispatchFetch(appUrl, { mode: "navigate" });

      expect(await event._response).toBe(authResponse);
      const shellCache = await env.cacheStorage.open(`dividimos-shell-${CACHE_VERSION}`);
      await Promise.resolve();
      expect(shellCache.put).not.toHaveBeenCalled();
    });

    it("caches /app navigation in shell cache on first visit", async () => {
      const freshRes = new MockResponse("fresh-shell", { status: 200 });
      (env.env.fetch as Mock).mockResolvedValue(freshRes);

      const appUrl = "https://dividimos.app/app/groups";
      const event = dispatchFetch(appUrl, { mode: "navigate" });

      const response = await event._response;
      expect(response).toBe(freshRes);

      const shellCache = await env.cacheStorage.open(`dividimos-shell-${CACHE_VERSION}`);
      await vi.waitFor(() => {
        expect(shellCache.put).toHaveBeenCalled();
      });
    });

    it("keeps non-/app navigations network-first without caching", async () => {
      const freshRes = new MockResponse("user-page", { status: 200 });
      (env.env.fetch as Mock).mockResolvedValue(freshRes);

      const event = dispatchFetch("https://dividimos.app/u/alice", { mode: "navigate" });

      const response = await event._response;
      expect(response).toBe(freshRes);

      const shellCache = await env.cacheStorage.open(`dividimos-shell-${CACHE_VERSION}`);
      await Promise.resolve();
      expect(shellCache.put).not.toHaveBeenCalled();
    });
  });
});
