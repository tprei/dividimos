import { describe, expect, it } from "vitest";
import { registerKeys } from "@/lib/ledger/rpc-key-directory-test-support";
import { hex, rpcErrorCode, rpcOk } from "@/test/e2ee-rpc-test-support";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { authenticateAs, createTestUsers, withPg } from "@/test/integration-helpers";

describe.skipIf(!isIntegrationTestReady)("device approval", () => {
  it("returns the same sealed bundle to both of two concurrent consumes", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);

    await rpcOk(client, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Principal",
    });

    const request = await rpcOk<{ requestId: string }>(client, "create_device_approval_request", {
      p_device_label: "Corrida",
      p_commitment: hex(32),
    });
    await rpcOk(client, "respond_device_approval", {
      p_request_id: request.requestId,
      p_approver_nonce: hex(32),
    });
    await rpcOk(client, "reveal_device_approval", {
      p_request_id: request.requestId,
      p_ephemeral_public_key: hex(32),
      p_requester_nonce: hex(32),
    });
    const bundle = hex(512);
    await rpcOk(client, "fulfill_device_approval", {
      p_request_id: request.requestId,
      p_sealed_bundle: bundle,
      p_account_generation: 1,
    });

    const consume = () =>
      rpcOk<{ status: string; sealedBundle: string | null }>(client, "consume_device_approval", {
        p_request_id: request.requestId,
      });
    const outcomes = await Promise.all([consume(), consume()]);

    expect(outcomes).toEqual([
      { status: "approved", sealedBundle: bundle },
      { status: "approved", sealedBundle: bundle },
    ]);
  });

  it("drops a cancelled request from reads and refuses every later step", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);

    await rpcOk(client, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Principal",
    });

    const request = await rpcOk<{ requestId: string }>(client, "create_device_approval_request", {
      p_device_label: "Cancelado",
      p_commitment: hex(32),
    });

    await rpcOk(client, "cancel_device_approval", { p_request_id: request.requestId });

    expect(
      await rpcOk<{ status: string; approverNonce: string | null }>(client, "get_device_approval", {
        p_request_id: request.requestId,
      }),
    ).toEqual({ status: "cancelled", approverNonce: null });
    expect(await rpcOk(client, "list_device_approval_requests", {})).toEqual([]);
    await expect(
      rpcErrorCode(client, "respond_device_approval", {
        p_request_id: request.requestId,
        p_approver_nonce: hex(32),
      }),
    ).resolves.toBe("request_obsolete");
    await expect(
      rpcErrorCode(client, "reveal_device_approval", {
        p_request_id: request.requestId,
        p_ephemeral_public_key: hex(32),
        p_requester_nonce: hex(32),
      }),
    ).resolves.toBe("request_obsolete");
    await expect(
      rpcErrorCode(client, "fulfill_device_approval", {
        p_request_id: request.requestId,
        p_sealed_bundle: hex(32),
        p_account_generation: 1,
      }),
    ).resolves.toBe("request_obsolete");
    expect(
      await rpcOk<{ status: string; sealedBundle: string | null }>(
        client,
        "consume_device_approval",
        { p_request_id: request.requestId },
      ),
    ).toEqual({ status: "cancelled", sealedBundle: null });
  });

  it("closes a declined request for the approver and keeps it out of every read", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);

    await rpcOk(client, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Principal",
    });

    const request = await rpcOk<{ requestId: string }>(client, "create_device_approval_request", {
      p_device_label: "Recusado",
      p_commitment: hex(32),
    });
    const approverNonce = hex(32);
    await rpcOk(client, "respond_device_approval", {
      p_request_id: request.requestId,
      p_approver_nonce: approverNonce,
    });

    await rpcOk(client, "decline_device_approval", { p_request_id: request.requestId });

    expect(
      await rpcOk<{ status: string; approverNonce: string | null }>(client, "get_device_approval", {
        p_request_id: request.requestId,
      }),
    ).toEqual({ status: "declined", approverNonce });
    expect(await rpcOk(client, "list_device_approval_requests", {})).toEqual([]);
    await expect(
      rpcErrorCode(client, "respond_device_approval", {
        p_request_id: request.requestId,
        p_approver_nonce: hex(32),
      }),
    ).resolves.toBe("request_obsolete");
    await expect(
      rpcErrorCode(client, "reveal_device_approval", {
        p_request_id: request.requestId,
        p_ephemeral_public_key: hex(32),
        p_requester_nonce: hex(32),
      }),
    ).resolves.toBe("request_obsolete");
    await expect(
      rpcErrorCode(client, "fulfill_device_approval", {
        p_request_id: request.requestId,
        p_sealed_bundle: hex(32),
        p_account_generation: 1,
      }),
    ).resolves.toBe("request_obsolete");
    expect(
      await rpcOk<{ status: string; sealedBundle: string | null }>(
        client,
        "consume_device_approval",
        { p_request_id: request.requestId },
      ),
    ).toEqual({ status: "declined", sealedBundle: null });
  });

  it("refuses to decline a consumed request and keeps its receipt for a retry", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);

    await rpcOk(client, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Principal",
    });

    const request = await rpcOk<{ requestId: string }>(client, "create_device_approval_request", {
      p_device_label: "Consumido",
      p_commitment: hex(32),
    });
    await rpcOk(client, "respond_device_approval", {
      p_request_id: request.requestId,
      p_approver_nonce: hex(32),
    });
    await rpcOk(client, "reveal_device_approval", {
      p_request_id: request.requestId,
      p_ephemeral_public_key: hex(32),
      p_requester_nonce: hex(32),
    });
    const bundle = hex(128);
    await rpcOk(client, "fulfill_device_approval", {
      p_request_id: request.requestId,
      p_sealed_bundle: bundle,
      p_account_generation: 1,
    });
    expect(
      await rpcOk<{ status: string; sealedBundle: string | null }>(
        client,
        "consume_device_approval",
        { p_request_id: request.requestId },
      ),
    ).toEqual({ status: "approved", sealedBundle: bundle });

    await expect(
      rpcErrorCode(client, "decline_device_approval", { p_request_id: request.requestId }),
    ).resolves.toBe("request_obsolete");
    expect(
      await rpcOk<{ status: string; sealedBundle: string | null }>(
        client,
        "consume_device_approval",
        { p_request_id: request.requestId },
      ),
    ).toEqual({ status: "approved", sealedBundle: bundle });
  });

  it("lets only the owner cancel or decline, and cancels idempotently", async () => {
    const [user, stranger] = await createTestUsers(2);
    const client = authenticateAs(user);
    const strangerClient = authenticateAs(stranger);

    await rpcOk(client, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Principal",
    });

    const request = await rpcOk<{ requestId: string }>(client, "create_device_approval_request", {
      p_device_label: "Dono",
      p_commitment: hex(32),
    });

    await expect(
      rpcErrorCode(strangerClient, "cancel_device_approval", { p_request_id: request.requestId }),
    ).resolves.toBe("request_not_found");
    await expect(
      rpcErrorCode(strangerClient, "decline_device_approval", { p_request_id: request.requestId }),
    ).resolves.toBe("request_not_found");

    await rpcOk(client, "cancel_device_approval", { p_request_id: request.requestId });
    await rpcOk(client, "cancel_device_approval", { p_request_id: request.requestId });

    expect(
      await rpcOk<{ status: string; approverNonce: string | null }>(client, "get_device_approval", {
        p_request_id: request.requestId,
      }),
    ).toEqual({ status: "cancelled", approverNonce: null });
  });

  it("drops the sealed copy of an expired receipt on consume and reports consumed", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);

    await rpcOk(client, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Principal",
    });

    const request = await rpcOk<{ requestId: string }>(client, "create_device_approval_request", {
      p_device_label: "Expirado",
      p_commitment: hex(32),
    });
    await rpcOk(client, "respond_device_approval", {
      p_request_id: request.requestId,
      p_approver_nonce: hex(32),
    });
    await rpcOk(client, "reveal_device_approval", {
      p_request_id: request.requestId,
      p_ephemeral_public_key: hex(32),
      p_requester_nonce: hex(32),
    });
    await rpcOk(client, "fulfill_device_approval", {
      p_request_id: request.requestId,
      p_sealed_bundle: hex(128),
      p_account_generation: 1,
    });
    await rpcOk(client, "consume_device_approval", { p_request_id: request.requestId });

    await withPg((db) =>
      db.query(
        "update public.device_approval_requests set expires_at = now() - interval '1 minute' where id = $1",
        [request.requestId],
      ),
    );

    expect(
      await rpcOk<{ status: string; sealedBundle: string | null }>(
        client,
        "consume_device_approval",
        { p_request_id: request.requestId },
      ),
    ).toEqual({ status: "consumed", sealedBundle: null });

    await withPg(async (db) => {
      const row = await db.query<{ sealed_bundle: string | null; consumed_at: string | null }>(
        "select sealed_bundle::text, consumed_at::text " +
          "from public.device_approval_requests where id = $1",
        [request.requestId],
      );
      expect(row.rows[0]).toEqual({ sealed_bundle: null, consumed_at: expect.any(String) });
    });
  });

  it("rejects a superseded generation and keeps the request open", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);
    const { generation } = await registerKeys(client);

    const request = await rpcOk<{ requestId: string }>(client, "create_device_approval_request", {
      p_device_label: "Novo aparelho",
      p_commitment: hex(32),
    });
    const approverNonce = hex(32);
    await rpcOk(client, "respond_device_approval", {
      p_request_id: request.requestId,
      p_approver_nonce: approverNonce,
    });
    await rpcOk(client, "reveal_device_approval", {
      p_request_id: request.requestId,
      p_ephemeral_public_key: hex(32),
      p_requester_nonce: hex(32),
    });
    await registerKeys(client, "Segundo aparelho");

    await expect(
      rpcErrorCode(client, "fulfill_device_approval", {
        p_request_id: request.requestId,
        p_sealed_bundle: hex(512),
        p_account_generation: 0,
      }),
    ).resolves.toBe("invalid_argument");
    await expect(
      rpcErrorCode(client, "fulfill_device_approval", {
        p_request_id: request.requestId,
        p_sealed_bundle: hex(512),
        p_account_generation: generation,
      }),
    ).resolves.toBe("stale_account_key");

    expect(
      await rpcOk<{ status: string; approverNonce: string | null }>(client, "get_device_approval", {
        p_request_id: request.requestId,
      }),
    ).toEqual({ status: "awaiting_bundle", approverNonce });
  });
});
