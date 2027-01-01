import type { SupabaseClient } from "@supabase/supabase-js";
import { hex, rpcOk } from "@/test/e2ee-rpc-test-support";

export type KeyProposal = { identity: string; encryption: string; endorsement: string };

export function keyProposal(): KeyProposal {
  return { identity: hex(32), encryption: hex(32), endorsement: hex(64) };
}

/** `revoke_device` arguments: who is disconnected and the keys that replace theirs. */
export function disconnectArgs(deviceId: string, next: KeyProposal, expectedGeneration: number) {
  return {
    p_device_id: deviceId,
    p_identity_public_key: next.identity,
    p_encryption_public_key: next.encryption,
    p_endorsement: next.endorsement,
    p_expected_generation: expectedGeneration,
  };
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
