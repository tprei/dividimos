import { describe, expect, it } from "vitest";
import { hex, rpcErrorCode, rpcOk } from "@/test/e2ee-rpc-test-support";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { authenticateAs, createTestUsers, withPg } from "@/test/integration-helpers";

describe.skipIf(!isIntegrationTestReady)("device approval", () => {
  it("runs the commit-then-reveal lifecycle in order and returns the same receipt on retry", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);

    await expect(
      rpcErrorCode(client, "create_device_approval_request", {
        p_device_label: "Novo aparelho",
        p_commitment: hex(32),
      }),
    ).resolves.toBe("no_account_keys");

    await rpcOk(client, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Principal",
    });

    const commitment = hex(32);
    const request = await rpcOk<{ requestId: string; expiresAt: string }>(
      client,
      "create_device_approval_request",
      { p_device_label: "Novo aparelho", p_commitment: commitment },
    );
    expect(request.requestId).toBeDefined();

    expect(
      await rpcOk<{ status: string; approverNonce: string | null }>(client, "get_device_approval", {
        p_request_id: request.requestId,
      }),
    ).toEqual({ status: "awaiting_approver", approverNonce: null });

    const approverNonce = hex(32);
    await rpcOk(client, "respond_device_approval", {
      p_request_id: request.requestId,
      p_approver_nonce: approverNonce,
    });

    expect(
      await rpcOk<{ status: string; approverNonce: string | null }>(client, "get_device_approval", {
        p_request_id: request.requestId,
      }),
    ).toEqual({ status: "awaiting_reveal", approverNonce });

    const ephemeralPublicKey = hex(32);
    const requesterNonce = hex(32);
    await rpcOk(client, "reveal_device_approval", {
      p_request_id: request.requestId,
      p_ephemeral_public_key: ephemeralPublicKey,
      p_requester_nonce: requesterNonce,
    });

    expect(
      await rpcOk<{ status: string; approverNonce: string | null }>(client, "get_device_approval", {
        p_request_id: request.requestId,
      }),
    ).toEqual({ status: "awaiting_bundle", approverNonce });

    const listed = await rpcOk<
      Array<{
        id: string;
        deviceLabel: string;
        commitment: string;
        approverNonce: string | null;
        ephemeralPublicKey: string | null;
        requesterNonce: string | null;
        createdAt: string;
        expiresAt: string;
      }>
    >(client, "list_device_approval_requests", {});
    expect(listed).toEqual([
      {
        id: request.requestId,
        deviceLabel: "Novo aparelho",
        commitment,
        approverNonce,
        ephemeralPublicKey,
        requesterNonce,
        createdAt: expect.any(String),
        expiresAt: expect.any(String),
      },
    ]);

    const bundle = hex(512);
    await rpcOk(client, "fulfill_device_approval", {
      p_request_id: request.requestId,
      p_sealed_bundle: bundle,
      p_account_generation: 1,
    });

    expect(
      await rpcOk<{ status: string; approverNonce: string | null }>(client, "get_device_approval", {
        p_request_id: request.requestId,
      }),
    ).toEqual({ status: "approved", approverNonce });
    expect(await rpcOk(client, "list_device_approval_requests", {})).toEqual([]);

    const consumed = await rpcOk<{ status: string; sealedBundle: string | null }>(
      client,
      "consume_device_approval",
      { p_request_id: request.requestId },
    );
    expect(consumed).toEqual({ status: "approved", sealedBundle: bundle });

    await withPg(async (db) => {
      const row = await db.query<{
        consumed_at: string | null;
        sealed_bundle: string | null;
        approved_at: string | null;
        commitment: string;
        approver_nonce: string;
        ephemeral_public_key: string;
        requester_nonce: string;
      }>(
        "select consumed_at::text, sealed_bundle::text, approved_at::text, commitment::text, " +
          "approver_nonce::text, ephemeral_public_key::text, requester_nonce::text " +
          "from public.device_approval_requests where id = $1",
        [request.requestId],
      );
      expect(row.rows[0]).toMatchObject({
        commitment,
        approver_nonce: approverNonce,
        ephemeral_public_key: ephemeralPublicKey,
        requester_nonce: requesterNonce,
        approved_at: expect.any(String),
        consumed_at: expect.any(String),
        sealed_bundle: bundle,
      });
    });

    expect(
      await rpcOk<{ status: string; sealedBundle: string | null }>(
        client,
        "consume_device_approval",
        { p_request_id: request.requestId },
      ),
    ).toEqual({ status: "approved", sealedBundle: bundle });
  });

  it("rejects out-of-order steps and replays", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);

    await rpcOk(client, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Principal",
    });

    const request = await rpcOk<{ requestId: string }>(client, "create_device_approval_request", {
      p_device_label: "Fora de ordem",
      p_commitment: hex(32),
    });

    await expect(
      rpcErrorCode(client, "reveal_device_approval", {
        p_request_id: request.requestId,
        p_ephemeral_public_key: hex(32),
        p_requester_nonce: hex(32),
      }),
    ).resolves.toBe("invalid_operation");

    await expect(
      rpcErrorCode(client, "fulfill_device_approval", {
        p_request_id: request.requestId,
        p_sealed_bundle: hex(32),
        p_account_generation: 1,
      }),
    ).resolves.toBe("invalid_operation");

    await rpcOk(client, "respond_device_approval", {
      p_request_id: request.requestId,
      p_approver_nonce: hex(32),
    });

    await expect(
      rpcErrorCode(client, "respond_device_approval", {
        p_request_id: request.requestId,
        p_approver_nonce: hex(32),
      }),
    ).resolves.toBe("invalid_operation");

    await rpcOk(client, "reveal_device_approval", {
      p_request_id: request.requestId,
      p_ephemeral_public_key: hex(32),
      p_requester_nonce: hex(32),
    });

    await expect(
      rpcErrorCode(client, "reveal_device_approval", {
        p_request_id: request.requestId,
        p_ephemeral_public_key: hex(32),
        p_requester_nonce: hex(32),
      }),
    ).resolves.toBe("invalid_operation");

    await rpcOk(client, "fulfill_device_approval", {
      p_request_id: request.requestId,
      p_sealed_bundle: hex(64),
      p_account_generation: 1,
    });

    await expect(
      rpcErrorCode(client, "fulfill_device_approval", {
        p_request_id: request.requestId,
        p_sealed_bundle: hex(16),
        p_account_generation: 1,
      }),
    ).resolves.toBe("request_obsolete");
  });

  it("expires stale requests and isolates every step to the owner", async () => {
    const [user, stranger] = await createTestUsers(2);
    const client = authenticateAs(user);

    await rpcOk(client, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Principal",
    });

    const request = await rpcOk<{ requestId: string }>(client, "create_device_approval_request", {
      p_device_label: "Lento",
      p_commitment: hex(32),
    });

    const strangerClient = authenticateAs(stranger);
    await expect(
      rpcErrorCode(strangerClient, "get_device_approval", { p_request_id: request.requestId }),
    ).resolves.toBe("request_not_found");
    await expect(
      rpcErrorCode(strangerClient, "respond_device_approval", {
        p_request_id: request.requestId,
        p_approver_nonce: hex(32),
      }),
    ).resolves.toBe("request_not_found");
    await expect(
      rpcErrorCode(strangerClient, "reveal_device_approval", {
        p_request_id: request.requestId,
        p_ephemeral_public_key: hex(32),
        p_requester_nonce: hex(32),
      }),
    ).resolves.toBe("request_not_found");
    await expect(
      rpcErrorCode(strangerClient, "fulfill_device_approval", {
        p_request_id: request.requestId,
        p_sealed_bundle: hex(32),
        p_account_generation: 1,
      }),
    ).resolves.toBe("request_not_found");
    await expect(
      rpcErrorCode(strangerClient, "consume_device_approval", {
        p_request_id: request.requestId,
      }),
    ).resolves.toBe("request_not_found");
    expect(await rpcOk(strangerClient, "list_device_approval_requests", {})).toEqual([]);

    await rpcOk(client, "respond_device_approval", {
      p_request_id: request.requestId,
      p_approver_nonce: hex(32),
    });
    await rpcOk(client, "reveal_device_approval", {
      p_request_id: request.requestId,
      p_ephemeral_public_key: hex(32),
      p_requester_nonce: hex(32),
    });
    const bundle = hex(256);
    await rpcOk(client, "fulfill_device_approval", {
      p_request_id: request.requestId,
      p_sealed_bundle: bundle,
      p_account_generation: 1,
    });

    await withPg((db) =>
      db.query(
        "update public.device_approval_requests set expires_at = now() - interval '1 minute' where id = $1",
        [request.requestId],
      ),
    );

    expect(await rpcOk(client, "list_device_approval_requests", {})).toEqual([]);
    expect(
      await rpcOk<{ status: string; approverNonce: string | null }>(client, "get_device_approval", {
        p_request_id: request.requestId,
      }),
    ).toEqual({ status: "expired", approverNonce: expect.stringMatching(/^\\x/) });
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
    ).toEqual({ status: "expired", sealedBundle: null });

    await withPg(async (db) => {
      const row = await db.query<{
        sealed_bundle: string | null;
        consumed_at: string | null;
        approved_at: string | null;
      }>(
        "select sealed_bundle::text, consumed_at::text, approved_at::text " +
          "from public.device_approval_requests where id = $1",
        [request.requestId],
      );
      expect(row.rows[0]).toEqual({
        sealed_bundle: null,
        consumed_at: null,
        approved_at: expect.any(String),
      });
    });
  });

  it("purges expired requests when the owner creates a new one", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);

    await rpcOk(client, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Principal",
    });

    const stale = await rpcOk<{ requestId: string }>(client, "create_device_approval_request", {
      p_device_label: "Vencido",
      p_commitment: hex(32),
    });
    await withPg((db) =>
      db.query(
        "update public.device_approval_requests set expires_at = now() - interval '1 minute' where id = $1",
        [stale.requestId],
      ),
    );

    const fresh = await rpcOk<{ requestId: string }>(client, "create_device_approval_request", {
      p_device_label: "Novo",
      p_commitment: hex(32),
    });

    const rows = await withPg(async (db) =>
      db.query<{ id: string }>(
        "select id::text from public.device_approval_requests where user_id = $1",
        [user.id],
      ),
    );
    expect(rows.rows.map((r) => r.id)).toEqual([fresh.requestId]);
  });
});
