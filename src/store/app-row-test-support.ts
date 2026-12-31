import { assert } from "vitest";
import { getSupabaseStorageNamespace } from "@/shared/backend/storage-namespace";
import { createIdbStorage } from "@/shared/device/idb-storage";

export function appRow() {
  const namespace = getSupabaseStorageNamespace();
  const storage = createIdbStorage(`dividimos:${namespace}`, "app");
  const key = `dividimos-app:${namespace}`;
  return {
    async read(): Promise<string> {
      const raw = await storage.getItem(key);
      assert(raw !== null);
      return raw;
    },
    async write(value: unknown): Promise<void> {
      await storage.setItem(key, JSON.stringify(value));
    },
  };
}
