import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  acceptInvitation,
  authenticateAs,
  createGroup,
  createGroupWithMembers,
  createTestUser,
  createTestUsers,
  expectRpcError,
  signInSecondSession,
  type TestUser,
  withPg,
} from "@/test/integration-helpers";
import type { Database } from "@/types/database";

type RpcResult<T> = { data: T | null; error: { message: string } | null };

async function rpcOk<T>(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown>,
): Promise<T> {
  const { data, error } = (await client.rpc(fn, args)) as RpcResult<T>;
  if (error) {
    throw new Error(`${fn} failed: ${error.message}`);
  }
  return data as T;
}

async function rpcErrorCode(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown>,
): Promise<string> {
  return expectRpcError(Promise.resolve(client.rpc(fn, args)));
}

const hex = (bytes: number) => `\\x${randomBytes(bytes).toString("hex")}`;

interface KeyDirectoryRow {
  user_id: string;
  generation: number;
}

async function registerKeys(user: TestUser): Promise<SupabaseClient> {
  const client = authenticateAs(user);
  await rpcOk(client, "register_account_keys", {
    p_identity_public_key: hex(32),
    p_encryption_public_key: hex(32),
    p_endorsement: null,
    p_device_label: "Celular",
  });
  return client;
}

async function activeGenerations(userIds: string[]): Promise<Map<string, number>> {
  const rows = await withPg((db) =>
    db.query<KeyDirectoryRow>(
      "select user_id, generation from public.account_keys " +
        "where user_id = any($1::uuid[]) and superseded_at is null",
      [userIds],
    ),
  );
  return new Map(rows.rows.map((row) => [row.user_id, row.generation]));
}

function wrapSet(
  generations: Map<string, number>,
  epoch: number,
): Array<{ epoch: number; recipientId: string; recipientGeneration: number; sealed: string }> {
  return [...generations.entries()].map(([recipientId, recipientGeneration]) => ({
    epoch,
    recipientId,
    recipientGeneration,
    sealed: hex(48),
  }));
}

async function seedKeyring(groupId: string, creatorId: string, epoch = 1): Promise<void> {
  await withPg(async (db) => {
    await db.query(
      "insert into public.group_epochs (group_id, epoch, created_by) values ($1, $2, $3)",
      [groupId, epoch, creatorId],
    );
    await db.query("update public.groups set current_epoch = $2 where id = $1", [groupId, epoch]);
  });
}

async function seedWraps(
  groupId: string,
  epoch: number,
  creatorId: string,
  generations: Map<string, number>,
): Promise<void> {
  await withPg(async (db) => {
    for (const [recipientId, generation] of generations) {
      await db.query(
        "insert into public.keyring_wraps (group_id, epoch, recipient_id, recipient_generation, sealed, created_by) " +
          "values ($1, $2, $3, $4, $5, $6)",
        [groupId, epoch, recipientId, generation, hex(48), creatorId],
      );
    }
  });
}

const byUserId = (a: { userId: string }, b: { userId: string }) =>
  a.userId < b.userId ? -1 : 1;

const byGroupId = (a: { groupId: string }, b: { groupId: string }) =>
  a.groupId < b.groupId ? -1 : 1;

describe.skipIf(!isIntegrationTestReady)("group keyring RPC authorization", () => {
  it("denies every group keyring RPC to outsiders without an existence oracle", async () => {
    const [member, outsider] = await createTestUsers(2);
    const groupId = (await createGroup(member, "Grupo fechado", [])).groupId;
    await seedKeyring(groupId, member.id);

    const memberClient = authenticateAs(member);
    const outsiderClient = authenticateAs(outsider);
    const missingGroup = crypto.randomUUID();

    await expect(
      rpcErrorCode(outsiderClient, "initialize_group_keyring", {
        p_group_id: groupId,
        p_wraps: wrapSet(new Map(), 1),
      }),
    ).resolves.toBe("not_a_member");
    await expect(
      rpcErrorCode(outsiderClient, "upload_self_wraps", {
        p_group_id: groupId,
        p_wraps: wrapSet(new Map(), 1),
      }),
    ).resolves.toBe("not_a_member");
    await expect(
      rpcErrorCode(outsiderClient, "rotate_group_epoch", {
        p_group_id: groupId,
        p_expected_epoch: 1,
        p_wraps: wrapSet(new Map(), 2),
      }),
    ).resolves.toBe("not_a_member");
    await expect(
      rpcErrorCode(outsiderClient, "get_group_keyring_state", { p_group_id: groupId }),
    ).resolves.toBe("not_a_member");

    // A missing group must be indistinguishable from a real group the caller
    // does not belong to: one denial code, no existence oracle.
    await expect(
      rpcErrorCode(memberClient, "get_group_keyring_state", { p_group_id: missingGroup }),
    ).resolves.toBe("not_a_member");

    await expect(
      rpcErrorCode(outsiderClient, "fulfill_reshare", {
        p_group_id: groupId,
        p_user_id: member.id,
        p_generation: 1,
        p_wraps: [],
      }),
    ).resolves.toBe("not_a_member");
  });
});

describe.skipIf(!isIntegrationTestReady)("initialize_group_keyring", () => {
  it("stores epoch 1 wraps for every member's active generation exactly once", async () => {
    const [alice, bob] = await createTestUsers(2);
    const groupId = await createGroupWithMembers(alice, [bob]);
    await registerKeys(alice);
    await registerKeys(bob);

    const generations = await activeGenerations([alice.id, bob.id]);
    const aliceClient = authenticateAs(alice);

    await rpcOk(aliceClient, "initialize_group_keyring", {
      p_group_id: groupId,
      p_wraps: wrapSet(generations, 1),
    });

    const state = await rpcOk<{
      currentEpoch: number | null;
      rotationRequiredAt: string | null;
      members: Array<{ userId: string; status: string; generation: number | null }>;
      pending: Array<{ groupId: string; userId: string; generation: number }>;
      myWraps: Array<{ epoch: number; sealed: string }>;
    }>(aliceClient, "get_group_keyring_state", { p_group_id: groupId });

    expect(state.currentEpoch).toBe(1);
    expect(state.rotationRequiredAt).toBeNull();
    expect([...state.members].sort(byUserId)).toEqual(
      [
        { userId: alice.id, status: "accepted", generation: generations.get(alice.id) },
        { userId: bob.id, status: "accepted", generation: generations.get(bob.id) },
      ].sort(byUserId),
    );
    expect(state.pending).toEqual([]);
    expect(state.myWraps).toEqual([{ epoch: 1, sealed: expect.stringMatching(/^\\x[0-9a-f]+$/) }]);

    const rows = await withPg(async (db) => {
      const epochs = await db.query<{ epoch: number; created_by: string }>(
        "select epoch, created_by from public.group_epochs where group_id = $1",
        [groupId],
      );
      const wraps = await db.query<{ recipient_id: string; recipient_generation: number }>(
        "select recipient_id, recipient_generation from public.keyring_wraps where group_id = $1 order by recipient_id",
        [groupId],
      );
      return { epochs: epochs.rows, wraps: wraps.rows };
    });
    expect(rows.epochs).toEqual([{ epoch: 1, created_by: alice.id }]);
    expect(rows.wraps).toHaveLength(2);
  });

  it("rejects duplicate initialization, missing member keys, and incomplete sets", async () => {
    const [alice, bob, lateJoiner] = await createTestUsers(3);
    const client = authenticateAs(alice);

    const readyGroup = await createGroupWithMembers(alice, [bob]);
    await registerKeys(alice);
    await registerKeys(bob);
    const generations = await activeGenerations([alice.id, bob.id]);

    await rpcOk(client, "initialize_group_keyring", {
      p_group_id: readyGroup,
      p_wraps: wrapSet(generations, 1),
    });
    await expect(
      rpcErrorCode(client, "initialize_group_keyring", {
        p_group_id: readyGroup,
        p_wraps: wrapSet(generations, 1),
      }),
    ).resolves.toBe("keyring_exists");

    const pendingGroup = await createGroupWithMembers(alice, [lateJoiner]);
    await expect(
      rpcErrorCode(client, "initialize_group_keyring", {
        p_group_id: pendingGroup,
        p_wraps: wrapSet(generations, 1),
      }),
    ).resolves.toBe("recipient_has_no_keys");

    await registerKeys(lateJoiner);
    const fullGenerations = await activeGenerations([alice.id, bob.id, lateJoiner.id]);

    await expect(
      rpcErrorCode(client, "initialize_group_keyring", {
        p_group_id: pendingGroup,
        p_wraps: wrapSet(generations, 1),
      }),
    ).resolves.toBe("incomplete_wraps");

    const withDuplicate = [
      ...wrapSet(fullGenerations, 1),
      { epoch: 1, recipientId: bob.id, recipientGeneration: 1, sealed: hex(48) },
    ];
    await expect(
      rpcErrorCode(client, "initialize_group_keyring", {
        p_group_id: pendingGroup,
        p_wraps: withDuplicate,
      }),
    ).resolves.toBe("incomplete_wraps");

    await expect(
      rpcErrorCode(client, "initialize_group_keyring", {
        p_group_id: pendingGroup,
        p_wraps: wrapSet(fullGenerations, 2),
      }),
    ).resolves.toBe("incomplete_wraps");
  });

  it("completeness needs one wrap per member, not two generations of one member", async () => {
    const [alice, bob] = await createTestUsers(2);
    const groupId = await createGroupWithMembers(alice, [bob]);
    const aliceClient = await registerKeys(alice);
    await registerKeys(bob);
    const firstGenerations = await activeGenerations([alice.id, bob.id]);

    await rpcOk(aliceClient, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Segunda geração",
    });
    const aliceSecondGeneration = (await activeGenerations([alice.id])).get(alice.id)!;

    const twoGenerationsOfAlice = [
      {
        epoch: 1,
        recipientId: alice.id,
        recipientGeneration: firstGenerations.get(alice.id)!,
        sealed: hex(48),
      },
      {
        epoch: 1,
        recipientId: alice.id,
        recipientGeneration: aliceSecondGeneration,
        sealed: hex(48),
      },
    ];
    await expect(
      rpcErrorCode(aliceClient, "initialize_group_keyring", {
        p_group_id: groupId,
        p_wraps: twoGenerationsOfAlice,
      }),
    ).resolves.toBe("incomplete_wraps");

    const group = await withPg((db) =>
      db.query<{ current_epoch: number | null }>(
        "select current_epoch from public.groups where id = $1",
        [groupId],
      ),
    );
    expect(group.rows[0].current_epoch).toBeNull();

    const duplicatedRecipient = [
      {
        epoch: 1,
        recipientId: alice.id,
        recipientGeneration: firstGenerations.get(alice.id)!,
        sealed: hex(48),
      },
      {
        epoch: 1,
        recipientId: alice.id,
        recipientGeneration: firstGenerations.get(alice.id)!,
        sealed: hex(48),
      },
      {
        epoch: 1,
        recipientId: bob.id,
        recipientGeneration: firstGenerations.get(bob.id)!,
        sealed: hex(48),
      },
    ];
    await expect(
      rpcErrorCode(aliceClient, "initialize_group_keyring", {
        p_group_id: groupId,
        p_wraps: duplicatedRecipient,
      }),
    ).resolves.toBe("incomplete_wraps");

    const rotateGroupId = await createGroupWithMembers(alice, [bob], "Outro grupo");
    await seedKeyring(rotateGroupId, alice.id);
    await seedWraps(rotateGroupId, 1, alice.id, firstGenerations);
    await expect(
      rpcErrorCode(aliceClient, "rotate_group_epoch", {
        p_group_id: rotateGroupId,
        p_expected_epoch: 1,
        p_wraps: twoGenerationsOfAlice.map((w) => ({ ...w, epoch: 2 })),
      }),
    ).resolves.toBe("incomplete_wraps");
  });
});

describe.skipIf(!isIntegrationTestReady)("upload_self_wraps", () => {
  it("accepts only the caller's own wraps for their active generation", async () => {
    const [alice, bob] = await createTestUsers(2);
    const groupId = await createGroupWithMembers(alice, [bob]);
    await registerKeys(alice);
    await registerKeys(bob);
    const generations = await activeGenerations([alice.id, bob.id]);
    await seedKeyring(groupId, alice.id);

    const aliceClient = authenticateAs(alice);
    const aliceGeneration = generations.get(alice.id)!;

    await expect(
      rpcErrorCode(aliceClient, "upload_self_wraps", {
        p_group_id: groupId,
        p_wraps: [
          {
            epoch: 1,
            recipientId: bob.id,
            recipientGeneration: generations.get(bob.id),
            sealed: hex(48),
          },
        ],
      }),
    ).resolves.toBe("invalid_argument");

    await expect(
      rpcErrorCode(aliceClient, "upload_self_wraps", {
        p_group_id: groupId,
        p_wraps: [
          {
            epoch: 1,
            recipientId: alice.id,
            recipientGeneration: aliceGeneration + 3,
            sealed: hex(48),
          },
        ],
      }),
    ).resolves.toBe("invalid_argument");

    await expect(
      rpcErrorCode(aliceClient, "upload_self_wraps", {
        p_group_id: groupId,
        p_wraps: [
          { epoch: 9, recipientId: alice.id, recipientGeneration: aliceGeneration, sealed: hex(48) },
        ],
      }),
    ).resolves.toBe("invalid_argument");

    await expect(
      rpcErrorCode(aliceClient, "upload_self_wraps", {
        p_group_id: groupId,
        p_wraps: [
          { epoch: 1, recipientId: alice.id, recipientGeneration: aliceGeneration, sealed: hex(48) },
          { epoch: 1, recipientId: alice.id, recipientGeneration: aliceGeneration, sealed: hex(48) },
        ],
      }),
    ).resolves.toBe("invalid_argument");

    await rpcOk(aliceClient, "upload_self_wraps", {
      p_group_id: groupId,
      p_wraps: [
        { epoch: 1, recipientId: alice.id, recipientGeneration: aliceGeneration, sealed: hex(48) },
      ],
    });

    const state = await rpcOk<{ myWraps: Array<{ epoch: number; sealed: string }> }>(
      aliceClient,
      "get_group_keyring_state",
      { p_group_id: groupId },
    );
    expect(state.myWraps).toEqual([{ epoch: 1, sealed: expect.stringMatching(/^\\x/) }]);
  });

  it("rejects a caller with no registered keys", async () => {
    const [alice, keyless] = await createTestUsers(2);
    const groupId = await createGroupWithMembers(alice, [keyless]);
    await registerKeys(alice);
    await seedKeyring(groupId, alice.id);

    await expect(
      rpcErrorCode(authenticateAs(keyless), "upload_self_wraps", {
        p_group_id: groupId,
        p_wraps: [{ epoch: 1, recipientId: keyless.id, recipientGeneration: 1, sealed: hex(48) }],
      }),
    ).resolves.toBe("no_account_keys");
  });
});

describe.skipIf(!isIntegrationTestReady)("rotate_group_epoch", () => {
  it("rejects stale epochs and incomplete wrap sets", async () => {
    const [alice, bob] = await createTestUsers(2);
    const groupId = await createGroupWithMembers(alice, [bob]);
    await registerKeys(alice);
    await registerKeys(bob);
    const generations = await activeGenerations([alice.id, bob.id]);
    await seedKeyring(groupId, alice.id);

    const client = authenticateAs(alice);
    await expect(
      rpcErrorCode(client, "rotate_group_epoch", {
        p_group_id: groupId,
        p_expected_epoch: 5,
        p_wraps: wrapSet(generations, 2),
      }),
    ).resolves.toBe("stale_epoch");

    await expect(
      rpcErrorCode(client, "rotate_group_epoch", {
        p_group_id: groupId,
        p_expected_epoch: 1,
        p_wraps: wrapSet(new Map([[alice.id, generations.get(alice.id)!]]), 2),
      }),
    ).resolves.toBe("incomplete_wraps");
  });

  it("bumps the epoch, retires the invite link and broadcasts keyring", async () => {
    const [alice, bob] = await createTestUsers(2);
    const groupId = await createGroupWithMembers(alice, [bob]);
    await registerKeys(alice);
    await registerKeys(bob);
    const generations = await activeGenerations([alice.id, bob.id]);
    await seedKeyring(groupId, alice.id);
    await seedWraps(groupId, 1, alice.id, generations);

    const client = authenticateAs(alice);
    await rpcOk(client, "create_invite_link", {
      p_group_id: groupId,
      p_sealed_keyring: `\\x${"ab".repeat(120)}`,
    });

    await withPg((db) =>
      db.query("update public.groups set rotation_required_at = now() where id = $1", [groupId]),
    );

    const rotated = await rpcOk<{ epoch: number }>(client, "rotate_group_epoch", {
      p_group_id: groupId,
      p_expected_epoch: 1,
      p_wraps: wrapSet(generations, 2),
    });
    expect(rotated.epoch).toBe(2);

    const after = await withPg(async (db) => {
      const group = await db.query<{
        current_epoch: number;
        rotation_required_at: string | null;
      }>("select current_epoch, rotation_required_at::text from public.groups where id = $1", [
        groupId,
      ]);
      const links = await db.query<{ is_active: boolean }>(
        "select is_active from public.group_invite_links where group_id = $1",
        [groupId],
      );
      const wraps = await db.query<{ epoch: number; recipient_id: string }>(
        "select epoch, recipient_id from public.keyring_wraps where group_id = $1 order by epoch, recipient_id",
        [groupId],
      );
      const events = await db.query<{ event: string }>(
        "select event from realtime.messages where topic = $1 and event = 'keyring'",
        [`group:${groupId}`],
      );
      return {
        group: group.rows[0],
        links: links.rows,
        wraps: wraps.rows,
        keyringEvents: events.rowCount,
      };
    });

    expect(after.group.current_epoch).toBe(2);
    expect(after.group.rotation_required_at).toBeNull();
    expect(after.links).toEqual([{ is_active: false }]);
    expect(after.wraps.filter((w) => w.epoch === 2)).toHaveLength(2);
    expect(after.keyringEvents).toBeGreaterThan(0);

    const state = await rpcOk<{ currentEpoch: number; myWraps: Array<{ epoch: number }> }>(
      client,
      "get_group_keyring_state",
      { p_group_id: groupId },
    );
    expect(state.currentEpoch).toBe(2);
    expect(state.myWraps.map((w) => w.epoch)).toEqual([1, 2]);
  });

  it("rate limits rotation per group, shared by every caller", async () => {
    const [alice, bob] = await createTestUsers(2);
    const groupId = await createGroupWithMembers(alice, [bob]);
    const otherGroupId = await createGroupWithMembers(alice, [bob], "Outro grupo");
    await registerKeys(alice);
    await registerKeys(bob);
    const generations = await activeGenerations([alice.id, bob.id]);
    await seedKeyring(groupId, alice.id);
    await seedWraps(groupId, 1, alice.id, generations);
    await seedKeyring(otherGroupId, alice.id);
    await seedWraps(otherGroupId, 1, alice.id, generations);

    await withPg((db) =>
      db.query(
        "insert into public.rate_limit_counters (bucket, subject, window_start, count) " +
          "values ('keyring.rotate', $1, now(), 12) " +
          "on conflict (bucket, subject) do update set count = 12, window_start = now()",
        [groupId],
      ),
    );

    await expect(
      rpcErrorCode(authenticateAs(alice), "rotate_group_epoch", {
        p_group_id: groupId,
        p_expected_epoch: 1,
        p_wraps: wrapSet(generations, 2),
      }),
    ).resolves.toBe("rotate_rate_limited");

    // The budget belongs to the group: a second caller shares the exhaustion.
    await expect(
      rpcErrorCode(authenticateAs(bob), "rotate_group_epoch", {
        p_group_id: groupId,
        p_expected_epoch: 1,
        p_wraps: wrapSet(generations, 2),
      }),
    ).resolves.toBe("rotate_rate_limited");

    await rpcOk(authenticateAs(alice), "rotate_group_epoch", {
      p_group_id: otherGroupId,
      p_expected_epoch: 1,
      p_wraps: wrapSet(generations, 2),
    });

    await withPg((db) =>
      db.query(
        "update public.rate_limit_counters set window_start = now() - interval '25 hours' " +
          "where bucket = 'keyring.rotate' and subject = $1",
        [groupId],
      ),
    );

    await rpcOk(authenticateAs(alice), "rotate_group_epoch", {
      p_group_id: groupId,
      p_expected_epoch: 1,
      p_wraps: wrapSet(generations, 2),
    });
  });

  it("accepts wraps sealed to a member's trusted old generation on rotate", async () => {
    const [alice, bob] = await createTestUsers(2);
    const groupId = await createGroupWithMembers(alice, [bob]);
    await registerKeys(alice);
    const bobClient = await registerKeys(bob);
    const generations = await activeGenerations([alice.id, bob.id]);
    await seedKeyring(groupId, alice.id);
    await seedWraps(groupId, 1, alice.id, generations);

    const bobOldGeneration = generations.get(bob.id)!;
    await rpcOk(bobClient, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Aparelho novo",
    });

    // The server cannot verify signatures, so any registered generation of a
    // member is a valid wrap target; trusting it is the client's decision.
    const rotated = await rpcOk<{ epoch: number }>(authenticateAs(alice), "rotate_group_epoch", {
      p_group_id: groupId,
      p_expected_epoch: 1,
      p_wraps: [
        {
          epoch: 2,
          recipientId: alice.id,
          recipientGeneration: generations.get(alice.id)!,
          sealed: hex(48),
        },
        { epoch: 2, recipientId: bob.id, recipientGeneration: bobOldGeneration, sealed: hex(48) },
      ],
    });
    expect(rotated.epoch).toBe(2);

    const stored = await withPg(async (db) => {
      const bobWraps = await db.query<{ recipient_generation: number }>(
        "select recipient_generation from public.keyring_wraps where group_id = $1 and epoch = 2 and recipient_id = $2",
        [groupId, bob.id],
      );
      return bobWraps.rows;
    });
    expect(stored).toEqual([{ recipient_generation: bobOldGeneration }]);

    // bob's active generation has no wrap in the new epoch, so he stays
    // pending for a reshare; alice's does not. His own view never lists him.
    const bobState = await rpcOk<{ myWraps: Array<unknown>; pending: Array<unknown> }>(
      bobClient,
      "get_group_keyring_state",
      { p_group_id: groupId },
    );
    expect(bobState.myWraps).toEqual([]);
    expect(bobState.pending).toEqual([]);

    const bobNewGeneration = (await activeGenerations([bob.id])).get(bob.id)!;
    const aliceState = await rpcOk<{
      pending: Array<{ groupId: string; userId: string; generation: number }>;
    }>(authenticateAs(alice), "get_group_keyring_state", { p_group_id: groupId });
    expect(aliceState.pending).toEqual([{ groupId, userId: bob.id, generation: bobNewGeneration }]);
  });

  it("rotate refuses beyond 1000 epochs", async () => {
    const [alice, bob] = await createTestUsers(2);
    const groupId = await createGroupWithMembers(alice, [bob]);
    await registerKeys(alice);
    await registerKeys(bob);
    const generations = await activeGenerations([alice.id, bob.id]);
    await seedKeyring(groupId, alice.id);
    await seedWraps(groupId, 1, alice.id, generations);

    await withPg(async (db) => {
      await db.query("update public.groups set current_epoch = 999 where id = $1", [groupId]);
      await db.query(
        "insert into public.group_epochs (group_id, epoch, created_by) values ($1, 999, $2)",
        [groupId, alice.id],
      );
    });

    const rotated = await rpcOk<{ epoch: number }>(authenticateAs(alice), "rotate_group_epoch", {
      p_group_id: groupId,
      p_expected_epoch: 999,
      p_wraps: wrapSet(generations, 1000),
    });
    expect(rotated.epoch).toBe(1000);

    await withPg((db) =>
      db.query("update public.groups set current_epoch = 1000 where id = $1", [groupId]),
    );

    await expect(
      rpcErrorCode(authenticateAs(alice), "rotate_group_epoch", {
        p_group_id: groupId,
        p_expected_epoch: 1000,
        p_wraps: wrapSet(generations, 1001),
      }),
    ).resolves.toBe("epoch_limit");
  });
});

describe.skipIf(!isIntegrationTestReady)("reshare requests", () => {
  it("derives pending state, lets a peer fulfill it and proves the re-share retry", async () => {
    const [alice, bob, carol] = await createTestUsers(3);
    const groupId = await createGroupWithMembers(alice, [bob, carol]);
    await registerKeys(alice);
    const bobClient = await registerKeys(bob);
    const carolClient = await registerKeys(carol);
    const firstGenerations = await activeGenerations([alice.id, bob.id, carol.id]);
    await seedKeyring(groupId, alice.id);
    await seedWraps(groupId, 1, alice.id, firstGenerations);

    const aliceClient = authenticateAs(alice);
    await rpcOk(aliceClient, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Aparelho novo",
    });
    const resharedGeneration = (await activeGenerations([alice.id])).get(alice.id)!;

    // Pending is derived, not stored: bob sees alice waiting at her new
    // active generation; alice never sees herself.
    const bobView = () =>
      rpcOk<{ pending: Array<{ groupId: string; userId: string; generation: number }> }>(
        bobClient,
        "get_group_keyring_state",
        { p_group_id: groupId },
      );
    expect(await bobView()).toMatchObject({
      pending: [{ groupId, userId: alice.id, generation: resharedGeneration }],
    });
    const aliceView = await rpcOk<{ pending: Array<unknown> }>(
      aliceClient,
      "get_group_keyring_state",
      { p_group_id: groupId },
    );
    expect(aliceView.pending).toEqual([]);

    const carolView = await rpcOk<{
      pending: Array<{ groupId: string; userId: string; generation: number }>;
    }>(carolClient, "get_group_keyring_state", { p_group_id: groupId });
    expect(carolView.pending).toEqual([{ groupId, userId: alice.id, generation: resharedGeneration }]);

    const wrapsFor = (generation: number) => [
      { epoch: 1, recipientId: alice.id, recipientGeneration: generation, sealed: hex(48) },
    ];

    await expect(
      rpcErrorCode(aliceClient, "fulfill_reshare", {
        p_group_id: groupId,
        p_user_id: alice.id,
        p_generation: resharedGeneration,
        p_wraps: wrapsFor(resharedGeneration),
      }),
    ).resolves.toBe("invalid_operation");

    await expect(
      rpcErrorCode(bobClient, "fulfill_reshare", {
        p_group_id: groupId,
        p_user_id: alice.id,
        p_generation: firstGenerations.get(alice.id)!,
        p_wraps: wrapsFor(firstGenerations.get(alice.id)!),
      }),
    ).resolves.toBe("request_obsolete");

    await expect(
      rpcErrorCode(bobClient, "fulfill_reshare", {
        p_group_id: groupId,
        p_user_id: alice.id,
        p_generation: resharedGeneration,
        p_wraps: [],
      }),
    ).resolves.toBe("incomplete_wraps");

    await rpcOk(bobClient, "fulfill_reshare", {
      p_group_id: groupId,
      p_user_id: alice.id,
      p_generation: resharedGeneration,
      p_wraps: wrapsFor(resharedGeneration),
    });

    const stored = await withPg(async (db) => {
      const wraps = await db.query<{ recipient_generation: number; epoch: number }>(
        "select recipient_generation, epoch from public.keyring_wraps where group_id = $1 and recipient_id = $2 order by epoch, recipient_generation",
        [groupId, alice.id],
      );
      const events = await db.query<{ event: string }>(
        "select event from realtime.messages where topic = $1 and event = 'keyring'",
        [`group:${groupId}`],
      );
      return { wraps: wraps.rows, keyringEvents: events.rowCount };
    });
    expect(stored.wraps).toEqual([
      { recipient_generation: firstGenerations.get(alice.id), epoch: 1 },
      { recipient_generation: resharedGeneration, epoch: 1 },
    ]);
    expect(stored.keyringEvents).toBeGreaterThan(0);

    expect((await bobView()).pending).toEqual([]);

    await expect(
      rpcErrorCode(bobClient, "fulfill_reshare", {
        p_group_id: groupId,
        p_user_id: alice.id,
        p_generation: resharedGeneration,
        p_wraps: wrapsFor(resharedGeneration),
      }),
    ).resolves.toBe("request_obsolete");

    // Discarding records the authors of the discarded wraps: the recorded
    // author is barred, another peer can still re-fulfill.
    await rpcOk(aliceClient, "discard_my_wraps", { p_group_id: groupId });
    const discards = await withPg((db) =>
      db.query<{ user_id: string; generation: number; fulfilled_by: string }>(
        "select user_id, generation, fulfilled_by from public.keyring_discards " +
          "where group_id = $1 and user_id = $2",
        [groupId, alice.id],
      ),
    );
    expect(discards.rows).toEqual([
      { user_id: alice.id, generation: resharedGeneration, fulfilled_by: bob.id },
    ]);
    expect(await bobView()).toMatchObject({
      pending: [{ groupId, userId: alice.id, generation: resharedGeneration }],
    });

    await expect(
      rpcErrorCode(bobClient, "fulfill_reshare", {
        p_group_id: groupId,
        p_user_id: alice.id,
        p_generation: resharedGeneration,
        p_wraps: wrapsFor(resharedGeneration),
      }),
    ).resolves.toBe("invalid_operation");

    await rpcOk(carolClient, "fulfill_reshare", {
      p_group_id: groupId,
      p_user_id: alice.id,
      p_generation: resharedGeneration,
      p_wraps: wrapsFor(resharedGeneration),
    });
    expect((await bobView()).pending).toEqual([]);

    // Drift is refused without leaking stale key material: an old generation
    // and an endorsed key both report obsolete.
    await rpcOk(aliceClient, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Outro aparelho",
    });
    await expect(
      rpcErrorCode(bobClient, "fulfill_reshare", {
        p_group_id: groupId,
        p_user_id: alice.id,
        p_generation: resharedGeneration,
        p_wraps: wrapsFor(resharedGeneration),
      }),
    ).resolves.toBe("request_obsolete");

    await rpcOk(aliceClient, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: hex(64),
      p_device_label: "Endossado",
    });
    const endorsedGeneration = (await activeGenerations([alice.id])).get(alice.id)!;
    const endorsedView = await rpcOk<{
      pending: Array<{ groupId: string; userId: string; generation: number }>;
    }>(bobClient, "get_group_keyring_state", { p_group_id: groupId });
    expect(endorsedView.pending).toEqual([
      { groupId, userId: alice.id, generation: endorsedGeneration },
    ]);

    await rpcOk(bobClient, "fulfill_reshare", {
      p_group_id: groupId,
      p_user_id: alice.id,
      p_generation: endorsedGeneration,
      p_wraps: wrapsFor(endorsedGeneration),
    });
    const endorsedWraps = await withPg((db) =>
      db.query<{ recipient_generation: number }>(
        "select recipient_generation from public.keyring_wraps " +
          "where group_id = $1 and recipient_id = $2 and recipient_generation = $3",
        [groupId, alice.id, endorsedGeneration],
      ),
    );
    expect(endorsedWraps.rows).toEqual([{ recipient_generation: endorsedGeneration }]);
    expect((await bobView()).pending).toEqual([]);
  });

  it("serves groups, wraps and pending peers across groups", async () => {
    const [alice] = await createTestUsers(1);
    const otherGroupId = await createGroupWithMembers(alice, []);
    await registerKeys(alice);
    const generation = (await activeGenerations([alice.id])).get(alice.id)!;

    const groupId = await createGroupWithMembers(alice, []);
    await seedKeyring(groupId, alice.id);
    await seedWraps(groupId, 1, alice.id, new Map([[alice.id, generation]]));
    await seedKeyring(otherGroupId, alice.id);
    await seedWraps(otherGroupId, 1, alice.id, new Map([[alice.id, generation]]));

    const state = await rpcOk<{
      groups: Array<{ groupId: string; currentEpoch: number; rotationRequiredAt: string | null }>;
      wraps: Array<{ groupId: string; epoch: number; sealed: string }>;
      pending: Array<{ groupId: string; userId: string; generation: number }>;
      epochs: Array<unknown>;
    }>(authenticateAs(alice), "get_my_keyring_state", {});
    expect([...state.groups].sort(byGroupId)).toEqual(
      [
        { groupId, currentEpoch: 1, rotationRequiredAt: null },
        { groupId: otherGroupId, currentEpoch: 1, rotationRequiredAt: null },
      ].sort(byGroupId),
    );
    expect([...state.wraps].sort(byGroupId)).toEqual(
      [
        { groupId, epoch: 1, sealed: expect.stringMatching(/^\\x/) },
        { groupId: otherGroupId, epoch: 1, sealed: expect.stringMatching(/^\\x/) },
      ].sort(byGroupId),
    );
    expect(state.pending).toEqual([]);
    expect(state.epochs).toEqual([]);
    const groupRead = await rpcOk<{ epochs: Array<unknown> }>(authenticateAs(alice), "get_group_keyring_state", {
      p_group_id: groupId,
    });
    expect(groupRead.epochs).toEqual([]);

    const keylessUser = await createTestUser();
    expect(await rpcOk(authenticateAs(keylessUser), "get_my_keyring_state", {})).toEqual({
      groups: [],
      wraps: [],
      pending: [],
      epochs: [],
    });
  });

  it("pending covers generation 1 and endorsed keys and discard bars the recorded author", async () => {
    const [alice, bob, carol, dave] = await createTestUsers(4);
    const groupId = (await createGroup(alice, "Grupo teste", [bob.id, carol.id, dave.id])).groupId;
    await acceptInvitation(bob, groupId);
    await acceptInvitation(carol, groupId);
    const aliceClient = await registerKeys(alice);
    const bobClient = await registerKeys(bob);
    await registerKeys(carol);
    const generations = await activeGenerations([alice.id, bob.id, carol.id]);
    await seedKeyring(groupId, alice.id);
    await seedWraps(groupId, 1, carol.id, generations);

    const bobGeneration = generations.get(bob.id)!;
    await rpcOk(bobClient, "discard_my_wraps", { p_group_id: groupId });
    const discards = await withPg((db) =>
      db.query<{ user_id: string; generation: number; fulfilled_by: string }>(
        "select user_id, generation, fulfilled_by from public.keyring_discards " +
          "where group_id = $1 and user_id = $2",
        [groupId, bob.id],
      ),
    );
    expect(discards.rows).toEqual([
      { user_id: bob.id, generation: bobGeneration, fulfilled_by: carol.id },
    ]);

    const alicePending = () =>
      rpcOk<{ pending: Array<{ groupId: string; userId: string; generation: number }> }>(
        aliceClient,
        "get_group_keyring_state",
        { p_group_id: groupId },
      );
    expect(await alicePending()).toMatchObject({
      pending: [{ groupId, userId: bob.id, generation: bobGeneration }],
    });

    const daveView = await rpcOk<{ pending: Array<unknown> }>(
      authenticateAs(dave),
      "get_group_keyring_state",
      { p_group_id: groupId },
    );
    expect(daveView.pending).toEqual([]);

    const wrapsFor = (generation: number) => [
      { epoch: 1, recipientId: bob.id, recipientGeneration: generation, sealed: hex(48) },
    ];

    await rpcOk(aliceClient, "fulfill_reshare", {
      p_group_id: groupId,
      p_user_id: bob.id,
      p_generation: bobGeneration,
      p_wraps: wrapsFor(bobGeneration),
    });
    expect((await alicePending()).pending).toEqual([]);

    await rpcOk(bobClient, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: hex(64),
      p_device_label: "Endossado",
    });
    const bobSecondGeneration = (await activeGenerations([bob.id])).get(bob.id)!;
    expect(await alicePending()).toMatchObject({
      pending: [{ groupId, userId: bob.id, generation: bobSecondGeneration }],
    });

    await rpcOk(aliceClient, "fulfill_reshare", {
      p_group_id: groupId,
      p_user_id: bob.id,
      p_generation: bobSecondGeneration,
      p_wraps: wrapsFor(bobSecondGeneration),
    });
    const stored = await withPg((db) =>
      db.query<{ recipient_generation: number }>(
        "select recipient_generation from public.keyring_wraps " +
          "where group_id = $1 and recipient_id = $2 order by recipient_generation",
        [groupId, bob.id],
      ),
    );
    expect(stored.rows).toEqual([
      { recipient_generation: bobGeneration },
      { recipient_generation: bobSecondGeneration },
    ]);
    expect((await alicePending()).pending).toEqual([]);

    await rpcOk(bobClient, "discard_my_wraps", { p_group_id: groupId });
    const secondDiscards = await withPg((db) =>
      db.query<{ user_id: string; generation: number; fulfilled_by: string }>(
        "select user_id, generation, fulfilled_by from public.keyring_discards " +
          "where group_id = $1 and user_id = $2 order by generation",
        [groupId, bob.id],
      ),
    );
    expect(secondDiscards.rows).toEqual([
      { user_id: bob.id, generation: bobGeneration, fulfilled_by: carol.id },
      { user_id: bob.id, generation: bobSecondGeneration, fulfilled_by: alice.id },
    ]);

    await expect(
      rpcErrorCode(aliceClient, "fulfill_reshare", {
        p_group_id: groupId,
        p_user_id: bob.id,
        p_generation: bobSecondGeneration,
        p_wraps: wrapsFor(bobSecondGeneration),
      }),
    ).resolves.toBe("invalid_operation");

    // The bar is per (group, user, generation): alice can still fulfill a
    // later generation of the same member.
    await rpcOk(bobClient, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Terceiro",
    });
    const bobThirdGeneration = (await activeGenerations([bob.id])).get(bob.id)!;
    await rpcOk(aliceClient, "fulfill_reshare", {
      p_group_id: groupId,
      p_user_id: bob.id,
      p_generation: bobThirdGeneration,
      p_wraps: wrapsFor(bobThirdGeneration),
    });
  });
});

describe.skipIf(!isIntegrationTestReady)("revoke_device rotation flag", () => {
  it("revokes a second session's device and flags accepted and invited keyringed groups", async () => {
    const [alice, peer] = await createTestUsers(2);
    const acceptedGroupId = await createGroupWithMembers(alice, [peer]);
    const invitedGroupId = (await createGroup(peer, "Só convite", [alice.id])).groupId;
    await registerKeys(alice);

    const generations = await activeGenerations([alice.id]);
    await seedKeyring(acceptedGroupId, peer.id);
    await seedWraps(
      acceptedGroupId,
      1,
      peer.id,
      new Map([[alice.id, generations.get(alice.id)!]]),
    );
    await seedKeyring(invitedGroupId, peer.id);

    // The caller's own session cannot be revoked (invalid_operation, covered
    // by the device tests), so a second signed-in device provides the target.
    const client = authenticateAs(alice);
    const second = await signInSecondSession(alice);
    const device = await rpcOk<{ deviceId: string }>(second, "register_device", {
      p_label: "Tablet",
    });

    await rpcOk(client, "revoke_device", {
      p_device_id: device.deviceId,
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: hex(64),
      p_expected_generation: generations.get(alice.id),
    });

    const groups = await withPg((db) =>
      db.query<{ id: string; rotation_required_at: string | null }>(
        "select id, rotation_required_at::text from public.groups where id = any($1::uuid[]) order by id",
        [[acceptedGroupId, invitedGroupId]],
      ),
    );
    const flags = new Map(
      groups.rows.map((g: { id: string; rotation_required_at: string | null }) => [
        g.id,
        g.rotation_required_at,
      ]),
    );
    // Invitees receive wraps too, so invited keyringed groups flag as well.
    expect(flags.get(acceptedGroupId)).toEqual(expect.any(String));
    expect(flags.get(invitedGroupId)).toEqual(expect.any(String));

    // Revoking an already-revoked device succeeds without error.
    await rpcOk(client, "revoke_device", {
      p_device_id: device.deviceId,
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: hex(64),
      p_expected_generation: generations.get(alice.id),
    });

    const stranger = await createTestUser();
    await expect(
      rpcErrorCode(authenticateAs(stranger), "revoke_device", {
        p_device_id: device.deviceId,
        p_identity_public_key: hex(32),
        p_encryption_public_key: hex(32),
        p_endorsement: hex(64),
        p_expected_generation: 1,
      }),
    ).resolves.toBe("device_not_found");
  });
});

describe.skipIf(!isIntegrationTestReady)("register_account_keys keyring broadcast", () => {
  it("broadcasts keyring to keyringed groups and invitee user topics", async () => {
    const [alice, bob] = await createTestUsers(2);
    const acceptedGroupId = await createGroupWithMembers(alice, [bob]);
    const invitedGroupId = (await createGroup(bob, "Só convite", [alice.id])).groupId;
    const aliceClient = await registerKeys(alice);
    await registerKeys(bob);
    const generations = await activeGenerations([alice.id, bob.id]);

    await seedKeyring(acceptedGroupId, alice.id);
    await seedWraps(acceptedGroupId, 1, alice.id, generations);
    await seedKeyring(invitedGroupId, bob.id);
    await seedWraps(invitedGroupId, 1, bob.id, new Map([[alice.id, generations.get(alice.id)!]]));

    const topics = [`group:${acceptedGroupId}`, `group:${invitedGroupId}`, `user:${alice.id}`];
    await withPg((db) =>
      db.query("delete from realtime.messages where topic = any($1::text[])", [topics]),
    );

    await rpcOk(aliceClient, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Redifusão",
    });

    const events = await withPg((db) =>
      db.query<{ topic: string; event: string }>(
        "select topic, event from realtime.messages where topic = any($1::text[]) order by topic",
        [topics],
      ),
    );
    expect(events.rows.map((row) => [row.topic, row.event]).sort()).toEqual(
      topics.map((topic) => [topic, "keyring"]).sort(),
    );
  });
});

describe.skipIf(!isIntegrationTestReady)("group keyring RPC anonymous denial", () => {
  it("refuses anonymous execution of every group keyring RPC", async () => {
    await withPg(async (db) => {
      await db.query("begin");
      try {
        await db.query("set local role anon");
        for (const [rpc, args] of [
          ["initialize_group_keyring", "null::uuid, '[]'::jsonb"],
          ["upload_self_wraps", "null::uuid, '[]'::jsonb"],
          ["rotate_group_epoch", "null::uuid, 1, '[]'::jsonb"],
        ] as const) {
          await db.query("savepoint anon_call");
          await expect(db.query(`select public.${rpc}(${args})`)).rejects.toMatchObject({
            code: "42501",
            message: `permission denied for function ${rpc}`,
          });
          await db.query("rollback to savepoint anon_call");
          await db.query("release savepoint anon_call");
        }
      } finally {
        await db.query("rollback");
      }
    });
  });
});

describe.skipIf(!isIntegrationTestReady)("reshare RPC denial coverage", () => {
  it("denies outsiders and anonymous callers for the reshare RPCs", async () => {
    const [owner, outsider] = await createTestUsers(2);
    const groupId = await createGroupWithMembers(owner, []);
    await seedKeyring(groupId, owner.id);
    await expect(
      rpcErrorCode(authenticateAs(outsider), "discard_my_wraps", { p_group_id: groupId }),
    ).resolves.toBe("not_a_member");
    await withPg(async (db) => {
      await db.query("begin");
      try {
        await db.query("set local role anon");
        for (const [rpc, args] of [
          ["fulfill_reshare", "null::uuid, null::uuid, 1, '[]'::jsonb"],
          ["discard_my_wraps", "null::uuid"],
          ["get_group_keyring_state", "null::uuid"],
          ["get_my_keyring_state", ""],
        ] as const) {
          await db.query("savepoint anon_call");
          await expect(db.query(`select public.${rpc}(${args})`)).rejects.toMatchObject({
            code: "42501",
            message: `permission denied for function ${rpc}`,
          });
          await db.query("rollback to savepoint anon_call");
          await db.query("release savepoint anon_call");
        }
      } finally {
        await db.query("rollback");
      }
    });
  });
});

type KeyProposal = { identity: string; encryption: string; endorsement: string };

const keyProposal = (): KeyProposal => ({
  identity: hex(32),
  encryption: hex(32),
  endorsement: hex(64),
});

function disconnectArgs(deviceId: string, next: KeyProposal, expectedGeneration: number) {
  return {
    p_device_id: deviceId,
    p_identity_public_key: next.identity,
    p_encryption_public_key: next.encryption,
    p_endorsement: next.endorsement,
    p_expected_generation: expectedGeneration,
  };
}

function successorRow(generation: number, next: KeyProposal) {
  return {
    generation,
    identity: next.identity,
    encryption: next.encryption,
    endorsement: next.endorsement,
    superseded: false,
  };
}

function anonClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) throw new Error("Supabase anon environment missing");
  return createClient(url, anonKey, { auth: { persistSession: false } });
}

interface DisconnectFixture {
  alice: TestUser;
  owner: SupabaseClient<Database>;
  target: SupabaseClient<Database>;
  ownerDeviceId: string;
  targetDeviceId: string;
  acceptedGroupId: string;
  invitedGroupId: string;
  keylessGroupId: string;
  keyedGroupIds: string[];
}

async function disconnectFixture(): Promise<DisconnectFixture> {
  const [alice, peer] = await createTestUsers(2);
  const acceptedGroupId = await createGroupWithMembers(alice, [peer]);
  const invitedGroupId = (await createGroup(peer, "Só convite", [alice.id])).groupId;
  const keylessGroupId = await createGroupWithMembers(alice, [peer], "Sem chaves");
  const owner = authenticateAs(alice);
  const ownerDevice = await rpcOk<{ deviceId: string }>(owner, "register_account_keys", {
    p_identity_public_key: hex(32),
    p_encryption_public_key: hex(32),
    p_endorsement: null,
    p_device_label: "Celular",
  });
  await seedKeyring(acceptedGroupId, peer.id);
  await seedKeyring(invitedGroupId, peer.id);
  const target = await signInSecondSession(alice);
  const targetDevice = await rpcOk<{ deviceId: string }>(target, "register_device", {
    p_label: "Tablet",
  });
  return {
    alice,
    owner,
    target,
    ownerDeviceId: ownerDevice.deviceId,
    targetDeviceId: targetDevice.deviceId,
    acceptedGroupId,
    invitedGroupId,
    keylessGroupId,
    keyedGroupIds: [acceptedGroupId, invitedGroupId].sort(),
  };
}

async function disconnectState(f: DisconnectFixture) {
  return withPg(async (db) => {
    const keys = await db.query<{
      generation: number;
      identity: string;
      encryption: string;
      endorsement: string | null;
      superseded: boolean;
    }>(
      "select generation, identity_public_key::text as identity, " +
        "encryption_public_key::text as encryption, endorsement::text as endorsement, " +
        "superseded_at is not null as superseded " +
        "from public.account_keys where user_id = $1 order by generation",
      [f.alice.id],
    );
    const devices = await db.query<{ id: string; revoked: boolean; live: boolean }>(
      "select d.id::text as id, d.revoked_at is not null as revoked, " +
        "exists (select 1 from auth.sessions s where s.id = d.session_id) as live " +
        "from public.account_devices d where d.user_id = $1 order by d.created_at, d.id",
      [f.alice.id],
    );
    const flagged = await db.query<{ id: string }>(
      "select id::text as id from public.groups " +
        "where id = any($1::uuid[]) and rotation_required_at is not null",
      [[f.acceptedGroupId, f.invitedGroupId, f.keylessGroupId]],
    );
    return {
      keys: keys.rows,
      devices: devices.rows,
      flagged: flagged.rows.map((row) => row.id).sort(),
    };
  });
}

type RpcOutcome = { error: { message: string } | null };
type QueuedCall = { fn: string; run: () => PromiseLike<RpcOutcome> };

async function lockWaiters(monitor: Client, fn: string): Promise<number> {
  const { rows } = await monitor.query<{ waiting: number }>(
    "select count(*)::int as waiting from pg_stat_activity " +
      "where pid <> pg_backend_pid() and state = 'active' " +
      "and wait_event_type = 'Lock' and query ilike $1",
    [`%${fn}%`],
  );
  return rows[0].waiting;
}

// Each call is observed blocked before the next one starts, and PostgreSQL
// grants a contended lock in queue order, so once the held key lock is
// released the calls run in the order given.
async function queueBehindKeyLock(
  userId: string,
  calls: ReadonlyArray<QueuedCall>,
): Promise<RpcOutcome[]> {
  const databaseUrl = process.env.SUPABASE_DB_URL;
  if (!databaseUrl) throw new Error("SUPABASE_DB_URL is not set");
  const holder = new Client(databaseUrl);
  const monitor = new Client(databaseUrl);
  await Promise.all([holder.connect(), monitor.connect()]);
  try {
    await holder.query("begin");
    await holder.query("select pg_advisory_xact_lock(hashtextextended($1::text, 73110922))", [
      userId,
    ]);
    const outcomes: Array<Promise<RpcOutcome>> = [];
    for (const call of calls) {
      const queued = (await lockWaiters(monitor, call.fn)) + 1;
      outcomes.push(Promise.resolve(call.run()));
      const deadline = Date.now() + 5000;
      while ((await lockWaiters(monitor, call.fn)) < queued) {
        if (Date.now() > deadline) throw new Error(`${call.fn} never queued behind the key lock`);
      }
    }
    await holder.query("commit");
    return await Promise.all(outcomes);
  } finally {
    await Promise.all([holder.end(), monitor.end()]);
  }
}

describe.skipIf(!isIntegrationTestReady)("revoke_device with an expected generation", () => {
  it("rotates to the proposed successor, ends the other session and flags only keyed groups", async () => {
    const f = await disconnectFixture();
    const before = await disconnectState(f);
    const next = keyProposal();
    const topics = [
      `group:${f.acceptedGroupId}`,
      `group:${f.invitedGroupId}`,
      `group:${f.keylessGroupId}`,
      `user:${f.alice.id}`,
    ];
    await withPg((db) =>
      db.query("delete from realtime.messages where topic = any($1::text[])", [topics]),
    );

    await rpcOk(f.owner, "revoke_device", disconnectArgs(f.targetDeviceId, next, 1));

    await expect(rpcErrorCode(f.target, "list_my_devices", {})).resolves.toBe("session_revoked");
    const after = await disconnectState(f);
    expect(after).toEqual({
      keys: [{ ...before.keys[0], superseded: true }, successorRow(2, next)],
      devices: [
        { id: f.ownerDeviceId, revoked: false, live: true },
        { id: f.targetDeviceId, revoked: true, live: false },
      ],
      flagged: f.keyedGroupIds,
    });
    const events = await withPg((db) =>
      db.query<{ topic: string; event: string }>(
        "select topic, event from realtime.messages where topic = any($1::text[])",
        [topics],
      ),
    );
    expect(events.rows.map((row) => `${row.topic} ${row.event}`).sort()).toEqual(
      [`group:${f.acceptedGroupId}`, `group:${f.invitedGroupId}`, `user:${f.alice.id}`]
        .map((topic) => `${topic} keyring`)
        .sort(),
    );

    await rpcOk(f.owner, "revoke_device", disconnectArgs(f.targetDeviceId, keyProposal(), 1));
    expect(await disconnectState(f)).toEqual(after);
  });

  it("denies outsiders, the calling session and a stale or absent generation without side effects", async () => {
    const f = await disconnectFixture();
    const before = await disconnectState(f);
    const strangerClient = await registerKeys(await createTestUser());

    await expect(
      rpcErrorCode(strangerClient, "revoke_device", disconnectArgs(f.targetDeviceId, keyProposal(), 1)),
    ).resolves.toBe("device_not_found");
    await expect(
      rpcErrorCode(f.owner, "revoke_device", disconnectArgs(f.ownerDeviceId, keyProposal(), 1)),
    ).resolves.toBe("invalid_operation");
    await expect(
      rpcErrorCode(f.owner, "revoke_device", disconnectArgs(f.targetDeviceId, keyProposal(), 2)),
    ).resolves.toBe("stale_account_key");
    for (const expected of [0, null]) {
      await expect(
        rpcErrorCode(f.owner, "revoke_device", {
          ...disconnectArgs(f.targetDeviceId, keyProposal(), 1),
          p_expected_generation: expected,
        }),
      ).resolves.toBe("invalid_argument");
    }
    await expect(
      expectRpcError(
        anonClient().rpc("revoke_device", disconnectArgs(f.targetDeviceId, keyProposal(), 1)),
      ),
    ).resolves.toMatch(/permission denied/);
    expect(await disconnectState(f)).toEqual(before);

    const keyless = await createTestUser();
    const orphan = await withPg((db) =>
      db.query<{ id: string }>(
        "insert into public.account_devices (user_id, label) values ($1, 'Antigo') returning id::text as id",
        [keyless.id],
      ),
    );
    const orphanId = orphan.rows[0].id;
    await expect(
      rpcErrorCode(authenticateAs(keyless), "revoke_device", disconnectArgs(orphanId, keyProposal(), 1)),
    ).resolves.toBe("stale_account_key");
    const live = await withPg((db) =>
      db.query("select 1 from public.account_devices where id = $1 and revoked_at is null", [orphanId]),
    );
    expect(live.rowCount).toBe(1);
  });

  async function expectRevokedBehindDisconnect(
    queued: (f: DisconnectFixture) => Promise<QueuedCall> | QueuedCall,
  ): Promise<DisconnectFixture> {
    const f = await disconnectFixture();
    const late = await queued(f);
    const before = await disconnectState(f);
    const winner = keyProposal();
    const [disconnect, outcome] = await queueBehindKeyLock(f.alice.id, [
      {
        fn: "revoke_device",
        run: () => f.owner.rpc("revoke_device", disconnectArgs(f.targetDeviceId, winner, 1)),
      },
      late,
    ]);

    expect(disconnect.error).toBeNull();
    expect(outcome.error?.message).toBe("session_revoked");
    expect(await disconnectState(f)).toEqual({
      keys: [{ ...before.keys[0], superseded: true }, successorRow(2, winner)],
      devices: before.devices.map((device) =>
        device.id === f.targetDeviceId ? { ...device, revoked: true, live: false } : device,
      ),
      flagged: f.keyedGroupIds,
    });
    return f;
  }

  it("lets the first of two racing disconnects rotate and rejects the other session as revoked", async () => {
    await expectRevokedBehindDisconnect((f) => ({
      fn: "revoke_device",
      run: () => f.target.rpc("revoke_device", disconnectArgs(f.ownerDeviceId, keyProposal(), 1)),
    }));
  });

  it("rejects a revoked session's queued disconnect of a device that is already disconnected", async () => {
    await expectRevokedBehindDisconnect(async (f) => {
      const old = await rpcOk<{ deviceId: string }>(await signInSecondSession(f.alice), "register_device", {
        p_label: "Antigo",
      });
      await withPg((db) =>
        db.query("update public.account_devices set revoked_at = now() where id = $1", [old.deviceId]),
      );
      return {
        fn: "revoke_device",
        run: () => f.target.rpc("revoke_device", disconnectArgs(old.deviceId, keyProposal(), 1)),
      };
    });
  });

  it("adds no generation for a registration queued behind a disconnect of its session", async () => {
    await expectRevokedBehindDisconnect((f) => ({
      fn: "register_account_keys",
      run: () => {
        const registered = keyProposal();
        return f.target.rpc("register_account_keys", {
          p_identity_public_key: registered.identity,
          p_encryption_public_key: registered.encryption,
          p_endorsement: registered.endorsement,
          p_device_label: "Tablet",
        });
      },
    }));
  });

  it("never re-registers a device whose disconnect committed while it waited", async () => {
    await expectRevokedBehindDisconnect((f) => ({
      fn: "register_device",
      run: () => f.target.rpc("register_device", { p_label: "Tablet de novo" }),
    }));
  });

  it("stores no backup queued behind a disconnect of its session", async () => {
    const f = await expectRevokedBehindDisconnect((fixture) => ({
      fn: "store_account_key_backup",
      run: () =>
        fixture.target.rpc("store_account_key_backup", {
          p_generation: 2,
          p_credential_id_digest: hex(32),
          p_sealed_bundle: hex(64),
        }),
    }));
    const backups = await withPg((db) =>
      db.query("select 1 from public.account_key_backups where user_id = $1", [f.alice.id]),
    );
    expect(backups.rowCount).toBe(0);
  });

  it("rejects a disconnect queued behind the target session registering a generation", async () => {
    const f = await disconnectFixture();
    const before = await disconnectState(f);
    const registered = keyProposal();
    const [registration, disconnect] = await queueBehindKeyLock(f.alice.id, [
      {
        fn: "register_account_keys",
        run: () =>
          f.target.rpc("register_account_keys", {
            p_identity_public_key: registered.identity,
            p_encryption_public_key: registered.encryption,
            p_endorsement: registered.endorsement,
            p_device_label: "Tablet",
          }),
      },
      {
        fn: "revoke_device",
        run: () => f.owner.rpc("revoke_device", disconnectArgs(f.targetDeviceId, keyProposal(), 1)),
      },
    ]);

    expect(registration.error).toBeNull();
    expect(disconnect.error?.message).toBe("stale_account_key");
    expect(await disconnectState(f)).toEqual({
      keys: [{ ...before.keys[0], superseded: true }, successorRow(2, registered)],
      devices: before.devices,
      flagged: [],
    });
  });
});
