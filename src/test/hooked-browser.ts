import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/backend/database";

// Only types are imported, because the `@supabase/ssr` mock loads this file while the app's modules load.

type BrowserRpc = SupabaseClient<Database>["rpc"];
export type Answer = "arrives" | "request is lost" | "answer is lost";

export const host: {
  client: SupabaseClient<Database> | null;
  offline: boolean;
  /** Runs before a write of money or of a bill's guests, and decides what the connection does to it. */
  onWrite: (() => Promise<Answer>) | null;
} = { client: null, offline: false, onWrite: null };

const HOOKED = [
  "correct_payments",
  "append_corrected_expense_version",
  "append_refunded_expense_version",
  "append_settlement",
];

/** The app's Supabase client, answered by the local database through a connection a test can break. */
export function hookedBrowserClient() {
  return {
    /** A key rotation asks who is signed in before it writes. */
    get auth() {
      return host.client?.auth;
    },
    rpc: (...args: Parameters<BrowserRpc>) => {
      const { client } = host;
      if (client === null) throw new Error("the host has no session");
      const lost = { data: null, error: { message: "TypeError: Failed to fetch" }, status: 0 };
      const hook = HOOKED.includes(args[0]) ? host.onWrite : null;
      const answer = (async () => {
        if (host.offline) return lost;
        host.onWrite = hook === null ? host.onWrite : null;
        const connection = hook === null ? "arrives" : await hook();
        if (connection === "request is lost") return lost;
        const response = await client.rpc(...args);
        return connection === "answer is lost" ? lost : response;
      })();
      return Object.assign(answer, { abortSignal: () => answer });
    },
  };
}
