import type { SupabaseClient } from "@supabase/supabase-js";
import { hex, rpcErrorCode, rpcOk } from "@/test/e2ee-rpc-test-support";

/** A request nobody answered yet. */
export async function requestApproval(client: SupabaseClient, label: string): Promise<string> {
  const { requestId } = await rpcOk<{ requestId: string }>(client, "create_device_approval_request", {
    p_device_label: label,
    p_commitment: hex(32),
  });
  return requestId;
}

export async function respondApproval(client: SupabaseClient, requestId: string, nonce = hex(32)): Promise<void> {
  await rpcOk(client, "respond_device_approval", { p_request_id: requestId, p_approver_nonce: nonce });
}

/** A request answered by the approver and revealed by the new device: only the bundle is missing. */
export async function revealedApproval(client: SupabaseClient, label: string): Promise<string> {
  const requestId = await requestApproval(client, label);
  await respondApproval(client, requestId);
  await rpcOk(client, "reveal_device_approval", {
    p_request_id: requestId,
    p_ephemeral_public_key: hex(32),
    p_requester_nonce: hex(32),
  });
  return requestId;
}

export async function fulfillApproval(client: SupabaseClient, requestId: string, bundle: string): Promise<void> {
  await rpcOk(client, "fulfill_device_approval", {
    p_request_id: requestId,
    p_sealed_bundle: bundle,
    p_account_generation: 1,
  });
}

export function approvalState(
  client: SupabaseClient,
  requestId: string,
): Promise<{ status: string; approverNonce: string | null }> {
  return rpcOk(client, "get_device_approval", { p_request_id: requestId });
}

export function consumeApproval(
  client: SupabaseClient,
  requestId: string,
): Promise<{ status: string; sealedBundle: string | null }> {
  return rpcOk(client, "consume_device_approval", { p_request_id: requestId });
}

/** What the three steps after the request answer, for one that has to refuse them all. */
export async function laterStepCodes(client: SupabaseClient, requestId: string) {
  return {
    respond: await rpcErrorCode(client, "respond_device_approval", {
      p_request_id: requestId,
      p_approver_nonce: hex(32),
    }),
    reveal: await rpcErrorCode(client, "reveal_device_approval", {
      p_request_id: requestId,
      p_ephemeral_public_key: hex(32),
      p_requester_nonce: hex(32),
    }),
    fulfill: await rpcErrorCode(client, "fulfill_device_approval", {
      p_request_id: requestId,
      p_sealed_bundle: hex(32),
      p_account_generation: 1,
    }),
  };
}
