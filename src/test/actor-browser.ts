import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/backend/database";
import type { ValidationResult } from "@/shared/kernel/result";
import type { WireIssue } from "@/shared/kernel/wire";
import { actorRpcValue, actorRpcVoid } from "./e2ee-actor-rpc";

type FunctionName = keyof Database["public"]["Functions"];

/** Whose session the app code under test runs in; null while nobody is signed in. */
export const browser: { client: SupabaseClient<Database> | null } = { client: null };

function signedIn(): SupabaseClient<Database> {
  if (browser.client === null) throw new Error("the browser has no session");
  return browser.client;
}

/**
 * Stands in for `@/shared/backend/rpc`, whose browser client needs cookies: the real database answers
 * `browser.client`. A file uses it through its own `vi.mock`, which runs before the file's imports are bound.
 */
export const browserRpc = {
  getSupabase: signedIn,
  rpc: async <T>(name: FunctionName, args: unknown, decode: (raw: unknown) => ValidationResult<T, WireIssue>) =>
    actorRpcValue(await signedIn().rpc(name, args as never), decode),
  rpcVoid: async (name: FunctionName, args: unknown) => actorRpcVoid(await signedIn().rpc(name, args as never)),
};
