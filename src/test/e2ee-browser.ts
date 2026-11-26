import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { fromBase64Url } from "@/lib/e2ee/bytes";
import { loadAccount, saveAccountBundle, wipeKeystore } from "@/lib/e2ee/keystore";
import { decodeLedgerBootstrap } from "@/lib/ledger/decode-group-overview";
import { rpc } from "@/lib/sync/client";
import { syncKeyrings } from "@/lib/sync/keys";
import { wipeLedgerCache } from "@/lib/sync/ledger-cache";
import { invalidateReadAttempts } from "@/lib/sync/read-attempt";
import { useAppStore } from "@/stores/app-store";
import { useKeyStore } from "@/stores/key-store";
import type { Database } from "@/types/database";
import type { E2eeActor } from "./e2ee-actor";
import type { TestUser } from "./integration-helpers";

/** A client holding the user's current auth session, the way the signed-in app's client does. */
export async function browserSession(user: TestUser): Promise<SupabaseClient<Database>> {
  const client = createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "", {
    auth: { persistSession: false, autoRefreshToken: false },
  });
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
  await Promise.all([wipeKeystore(), wipeLedgerCache()]);
  const { generation, bundle } = actor.bundle();
  await saveAccountBundle({ userId: actor.userId, generation, bundle: fromBase64Url(bundle) });
  useKeyStore.getState().setAccount(await loadAccount(actor.userId));
  const { me, groups } = await rpc("bootstrap_ledger", {}, decodeLedgerBootstrap);
  useAppStore.setState({ me });
  useAppStore.getState().applyLedgerMetadata(groups);
  await syncKeyrings();
}
