import type * as z from "zod/mini";
import { OpaqueStoredObject } from "@/shared/kernel/storage-wire";

export function readAccountRecords<S extends z.ZodMiniType>(key: string, schema: S): Record<string, z.output<S>> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const stored = OpaqueStoredObject.safeParse(JSON.parse(raw));
    if (!stored.success) return {};
    const records: Record<string, z.output<S>> = {};
    for (const [accountId, value] of Object.entries(stored.data)) {
      const record = schema.safeParse(value);
      if (record.success) records[accountId] = record.data;
    }
    return records;
  } catch {
    return {};
  }
}
