import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "@/app/manifest";
import { readSharedImage } from "@/shared/device/shared-image";
import nextConfig from "../../../../next.config";

const SW_SOURCE = readFileSync(resolve(__dirname, "../../../../public/sw.js"), "utf-8");
const ORIGIN = "https://dividimos.app";

type Listener = (event: object) => void;

/** One Cache Storage for the worker and for the page, as in a browser. */
function cacheStorage() {
  const caches = new Map<string, Map<string, Response>>();
  return {
    open: async (name: string) => {
      const entries = caches.get(name) ?? new Map<string, Response>();
      caches.set(name, entries);
      return { put: async (entry: string, response: Response) => void entries.set(entry, response) };
    },
    match: async (entry: string, { cacheName }: { cacheName: string }) => caches.get(cacheName)?.get(entry)?.clone(),
    delete: async (name: string) => caches.delete(name),
    keys: async () => [...caches.keys()],
  };
}

let caches: ReturnType<typeof cacheStorage>;
let listeners: Record<string, Listener>;
const fetched = vi.fn();

function startWorker(): void {
  const scope = {
    location: new URL(ORIGIN),
    clients: { claim: async () => undefined },
    addEventListener: (type: string, listener: Listener) => {
      listeners[type] = listener;
    },
  };
  new Function("self", "caches", "fetch", "importScripts", SW_SOURCE)(scope, caches, fetched, () => undefined);
}

function image(name: string, content = name): File {
  return new File([content], name, { type: "image/png" });
}

/** Posts what the phone would, and gives back where the person lands, or undefined when the worker lets it through. */
async function share(files: File[], path = "/app/share/receive"): Promise<string | undefined> {
  const form = new FormData();
  for (const file of files) form.append("image", file);
  let answer: Promise<Response> | undefined;
  listeners.fetch({
    request: new Request(`${ORIGIN}${path}`, { method: "POST", body: form }),
    respondWith: (response: Promise<Response>) => {
      answer = response;
    },
  });
  const response = await answer;
  if (response === undefined) return undefined;
  expect(response.status).toBe(303);
  const { pathname, search } = new URL(response.headers.get("location") ?? "");
  return `${pathname}${search}`;
}

beforeEach(() => {
  caches = cacheStorage();
  listeners = {};
  vi.stubGlobal("window", { caches });
  startWorker();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("an image shared with the installed app", () => {
  it("waits on the device for the page, without reaching the server", async () => {
    expect(await share([image("pedido.png")])).toBe("/app/share");

    const read = await readSharedImage();
    expect(await read?.text()).toBe("pedido.png");
    expect(read?.type).toBe("image/png");
    expect(fetched).not.toHaveBeenCalled();
  });

  it("takes the place of the one before it, even when it does not arrive", async () => {
    await share([image("first.png")]);
    await share([image("second.png")]);
    expect(await (await readSharedImage())?.text()).toBe("second.png");

    expect(await share([])).toBe("/app/share?lost=1");
    expect(await readSharedImage()).toBeNull();
  });

  it("uses the first of several and says how many came", async () => {
    expect(await share([image("one.png"), image("two.png"), image("three.png")])).toBe("/app/share?images=3");
    expect(await (await readSharedImage())?.text()).toBe("one.png");
  });

  it("says it was lost when the file is empty or the device refuses to keep it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await share([image("empty.png", "")])).toBe("/app/share?lost=1");

    vi.spyOn(caches, "open").mockRejectedValue(new DOMException("full", "QuotaExceededError"));
    expect(await share([image("pedido.png")])).toBe("/app/share?lost=1");
  });

  it("survives a new version of the worker", async () => {
    await share([image("pedido.png")]);
    const cleanup: Promise<unknown>[] = [];

    listeners.activate({ waitUntil: (work: Promise<unknown>) => cleanup.push(work) });
    await Promise.all(cleanup);

    expect(await readSharedImage()).not.toBeNull();
  });

  it("is the only post the worker answers", async () => {
    expect(await share([image("pedido.png")], "/app/share")).toBeUndefined();
    expect(await share([image("pedido.png")], "/api/receipt/ocr")).toBeUndefined();
  });

  it("goes where the manifest sends it, and to the page when there is no worker", async () => {
    const { action } = manifest().share_target ?? {};
    expect(await share([image("pedido.png")], action)).toBe("/app/share");
    expect(await nextConfig.redirects?.()).toContainEqual({
      source: action,
      destination: "/app/share?lost=1",
      statusCode: 303,
    });
  });
});
