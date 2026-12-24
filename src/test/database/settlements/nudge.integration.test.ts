import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import {
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  dmArgs,
  expectRpcError,
  rpcDecoded,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { createKeyedGroup, lunchExpense, splitExpense } from "@/test/e2ee-actor-fixtures";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";

interface NudgeAck {
  groupId: string;
  ledgerVersion: number;
  eventId: number;
}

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

describe.skipIf(!isIntegrationTestReady)(
  "nudge RPC — send_nudge lifecycle",
  () => {
    // Alice paid 6000 split equally with Bob, so Bob owes Alice 3000.
    // Carol is a member of the group but has no debts with Alice.
    // Outsider is not a member of the group.
    let alice: TestUser;
    let bob: TestUser;
    let carol: TestUser;
    let outsider: TestUser;
    let clientAlice: SupabaseClient;
    let clientBob: SupabaseClient;
    let clientOutsider: SupabaseClient;
    let groupId: string;
    let nudgeAck: NudgeAck;
    let otherGroupId: string;

    beforeAll(async () => {
      [alice, bob, carol, outsider] = await createTestUsers(4);
      clientAlice = authenticateAs(alice);
      clientBob = authenticateAs(bob);
      clientOutsider = authenticateAs(outsider);

      groupId = await createKeyedGroup({ owner: alice, accepted: [bob, carol], name: "Grupo Nudge" });
      await (await createE2eeActor(alice)).createExpense(splitExpense(groupId, [alice.id, bob.id], [3000, 3000]));

      // Second group with the same debtor/creditor pair so the cooldown
      // can be proven scoped per group rather than per pair.
      otherGroupId = await createKeyedGroup({ owner: alice, accepted: [bob], name: "Grupo Nudge 2" });
      await (await createE2eeActor(alice)).createExpense(splitExpense(otherGroupId, [alice.id, bob.id], [2000, 2000]));
    });

    it("rejects a nudge attempt by an outsider with not_a_member", async () => {
      await expect(
        rpcErrorCode(clientOutsider, "send_nudge", {
          p_group_id: groupId,
          p_user_id: bob.id,
        }),
      ).resolves.toBe("not_a_member");
    });

    it("rejects a nudge when the target is not a member with counterparty_not_member", async () => {
      await expect(
        rpcErrorCode(clientAlice, "send_nudge", {
          p_group_id: groupId,
          p_user_id: outsider.id,
        }),
      ).resolves.toBe("counterparty_not_member");
    });

    it("rejects nudging oneself with invalid_argument", async () => {
      await expect(
        rpcErrorCode(clientAlice, "send_nudge", {
          p_group_id: groupId,
          p_user_id: alice.id,
        }),
      ).resolves.toBe("invalid_argument");
    });

    it("delivers a nudge from the debtor to the creditor without a balance check", async () => {
      await rpcOk<NudgeAck>(clientBob, "send_nudge", {
        p_group_id: groupId,
        p_user_id: alice.id,
      });
    });

    it("delivers a nudge between members with no balance between them", async () => {
      await rpcOk<NudgeAck>(clientAlice, "send_nudge", {
        p_group_id: groupId,
        p_user_id: carol.id,
      });
    });

    it("delivers a debtor nudge with an empty payload between members with an open edge", async () => {
      const [creditor, debtor] = await createTestUsers(2);
      const edgeGroupId = await createKeyedGroup({ owner: creditor, accepted: [debtor], name: "Nudge cripto" });
      const [creditorActor, debtorActor] = await Promise.all([
        createE2eeActor(creditor),
        createE2eeActor(debtor),
      ]);

      await creditorActor.createExpense(lunchExpense(edgeGroupId, [creditor.id, debtor.id]));
      await expectActorsAgree([creditorActor, debtorActor], edgeGroupId);

      const ack = await rpcOk<{ groupId: string; eventId: number }>(debtorActor.client, "send_nudge", {
        p_group_id: edgeGroupId,
        p_user_id: creditor.id,
      });
      expect(ack.groupId).toBe(edgeGroupId);

      const { rows } = await withPg(async (pg) =>
        pg.query<{ payload: Record<string, never> }>(
          "select payload from public.group_events where id = $1",
          [ack.eventId],
        ),
      );
      expect(rows[0]?.payload).toEqual({});
    });

    it("sends a nudge and returns mutation ack with eventId", async () => {
      nudgeAck = await rpcOk<NudgeAck>(clientAlice, "send_nudge", {
        p_group_id: groupId,
        p_user_id: bob.id,
      });

      expect(Object.keys(nudgeAck).sort()).toEqual([
        "eventId",
        "groupId",
        "ledgerVersion",
      ]);
      expect(nudgeAck.groupId).toBe(groupId);
      expect(typeof nudgeAck.ledgerVersion).toBe("number");
      expect(typeof nudgeAck.eventId).toBe("number");
    });

    it("emits a nudge event without an amount payload", async () => {
      const { rows } = await withPg((client) =>
        client.query<{
          kind: string;
          actor_id: string;
          subject_user_id: string;
          payload: Record<string, never>;
          notified_at: string | null;
        }>(
          "SELECT kind, actor_id, subject_user_id, payload, notified_at FROM public.group_events WHERE id = $1",
          [nudgeAck.eventId],
        ),
      );

      expect(rows).toHaveLength(1);
      const event = rows[0];
      expect(event.kind).toBe("nudge");
      expect(event.actor_id).toBe(alice.id);
      expect(event.subject_user_id).toBe(bob.id);
      expect(event.payload).toEqual({});
      expect(event.notified_at).toBeNull();
    });

    it("scopes the cooldown per group: the same pair can be nudged in a second group", async () => {
      await expect(
        rpcErrorCode(clientAlice, "send_nudge", {
          p_group_id: groupId,
          p_user_id: bob.id,
        }),
      ).resolves.toBe("nudge_cooldown");

      const secondGroupAck = await rpcOk<NudgeAck>(clientAlice, "send_nudge", {
        p_group_id: otherGroupId,
        p_user_id: bob.id,
      });
      expect(secondGroupAck.groupId).toBe(otherGroupId);
      expect(typeof secondGroupAck.eventId).toBe("number");

      await expect(
        rpcErrorCode(clientAlice, "send_nudge", {
          p_group_id: otherGroupId,
          p_user_id: bob.id,
        }),
      ).resolves.toBe("nudge_cooldown");
    });

    it("rejects a second nudge within 24 hours with nudge_cooldown", async () => {
      await expect(
        rpcErrorCode(clientAlice, "send_nudge", {
          p_group_id: groupId,
          p_user_id: bob.id,
        }),
      ).resolves.toBe("nudge_cooldown");
    });

    it("holds the cooldown for a delivered nudge but frees an undelivered one", async () => {
      // Age the existing nudge past the in-flight grace window and mark it
      // delivered: that is the case the 24h cooldown exists for.
      await withPg(async (pg) => {
        await pg.query(
          `UPDATE group_events SET notified_at = now(), created_at = now() - interval '10 minutes'
           WHERE group_id = $1 AND kind = 'nudge' AND actor_id = $2 AND subject_user_id = $3`,
          [groupId, alice.id, bob.id],
        );
      });

      await expect(
        rpcErrorCode(clientAlice, "send_nudge", {
          p_group_id: groupId,
          p_user_id: bob.id,
        }),
      ).resolves.toBe("nudge_cooldown");

      // The same nudge, never delivered, must not cost the sender a day.
      await withPg(async (pg) => {
        await pg.query(
          `UPDATE group_events SET notified_at = NULL
           WHERE group_id = $1 AND kind = 'nudge' AND actor_id = $2 AND subject_user_id = $3`,
          [groupId, alice.id, bob.id],
        );
      });

      const retry = await rpcOk<NudgeAck>(clientAlice, "send_nudge", {
        p_group_id: groupId,
        p_user_id: bob.id,
      });
      expect(typeof retry.eventId).toBe("number");

      // That retry is itself undelivered and recent, so the grace window
      // still blocks a burst.
      await expect(
        rpcErrorCode(clientAlice, "send_nudge", {
          p_group_id: groupId,
          p_user_id: bob.id,
        }),
      ).resolves.toBe("nudge_cooldown");
    });

    it("pins the nudge call path: definer, search_path, and grants", async () => {
      const { rows } = await withPg((pg) =>
        pg.query<{
          name: string;
          prosecdef: boolean;
          proconfig: string[] | null;
          anon: boolean;
          authenticated: boolean;
        }>(
          `SELECT p.proname::text AS name, p.prosecdef, p.proconfig,
                  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
                  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated
             FROM pg_proc p
            WHERE p.oid IN (
              'public.send_nudge(uuid, uuid)'::regprocedure,
              'public.lock_group(uuid)'::regprocedure,
              'public.assert_member(uuid, uuid)'::regprocedure,
              'public.is_member(uuid, uuid)'::regprocedure
            )
            ORDER BY p.proname`,
        ),
      );

      expect(rows).toEqual([
        {
          name: "assert_member",
          prosecdef: true,
          proconfig: ["search_path=public, pg_temp"],
          anon: false,
          authenticated: false,
        },
        {
          name: "is_member",
          prosecdef: true,
          proconfig: ["search_path=public, pg_temp"],
          anon: false,
          authenticated: false,
        },
        {
          name: "lock_group",
          prosecdef: true,
          proconfig: ["search_path=public, pg_temp"],
          anon: false,
          authenticated: false,
        },
        {
          name: "send_nudge",
          prosecdef: true,
          proconfig: ["search_path=public, pg_temp"],
          anon: false,
          authenticated: true,
        },
      ]);
    });

    it("sends a nudge to an accepted member who archived the group", async () => {
      const [host, guest] = await createTestUsers(2);
      const archivedGroupId = await createKeyedGroup({ owner: host, accepted: [guest] });
      await rpcOk(authenticateAs(guest), "archive_group", { p_group_id: archivedGroupId });

      const ack = await rpcOk<NudgeAck>(authenticateAs(host), "send_nudge", {
        p_group_id: archivedGroupId,
        p_user_id: guest.id,
      });

      expect(ack).toMatchObject({ groupId: archivedGroupId, eventId: expect.any(Number) });
    });

    it("refuses a nudge to an invited member who has not accepted with counterparty_not_member", async () => {
      const [host, invitee] = await createTestUsers(2);
      const invitedGroupId = await createKeyedGroup({ owner: host, accepted: [], invited: [invitee] });

      await expect(
        rpcErrorCode(authenticateAs(host), "send_nudge", { p_group_id: invitedGroupId, p_user_id: invitee.id }),
      ).resolves.toBe("counterparty_not_member");
    });

    it("refuses a nudge across a block in either direction with member_excluded", async () => {
      const [host, guest] = await createTestUsers(2);
      const pairGroupId = await createKeyedGroup({ owner: host, accepted: [guest] });
      await rpcOk(authenticateAs(guest), "block_user", { p_user_id: host.id });

      await expect(
        rpcErrorCode(authenticateAs(host), "send_nudge", { p_group_id: pairGroupId, p_user_id: guest.id }),
      ).resolves.toBe("member_excluded");
      await expect(
        rpcErrorCode(authenticateAs(guest), "send_nudge", { p_group_id: pairGroupId, p_user_id: host.id }),
      ).resolves.toBe("member_excluded");
    });

    it("refuses a nudge in a DM the invitee declined with dm_closed", async () => {
      const [host, guest] = await createTestUsers(2);
      const hostActor = await createE2eeActor(host);
      const dm = await rpcDecoded(hostActor.client, "get_or_create_dm", await dmArgs(host, guest.id), decodeMutationAck);
      await hostActor.createExpense(splitExpense(dm.groupId, [host.id, guest.id], [800, 800]));
      await rpcOk(authenticateAs(guest), "decline_invitation", { p_group_id: dm.groupId });

      await expect(
        rpcErrorCode(authenticateAs(host), "send_nudge", { p_group_id: dm.groupId, p_user_id: guest.id }),
      ).resolves.toBe("dm_closed");
    });
  },
);