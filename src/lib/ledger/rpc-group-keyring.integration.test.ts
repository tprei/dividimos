import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createGroup,
  createGroupWithMembers,
  createTestUsers,
  expectRpcError,
  type TestUser,
  withPg,
} from "@/test/integration-helpers";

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

describe.skipIf(!isIntegrationTestReady)("group keyring RPC authorization", () => {
  it("denies every group keyring RPC to outsiders without an existence oracle", async () => {
    const [member, outsider] = await createTestUsers(2);
    const groupId = (await createGroup(member, "Grupo fechado", [])).groupId;
    await seedKeyring(groupId, member.id);

    const outsiderClient = authenticateAs(outsider);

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

    const initialized = await withPg((db) =>
      db.query<{ current_epoch: number | null; rotation_required_at: string | null }>(
        "select current_epoch, rotation_required_at::text from public.groups where id = $1",
        [groupId],
      ),
    );
    expect(initialized.rows[0]).toEqual({ current_epoch: 1, rotation_required_at: null });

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

    const stored = await withPg((db) =>
      db.query<{ epoch: number; recipient_id: string; recipient_generation: number }>(
        "select epoch, recipient_id, recipient_generation from public.keyring_wraps " +
          "where group_id = $1",
        [groupId],
      ),
    );
    expect(stored.rows).toEqual([
      { epoch: 1, recipient_id: alice.id, recipient_generation: aliceGeneration },
    ]);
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
      p_expires_at: null,
      p_max_uses: null,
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
