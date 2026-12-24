import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { hex, rpcOk } from "@/test/e2ee-rpc-test-support";
import { adminClient } from "@/test/integration-setup";

export function serviceClient(): SupabaseClient {
  if (!adminClient) throw new Error("service role key missing");
  return adminClient;
}

export function anonClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) throw new Error("Supabase anon environment missing");
  return createClient(url, anonKey, { auth: { persistSession: false } });
}

export function registerKeys(
  client: SupabaseClient,
  label = "Principal",
): Promise<{ generation: number; deviceId: string }> {
  return rpcOk(client, "register_account_keys", {
    p_identity_public_key: hex(32),
    p_encryption_public_key: hex(32),
    p_endorsement: null,
    p_device_label: label,
  });
}
