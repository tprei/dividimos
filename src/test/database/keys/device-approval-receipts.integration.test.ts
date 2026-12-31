import { describe, expect, it } from "vitest";
import { registerKeys } from "@/test/rpc-key-directory-test-support";
import { hex, rpcErrorCode, rpcOk } from "@/test/e2ee-rpc-test-support";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { authenticateAs, createTestUsers, queryRows, withPg } from "@/test/integration-helpers";
import {
  approvalState,
  consumeApproval,
  fulfillApproval,
  laterStepCodes,
  requestApproval,
  respondApproval,
  revealedApproval,
} from "@/test/rpc-device-approval-test-support";

describe.skipIf(!isIntegrationTestReady)("device approval", () => {
  it("returns the same sealed bundle to both of two concurrent consumes", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);

    await registerKeys(client);

    const requestId = await revealedApproval(client, "Corrida");
    const bundle = hex(512);
    await fulfillApproval(client, requestId, bundle);

    const outcomes = await Promise.all([consumeApproval(client, requestId), consumeApproval(client, requestId)]);

    expect(outcomes).toEqual([
      { status: "approved", sealedBundle: bundle },
      { status: "approved", sealedBundle: bundle },
    ]);
  });

  it("drops a cancelled request from reads and refuses every later step", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);

    await registerKeys(client);

    const requestId = await requestApproval(client, "Cancelado");

    await rpcOk(client, "cancel_device_approval", { p_request_id: requestId });

    expect(await approvalState(client, requestId)).toEqual({ status: "cancelled", approverNonce: null });
    expect(await rpcOk(client, "list_device_approval_requests", {})).toEqual([]);
    expect(await laterStepCodes(client, requestId)).toEqual({
      respond: "request_obsolete",
      reveal: "request_obsolete",
      fulfill: "request_obsolete",
    });
    expect(await consumeApproval(client, requestId)).toEqual({ status: "cancelled", sealedBundle: null });
  });

  it("closes a declined request for the approver and keeps it out of every read", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);

    await registerKeys(client);

    const requestId = await requestApproval(client, "Recusado");
    const approverNonce = hex(32);
    await respondApproval(client, requestId, approverNonce);

    await rpcOk(client, "decline_device_approval", { p_request_id: requestId });

    expect(await approvalState(client, requestId)).toEqual({ status: "declined", approverNonce });
    expect(await rpcOk(client, "list_device_approval_requests", {})).toEqual([]);
    expect(await laterStepCodes(client, requestId)).toEqual({
      respond: "request_obsolete",
      reveal: "request_obsolete",
      fulfill: "request_obsolete",
    });
    expect(await consumeApproval(client, requestId)).toEqual({ status: "declined", sealedBundle: null });
  });

  it("refuses to decline a consumed request and keeps its receipt for a retry", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);

    await registerKeys(client);

    const requestId = await revealedApproval(client, "Consumido");
    const bundle = hex(128);
    await fulfillApproval(client, requestId, bundle);
    expect(await consumeApproval(client, requestId)).toEqual({ status: "approved", sealedBundle: bundle });

    await expect(rpcErrorCode(client, "decline_device_approval", { p_request_id: requestId })).resolves.toBe(
      "request_obsolete",
    );
    expect(await consumeApproval(client, requestId)).toEqual({ status: "approved", sealedBundle: bundle });
  });

  it("lets only the owner cancel or decline, and cancels idempotently", async () => {
    const [user, stranger] = await createTestUsers(2);
    const client = authenticateAs(user);
    const strangerClient = authenticateAs(stranger);

    await registerKeys(client);

    const requestId = await requestApproval(client, "Dono");

    await expect(rpcErrorCode(strangerClient, "cancel_device_approval", { p_request_id: requestId })).resolves.toBe(
      "request_not_found",
    );
    await expect(rpcErrorCode(strangerClient, "decline_device_approval", { p_request_id: requestId })).resolves.toBe(
      "request_not_found",
    );

    await rpcOk(client, "cancel_device_approval", { p_request_id: requestId });
    await rpcOk(client, "cancel_device_approval", { p_request_id: requestId });

    expect(await approvalState(client, requestId)).toEqual({ status: "cancelled", approverNonce: null });
  });

  it("drops the sealed copy of an expired receipt on consume and reports consumed", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);

    await registerKeys(client);

    const requestId = await revealedApproval(client, "Expirado");
    await fulfillApproval(client, requestId, hex(128));
    await consumeApproval(client, requestId);

    await withPg((db) =>
      db.query("update public.device_approval_requests set expires_at = now() - interval '1 minute' where id = $1", [
        requestId,
      ]),
    );

    expect(await consumeApproval(client, requestId)).toEqual({ status: "consumed", sealedBundle: null });

    const [row] = await queryRows<{ sealed_bundle: string | null; consumed_at: string | null }>(
      "select sealed_bundle::text, consumed_at::text " + "from public.device_approval_requests where id = $1",
      [requestId],
    );
    expect(row).toEqual({ sealed_bundle: null, consumed_at: expect.any(String) });
  });

  it("rejects a superseded generation and keeps the request open", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);
    const { generation } = await registerKeys(client);

    const requestId = await requestApproval(client, "Novo aparelho");
    const approverNonce = hex(32);
    await respondApproval(client, requestId, approverNonce);
    await rpcOk(client, "reveal_device_approval", {
      p_request_id: requestId,
      p_ephemeral_public_key: hex(32),
      p_requester_nonce: hex(32),
    });
    await registerKeys(client, "Segundo aparelho");

    await expect(
      rpcErrorCode(client, "fulfill_device_approval", {
        p_request_id: requestId,
        p_sealed_bundle: hex(512),
        p_account_generation: 0,
      }),
    ).resolves.toBe("invalid_argument");
    await expect(
      rpcErrorCode(client, "fulfill_device_approval", {
        p_request_id: requestId,
        p_sealed_bundle: hex(512),
        p_account_generation: generation,
      }),
    ).resolves.toBe("stale_account_key");

    expect(await approvalState(client, requestId)).toEqual({ status: "awaiting_bundle", approverNonce });
  });
});
