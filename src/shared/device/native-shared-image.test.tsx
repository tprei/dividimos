import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onImageShared } from "./native-shared-image";
import { forgetSharedImage, readSharedImage } from "./shared-image";

const HOUR = 60 * 60_000;
const URI = "content://com.example.gallery/item/7";
const ADDRESS = "https://www.dividimos.ai/_capacitor_content_/com.example.gallery/item/7";

const native = vi.hoisted(() => ({ installed: true }));
const plugin = vi.hoisted(() => ({ read: vi.fn(), forget: vi.fn(), addListener: vi.fn() }));
vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isPluginAvailable: () => native.installed,
    convertFileSrc: (uri: string) => uri.replace("content:/", "https://www.dividimos.ai/_capacitor_content_"),
  },
  registerPlugin: () => plugin,
}));

const globalFetch = globalThis.fetch;
const caches = { match: vi.fn(), delete: vi.fn() };
const fetchImage = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  native.installed = true;
  plugin.addListener.mockResolvedValue({ remove: vi.fn() });
  vi.stubGlobal("caches", caches);
  vi.stubGlobal("fetch", fetchImage);
});

afterEach(() => vi.unstubAllGlobals());

describe("an image shared with the store app", () => {
  it("is read from the app that has it", async () => {
    plugin.read.mockResolvedValue({ uri: URI, sharedAt: Date.now() });
    fetchImage.mockResolvedValue(new Response("pedido", { headers: { "Content-Type": "image/jpeg" } }));

    const image = await readSharedImage();

    expect(fetchImage).toHaveBeenCalledExactlyOnceWith(ADDRESS);
    expect(await image?.text()).toBe("pedido");
    expect(image?.type).toBe("image/jpeg");
    expect(caches.match).not.toHaveBeenCalled();
  });

  it("comes whole from the iPhone app", async () => {
    vi.stubGlobal("fetch", globalFetch);
    plugin.read.mockResolvedValue({ uri: `data:image/jpeg;base64,${btoa("comprovante")}`, sharedAt: Date.now() });

    const image = await readSharedImage();

    expect(await image?.text()).toBe("comprovante");
    expect(image?.type).toBe("image/jpeg");
  });

  it("is nothing when none is waiting", async () => {
    plugin.read.mockResolvedValue({});

    expect(await readSharedImage()).toBeNull();
    expect(fetchImage).not.toHaveBeenCalled();
  });

  it("fails when the app that has it does not hand it over anymore", async () => {
    plugin.read.mockResolvedValue({ uri: URI, sharedAt: Date.now() });
    fetchImage.mockResolvedValue(new Response(null, { status: 404 }));

    await expect(readSharedImage()).rejects.toThrow("404");
  });

  it("is forgotten when it is done and an hour later", async () => {
    await forgetSharedImage();
    expect(plugin.forget).toHaveBeenCalledTimes(1);

    plugin.read.mockResolvedValue({ uri: URI, sharedAt: Date.now() - HOUR });
    expect(await readSharedImage()).toBeNull();
    expect(plugin.forget).toHaveBeenCalledTimes(2);
    expect(caches.delete).not.toHaveBeenCalled();
  });

  it("is told apart from one this app may not read", () => {
    const shared = vi.fn();
    onImageShared(shared);

    const [event, tell] = plugin.addListener.mock.calls[0];
    expect(event).toBe("imageShared");
    tell({ sharedAt: 7 });
    tell({});

    expect(shared.mock.calls).toEqual([[7], [undefined]]);
  });

  it("is not expected in a version of the app that came before it", async () => {
    native.installed = false;
    onImageShared(vi.fn());

    expect(await readSharedImage()).toBeNull();
    expect(plugin.addListener).not.toHaveBeenCalled();
    expect(plugin.read).not.toHaveBeenCalled();
    expect(caches.match).toHaveBeenCalledOnce();
  });
});
