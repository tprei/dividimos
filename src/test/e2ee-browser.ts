import { createClient, type SupabaseClient } from "@supabase/supabase-js";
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
import type { E2eeActor } from "./e2ee-actor";
import type { TestUser } from "./integration-helpers";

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
