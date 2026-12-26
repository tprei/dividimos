import { beforeAll, describe, expect, it } from "vitest";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { decodeSealedChatRow, type SealedChatRow } from "@/groups/infrastructure/message-wire";
import { sendFixtureMessage } from "@/test/chat-fixture";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, lunchExpenseWithGuest } from "@/test/e2ee-actor-fixtures";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import { waitForDelivery } from "@/test/realtime-delivery";
import { adminClient, isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";

interface EraseResult {
  userId: string;
  deletedAt: string | null;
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

function send(user: TestUser, groupId: string, text: string): Promise<SealedChatRow> {
  return sendFixtureMessage(user, { groupId, text });
}

function sealedRow(message: unknown): SealedChatRow {
  return actorRpcValue({ data: message, error: null }, decodeSealedChatRow);
}

const TOMBSTONE = { erased: true, epoch: null, senderGeneration: null, ct: null, commitment: null, signature: null };

interface FanoutRow {
  topic: string;
  payload: Record<string, unknown>;
}

async function fanoutRows(messageId: string): Promise<FanoutRow[]> {
  return withPg(async (pg) => {
    const result = await pg.query<FanoutRow>(
      `select topic, payload from realtime.messages
       where event = 'sealed_message' and payload->'message'->>'id' = $1
       order by topic`,
      [messageId],
    );
    return result.rows;
  });
}

// Both helpers await real channel signals (subscribe status, broadcast payload);
// the setTimeout bounds only the failure case, since Supabase gives no promise
// to await and fake timers cannot advance the server's broadcast clock.
async function joinPrivate(
  client: SupabaseClient,
  topic: string
): Promise<RealtimeChannel> {
  for (let attempt = 1; ; attempt += 1) {
    const channel = client.channel(topic, { config: { private: true } });
    const joined = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 4_000);
      channel.subscribe((status) => {
        if (status === "SUBSCRIBED") {
          clearTimeout(timer);
          resolve(true);
        } else if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          clearTimeout(timer);
          resolve(false);
        }
      });
    });
    if (joined) return channel;
    await channel.unsubscribe();
    if (attempt === 5) throw new Error(`private channel ${topic} did not subscribe`);
  }
}

function channelObserver(channel: RealtimeChannel, event: string) {
  const seen: Array<Record<string, unknown>> = [];
  const waiters: Array<(payload: Record<string, unknown>) => void> = [];
  channel.on("broadcast", { event }, ({ payload }) => {
    const wake = waiters.shift();
    if (wake) {
      wake(payload);
    } else {
      seen.push(payload);
    }
  });
  return {
    next(timeoutMs = 8_000): Promise<Record<string, unknown>> {
      const { promise, resolve, reject } = Promise.withResolvers<Record<string, unknown>>();
      const pending = seen.shift();
      if (pending) {
        resolve(pending);
        return promise;
      }
      const timer = setTimeout(() => reject(new Error(`missing ${event} broadcast`)), timeoutMs);
      waiters.push((payload) => {
        clearTimeout(timer);
        resolve(payload);
      });
      return promise;
    },
  };
}

describe.skipIf(!isIntegrationTestReady)("realtime erasure purge", () => {
  let service: SupabaseClient;

  beforeAll(async () => {
    if (!adminClient) throw new Error("service role key missing");
    service = adminClient;
  });

  it("removes every envelope-bearing fanout row of an erased message and keeps the erasure broadcast", async () => {
    const [alice, bob] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob], name: "Grupo purge" });
    const sent = await send(alice, groupId, "primeira do purge");

    const before = await fanoutRows(sent.id);
    expect(before.map((row) => row.topic).sort()).toEqual(
      [`user:${alice.id}`, `user:${bob.id}`].sort(),
    );
    for (const row of before) {
      expect(row.payload.group_id).toBe(groupId);
      expect(sealedRow(row.payload.message)).toEqual(sent);
    }

    const erased = actorRpcValue(
      await service.rpc("erase_chat_message", { p_message_id: sent.id }), decodeSealedChatRow,
    );
    expect(erased).toMatchObject({ ...TOMBSTONE, id: sent.id });

    const after = await fanoutRows(sent.id);
    expect(after.length).toBeGreaterThanOrEqual(1);
    for (const row of after) {
      expect(sealedRow(row.payload.message)).toMatchObject({ ...TOMBSTONE, id: sent.id });
    }
  });

  it("still delivers the erasure live to a subscribed member's user topic", async () => {
    const [alice, bob] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob], name: "Grupo live" });
    const clientBob = authenticateAs(bob);
    await clientBob.realtime.setAuth(bob.accessToken!);
    const channel = await joinPrivate(clientBob, `user:${bob.id}`);
    const messages = channelObserver(channel, "sealed_message");

    try {
      await waitForDelivery(channel);
      const sent = await send(alice, groupId, "antes do erase ao vivo");
      const original = await messages.next(30_000);
      expect(original.group_id).toBe(groupId);
      expect(sealedRow(original.message)).toEqual(sent);

      const { error } = await service.rpc("erase_chat_message", { p_message_id: sent.id });
      expect(error).toBeNull();

      const tombstone = await messages.next(30_000);
      expect(tombstone.group_id).toBe(groupId);
      expect(sealedRow(tombstone.message)).toMatchObject({ ...TOMBSTONE, id: sent.id });
    } finally {
      await channel.unsubscribe();
    }
  }, 180_000);

  it("delete_account purges every pre-deletion realtime row naming the user", async () => {
    const [victim, member] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: victim, accepted: [member], name: "Grupo conta" });
    const victimMessage = await send(victim, groupId, "segredo da vitima 42");
    await send(member, groupId, "mensagem do membro 7");

    const topics = [`user:${victim.id}`, `user:${member.id}`, `group:${groupId}`, `chat:${groupId}`];
    const { fence, matching, plaintext } = await withPg(async (pg) => {
      const snapshot = await pg.query<{ fence: string; matching: number; plaintext: number }>(
        `select coalesce(max(inserted_at)::text, to_char(now(), 'YYYY-MM-DD HH24:MI:SS.US')) as fence,
                (count(*) filter (where payload::text like '%' || $1::text || '%'))::int as matching,
                (count(*) filter (where payload::text like '%segredo da vitima 42%'))::int as plaintext
           from realtime.messages
         where topic = any($2::text[])`,
        [victim.id, topics],
      );
      return snapshot.rows[0]!;
    });
    expect(matching).toBeGreaterThan(0);
    expect(plaintext).toBe(0);
    const envelopesBefore = await fanoutRows(victimMessage.id);
    expect(envelopesBefore.length).toBeGreaterThanOrEqual(1);

    const deleted = await rpcOk<EraseResult>(service, "delete_account", {
      p_user_id: victim.id,
    });
    expect(deleted.userId).toBe(victim.id);

    const survivors = await withPg(async (pg) => {
      const result = await pg.query<{ count: number }>(
        `select count(*)::int as count from realtime.messages
         where inserted_at <= $1::timestamp and topic = any($3::text[])
           and payload::text like '%' || $2::text || '%'`,
        [fence, victim.id, topics],
      );
      return result.rows[0]!.count;
    });
    expect(survivors).toBe(0);
  }, 180_000);

  it("keeps other members' fanout rows in the same group", async () => {
    const [alice, bob] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob], name: "Grupo vizinhos" });
    await send(alice, groupId, "mensagem do vizinho 9");
    const bobMessage = await send(bob, groupId, "resposta do outro 11");

    await rpcOk<EraseResult>(service, "delete_account", { p_user_id: alice.id });

    const kept = await fanoutRows(bobMessage.id);
    expect(kept.map((row) => row.topic).sort()).toEqual(
      [`user:${alice.id}`, `user:${bob.id}`].sort(),
    );
    for (const row of kept) {
      expect(row.payload.group_id).toBe(groupId);
      expect(sealedRow(row.payload.message)).toEqual(bobMessage);
    }
  }, 180_000);

  it("delete_account revokes the guest claim tokens the account minted", async () => {
    const [minter, payer, sockpuppet] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: payer, accepted: [minter], name: "Grupo convidado" });
    const [payerActor, minterActor] = await Promise.all([createE2eeActor(payer), createE2eeActor(minter)]);
    const guestId = crypto.randomUUID();
    const preview = { displayName: "Convidada", expenseTitle: "Almoço", shareCents: 800 };
    await payerActor.createExpense(lunchExpenseWithGuest({ groupId, guestId, payerId: payer.id }));
    const issued = await (await prepareActorClaim(minterActor, { groupId, guestId, versionNo: 1, epoch: 1, preview })).send();

    const { error } = await service.rpc("delete_account", { p_user_id: minter.id });
    expect(error).toBeNull();

    const redeemed = await authenticateAs(sockpuppet).rpc("redeem_ledger_guest_claim", { p_token: issued.token });
    expect(redeemed.error?.message).toBe("invalid_token");
  });
});
