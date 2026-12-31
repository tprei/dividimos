import { describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { createE2eeActor, createTestUsers, expectRpcError, rpcDecoded } from "@/test/integration-helpers";
import { decodeLedgerClaimCapability } from "@/groups/infrastructure/invite-wire";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, lunchExpenseWithGuest } from "@/test/e2ee-actor-fixtures";
import type { Database } from "@/shared/backend/database";

function anonClient(): SupabaseClient<Database> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("the anon client needs the Supabase URL and anon key");
  return createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

// The generated types refuse null for a bytea argument; the server must still refuse it.
function rpcErrorCode(client: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<string> {
  return expectRpcError(client.rpc(fn, args));
}

describe.skipIf(!isIntegrationTestReady)("encrypted ledger guest claim keyrings", () => {
  it("store exactly the sealed keyring and preview and refuse a missing or oversized one", async () => {
    const [ana] = await createTestUsers(1);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const owner = await createE2eeActor(ana);
    const guestId = crypto.randomUUID();
    await owner.createExpense(lunchExpenseWithGuest({ groupId, payerId: ana.id, guestId }));
    const { args, send } = await prepareActorClaim(owner, {
      groupId,
      guestId,
      versionNo: 1,
      epoch: 1,
      preview: { displayName: "Convidada", expenseTitle: "Almoço", shareCents: 800 },
    });
    for (const malformed of [
      { p_sealed_keyring: null },
      { p_sealed_preview: null },
      { p_sealed_keyring: `\\x${"00".repeat(65537)}` },
    ]) {
      expect(await rpcErrorCode(owner.client, "issue_ledger_guest_claim", { ...args, ...malformed })).toBe(
        "invalid_argument",
      );
    }
    const { token } = await send();
    expect(
      await rpcDecoded(
        anonClient(),
        "resolve_ledger_guest_claim",
        { p_token: token, p_preview_version: 3 },
        decodeLedgerClaimCapability,
      ),
    ).toMatchObject({
      status: "ready",
      currentEpoch: 1,
      sealedKeyring: args.p_sealed_keyring,
      sealedPreview: args.p_sealed_preview,
    });
  });
});
