import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { vi } from "vitest";
import "@/account/application/connect-contexts";
import { fromBase64Url } from "@/shared/kernel/bytes";
import { loadAccount, saveAccountBundle } from "@/keys/infrastructure/key-storage";
import { loadGroupKeys } from "@/keys/application/load-group-keys";
import { wipeLedgerCache } from "@/ledger/infrastructure/ledger-cache";
import { openLedgerBootstrap } from "@/groups/application/open-group-metadata";
import { invalidateReadAttempts } from "@/store/read-status";
import { readSealedBootstrap } from "@/groups/infrastructure/group-rpc";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import type { Database } from "@/shared/backend/database";
import { startNewSession } from "@/shared/backend/session";
import { browser } from "./actor-browser";
import type { E2eeActor } from "./e2ee-actor";
import { createE2eeActor, type TestUser } from "./integration-helpers";

/** Gives the app code a window of its own: an empty storage and the address `history.replaceState` last set. */
export function openBrowser() {
  let location = new URL("http://localhost:3100");
  const items = new Map<string, string>();
  const localStorage: Storage = {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => {
      items.delete(key);
    },
    setItem: (key, value) => {
      items.set(key, value);
    },
  };
  const window = {
    localStorage,
    get location() {
      return location;
    },
    history: {
      state: null,
      replaceState: (_state: unknown, _title: string, url: string) => {
        location = new URL(url, location);
      },
    },
  };
  vi.stubGlobal("window", window);
  return window;
}

/** From here on the app code runs as `user`. The caller mocks `@/shared/backend/rpc` with `browserRpc`. */
export async function signInBrowser(user: TestUser): Promise<E2eeActor> {
  startNewSession();
  browser.client = await browserSession(user);
  const actor = await createE2eeActor(user);
  await enterBrowserAs(actor);
  return actor;
}

/** A client holding the user's current auth session, the way the signed-in app's client does. */
export async function browserSession(user: TestUser): Promise<SupabaseClient<Database>> {
  const client = createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
    {
      auth: { persistSession: false, autoRefreshToken: false },
    },
  );
  const { error } = await client.auth.setSession({
    access_token: user.accessToken ?? "",
    refresh_token: user.refreshToken ?? "",
  });
  if (error !== null) throw error;
  return client;
}

/**
 * Leaves the browser module graph signed in as the actor, after wiping what
 * sign-out wipes: the actor's own bundle unlocked, metadata and keyrings read.
 * The caller's mocked client must already answer with the actor's session.
 */
export async function enterBrowserAs(actor: E2eeActor): Promise<void> {
  invalidateReadAttempts();
  useAppStore.getState().reset();
  useKeyStore.getState().reset();
  await wipeLedgerCache();
  const { generation, bundle } = actor.bundle();
  await saveAccountBundle({ userId: actor.userId, generation, bundle: fromBase64Url(bundle) });
  useKeyStore.getState().setAccount(await loadAccount(actor.userId));
  const { me, groups } = await openLedgerBootstrap(await readSealedBootstrap());
  useAppStore.setState({ me });
  useAppStore.getState().applyLedgerMetadata(groups);
  await loadGroupKeys();
}
