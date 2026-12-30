import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createIdbStorage } from "./idb-storage";

describe("createIdbStorage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("degrades to a no-op storage without indexedDB", async () => {
    vi.stubGlobal("indexedDB", undefined);
    const storage = createIdbStorage("dividimos-test", "app");
    await expect(storage.getItem("state")).resolves.toBeNull();
    await expect(storage.setItem("state", "{}")).resolves.toBeUndefined();
    await expect(storage.removeItem("state")).resolves.toBeUndefined();
  });

  it("writes every change at once and the same content only once, unless its write failed or it was removed", async () => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    const put = vi.spyOn(IDBObjectStore.prototype, "put");
    const storage = createIdbStorage("dividimos-test", "app");
    const save = (value: string) => storage.setItem("state", value);

    await Promise.all(["a", "a", "b", "b", "a"].map(save));
    put.mockImplementationOnce(() => {
      throw new Error("disk full");
    });
    await expect(save("c")).rejects.toThrow("disk full");
    await save("c");
    await storage.removeItem("state");
    await save("c");

    expect(put.mock.calls.map(([value]) => value)).toEqual(["a", "b", "a", "c", "c", "c"]);
    await expect(storage.getItem("state")).resolves.toBe("c");
  });
});
