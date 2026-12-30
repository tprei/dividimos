import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import * as z from "zod/mini";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { canonicalizeTimestamp } from "@/shared/kernel/timestamps";
import { decodeSealedChatRow, type SealedChatRow } from "@/groups/infrastructure/message-wire";
import { readFixtureBootstrap, readFixtureConversation, readFixtureMetadata } from "@/test/chat-fixture";
import type { E2eeActor } from "@/test/e2ee-actor";
import { epochProofArgs } from "@/test/e2ee-actor-keyring";
import type { ActorChat } from "@/test/e2ee-actor-chat";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import {
  acceptInvitation,
  authenticateAs,
  createE2eeActor,
  createGroupArgs,
  createTestChatActor,
  createTestUsers,
  expectRpcError,
  rpcDecoded,
  withPg,
  type KeyedDmCreateArgs,
  type KeyedInviteArgs,
  type TestUser,
} from "@/test/integration-helpers";
import { adminClient, isIntegrationTestReady } from "@/test/integration-setup";

type RealtimeDelivery = { topic: string; event: string; payload: Record<string, unknown> };

async function deliveries(...topics: string[]): Promise<RealtimeDelivery[]> {
  return withPg(async (db) => {
    const { rows } = await db.query<RealtimeDelivery>(
      "select topic, event, payload from realtime.messages where topic = any($1::text[])",
      [[...topics]],
    );
    return rows;
  });
}

describe.skipIf(!isIntegrationTestReady)("sealed chat RPC — send_message", () => {
  const clients = new Map<string, SupabaseClient>();

  function kept<T>(map: Map<string, T>, user: TestUser, create: () => T): T {
    const held = map.get(user.id);
    if (held !== undefined) return held;
    const created = create();
    map.set(user.id, created);
    return created;
  }

  const clientOf = (user: TestUser): SupabaseClient => kept(clients, user, () => authenticateAs(user));
  const chatOf = async (user: TestUser): Promise<ActorChat> => (await createTestChatActor(user)).chat;
  const actorOf = (user: TestUser): Promise<E2eeActor> => createE2eeActor(user);

  async function freshKeyedGroup(owner: TestUser, accepted: readonly TestUser[]): Promise<string> {
    const groupId = crypto.randomUUID();
    const args = await createGroupArgs(
      owner,
      "Grupo selado",
      accepted.map((member) => member.id),
      groupId,
    );
    await rpcDecoded(clientOf(owner), "create_group", args, decodeMutationAck);
    await Promise.all(accepted.map((member) => acceptInvitation(member, groupId)));
    return groupId;
  }

  async function freshKeyedDm(owner: TestUser, peer: TestUser): Promise<string> {
    const ownerActor = await actorOf(owner);
    const groupId = crypto.randomUUID();
    const { proof, wraps } = await ownerActor.prepareKeyring({
      groupId,
      epoch: 1,
      recipients: [ownerActor.publicKey(), (await chatOf(peer)).publicKey()],
    });
    const args: KeyedDmCreateArgs = {
      p_group_id: groupId,
      p_wraps: wraps,
      ...epochProofArgs(proof),
      p_user_id: peer.id,
    };
    await rpcDecoded(ownerActor.client, "get_or_create_dm", args, decodeMutationAck);
    await acceptInvitation(peer, groupId);
    return groupId;
  }

  it("stores a fully sealed row without clear content and fans it out only on private user topics", async () => {
    const [alice, bob, carol] = await createTestUsers(3);
    const groupId = await freshKeyedGroup(alice, [bob, carol]);
    const seal = await (await chatOf(alice)).seal({ groupId, text: "mensagem selada" });
    const row = actorRpcValue(await clientOf(alice).rpc("send_message", seal.args), decodeSealedChatRow);
    expect(row).toMatchObject({
      clientId: seal.args.p_client_id,
      groupId,
      senderId: alice.id,
      erased: false,
      sender: { id: alice.id },
      epoch: seal.args.p_epoch,
      senderGeneration: seal.args.p_sender_generation,
      ct: seal.args.p_ct,
      commitment: seal.args.p_commitment,
      signature: seal.args.p_signature,
    });

    const {
      rows: [stored],
    } = await withPg((db) =>
      db.query<Record<string, unknown>>(
        "select erased_at, ct::text as ct, commitment::text as commitment, signature::text as signature," +
          " epoch, sender_generation from public.chat_messages where client_id = $1",
        [seal.args.p_client_id],
      ),
    );
    expect(stored).toEqual({
      erased_at: null,
      ct: seal.args.p_ct,
      commitment: seal.args.p_commitment,
      signature: seal.args.p_signature,
      epoch: seal.args.p_epoch,
      sender_generation: seal.args.p_sender_generation,
    });

    const rows = await deliveries(
      `user:${alice.id}`,
      `user:${bob.id}`,
      `user:${carol.id}`,
      `chat:${groupId}`,
      `group:${groupId}`,
    );
    const sealed = rows.filter((delivery) => delivery.event === "sealed_message");
    expect(sealed.map((delivery) => delivery.topic).sort()).toEqual(
      [`user:${alice.id}`, `user:${bob.id}`, `user:${carol.id}`].sort(),
    );
    for (const delivery of sealed) {
      expect(
        Object.keys(delivery.payload)
          .filter((key) => key !== "id")
          .sort(),
      ).toEqual(["group_id", "message"]);
      expect(delivery.payload.group_id).toBe(groupId);
      const message = delivery.payload.message as Record<string, unknown>;
      expect(Object.keys(message)).not.toContain("content");
      expect(actorRpcValue({ data: message, error: null }, decodeSealedChatRow)).toEqual(row);
    }
    const wakes = rows.filter((delivery) => delivery.event === "chat_activity");
    expect(wakes).toHaveLength(1);
    expect(wakes[0]!.topic).toBe(`group:${groupId}`);
    expect(
      Object.keys(wakes[0]!.payload)
        .filter((key) => key !== "id")
        .sort(),
    ).toEqual(["group_id"]);
    expect(wakes[0]!.payload.group_id).toBe(groupId);

    const openedByRecipient = await (await chatOf(bob)).open(row);
    const openedBySender = await (await chatOf(alice)).open(row);
    for (const opened of [openedByRecipient, openedBySender]) {
      expect(opened.content).toBe("mensagem selada");
      expect(opened.evidence?.scope).toEqual({
        groupId,
        clientId: seal.args.p_client_id,
        senderId: alice.id,
        senderGeneration: seal.args.p_sender_generation,
        epoch: seal.args.p_epoch,
      });
    }
  }, 180_000);

  it("filters blocked members from the private fanout and never rebroadcasts a replay", async () => {
    const [author, member, blocker] = await createTestUsers(3);
    const groupId = await freshKeyedGroup(author, [member, blocker]);
    const { error } = await clientOf(blocker).rpc("block_user", { p_user_id: author.id });
    expect(error).toBeNull();
    const seal = await (await chatOf(author)).seal({ groupId, text: "depois do bloqueio" });
    const first = actorRpcValue(await clientOf(author).rpc("send_message", seal.args), decodeSealedChatRow);

    const topics = [`user:${author.id}`, `user:${member.id}`, `user:${blocker.id}`, `group:${groupId}`];
    const afterSend = await deliveries(...topics);
    expect(
      afterSend
        .filter((delivery) => delivery.event === "sealed_message")
        .map((delivery) => delivery.topic)
        .sort(),
    ).toEqual([`user:${author.id}`, `user:${member.id}`].sort());
    expect(afterSend.filter((delivery) => delivery.event === "chat_activity")).toHaveLength(1);

    const replay = actorRpcValue(await clientOf(author).rpc("send_message", seal.args), decodeSealedChatRow);
    expect(replay).toEqual(first);
    const afterReplay = await deliveries(...topics);
    expect(afterReplay.filter((delivery) => delivery.event === "sealed_message")).toHaveLength(2);
    expect(afterReplay.filter((delivery) => delivery.event === "chat_activity")).toHaveLength(1);
    const { rows } = await withPg((db) =>
      db.query<{ count: string }>("select count(*)::text as count from public.chat_messages where group_id = $1", [
        groupId,
      ]),
    );
    expect(Number(rows[0]!.count)).toBe(1);
  }, 180_000);

  it("denies outsiders before and pending invitees after their wrap with their own signed envelopes, and anonymous callers", async () => {
    const [owner, invited, outsider] = await createTestUsers(3);
    const groupId = await freshKeyedGroup(owner, []);
    const probe = async (user: TestUser) => {
      const scratchId = await freshKeyedGroup(user, []);
      const { args } = await (await chatOf(user)).seal({ groupId: scratchId, text: "sonda de negação" });
      return { ...args, p_group_id: groupId, p_client_id: crypto.randomUUID() };
    };

    expect(await expectRpcError(clientOf(outsider).rpc("send_message", await probe(outsider)))).toBe("not_a_member");
    expect(await expectRpcError(clientOf(invited).rpc("send_message", await probe(invited)))).toBe("not_a_member");

    const ownerActor = await actorOf(owner);
    const invite: KeyedInviteArgs = {
      p_group_id: groupId,
      p_user_id: invited.id,
      p_wraps: await ownerActor.wrapEpochs(groupId, [(await chatOf(invited)).publicKey()]),
    };
    await rpcDecoded(ownerActor.client, "invite_member", invite, decodeMutationAck);
    expect(await expectRpcError(clientOf(invited).rpc("send_message", await probe(invited)))).toBe("not_a_member");

    const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      auth: { persistSession: false },
    });
    expect(await expectRpcError(anon.rpc("send_message", await probe(outsider)))).toMatch(
      /permission denied for function send_message/,
    );

    const { rows } = await withPg((db) =>
      db.query<{ count: string }>("select count(*)::text as count from public.chat_messages where group_id = $1", [
        groupId,
      ]),
    );
    expect(Number(rows[0]!.count)).toBe(0);
    const fanout = await deliveries(
      `user:${owner.id}`,
      `user:${invited.id}`,
      `user:${outsider.id}`,
      `group:${groupId}`,
    );
    expect(fanout.filter((delivery) => delivery.event === "sealed_message")).toHaveLength(0);
    expect(fanout.filter((delivery) => delivery.event === "chat_activity")).toHaveLength(0);
  }, 180_000);

  it("replays the identical envelope for the same actor and refuses mismatches with invalid_argument", async () => {
    const [alice, bob] = await createTestUsers(2);
    const groupId = await freshKeyedGroup(alice, [bob]);
    const aliceChat = await chatOf(alice);
    const seal = await aliceChat.seal({ groupId, text: "replay estável" });
    const first = actorRpcValue(await clientOf(alice).rpc("send_message", seal.args), decodeSealedChatRow);
    expect(actorRpcValue(await clientOf(alice).rpc("send_message", seal.args), decodeSealedChatRow)).toEqual(first);

    const divergent = await aliceChat.seal({ groupId, text: "conteúdo divergente", clientId: seal.args.p_client_id });
    expect(await expectRpcError(clientOf(alice).rpc("send_message", divergent.args))).toBe("invalid_argument");
    expect(await expectRpcError(clientOf(bob).rpc("send_message", seal.args))).toBe("invalid_argument");

    const { rows } = await withPg((db) =>
      db.query<{ count: string }>("select count(*)::text as count from public.chat_messages where client_id = $1", [
        seal.args.p_client_id,
      ]),
    );
    expect(Number(rows[0]!.count)).toBe(1);
  }, 180_000);

  it("refuses pending rotation and stale epochs while committed envelopes still replay", async () => {
    const [owner, member, departing] = await createTestUsers(3);
    const groupId = await freshKeyedGroup(owner, [member, departing]);
    const memberChat = await chatOf(member);
    const committed = await memberChat.seal({ groupId, text: "antes da saída" });
    const committedRow = actorRpcValue(await clientOf(member).rpc("send_message", committed.args), decodeSealedChatRow);
    expect(committedRow.epoch).toBe(1);

    const { error } = await clientOf(owner).rpc("remove_member", { p_group_id: groupId, p_user_id: departing.id });
    expect(error).toBeNull();
    const stopped = await memberChat.seal({ groupId, text: "durante a rotação" });
    expect(await expectRpcError(clientOf(member).rpc("send_message", stopped.args))).toBe("epoch_rotation_required");

    expect(await (await actorOf(owner)).rotate(groupId)).toBe(2);

    const stale = await memberChat.seal({ groupId, text: "época antiga", epoch: 1 });
    expect(await expectRpcError(clientOf(member).rpc("send_message", stale.args))).toBe("stale_epoch");

    const mismatch = await memberChat.seal({
      groupId,
      text: "outro conteúdo",
      clientId: committed.args.p_client_id,
      epoch: 1,
    });
    expect(await expectRpcError(clientOf(member).rpc("send_message", mismatch.args))).toBe("invalid_argument");

    expect(actorRpcValue(await clientOf(member).rpc("send_message", committed.args), decodeSealedChatRow)).toEqual(
      committedRow,
    );

    const fresh = await memberChat.seal({ groupId, text: "época nova" });
    const freshRow = actorRpcValue(await clientOf(member).rpc("send_message", fresh.args), decodeSealedChatRow);
    expect(freshRow.epoch).toBe(2);
    expect((await memberChat.open(freshRow)).content).toBe("época nova");
  }, 180_000);

  it("refuses closed-DM writes, keeps their replays and denies blocked contacts in both directions", async () => {
    const [dana, eli, fabio, greta] = await createTestUsers(4);
    const dmClosedId = await freshKeyedDm(dana, eli);
    const danaChat = await chatOf(dana);
    const seal = await danaChat.seal({ groupId: dmClosedId, text: "dm selada" });
    const row = actorRpcValue(await clientOf(dana).rpc("send_message", seal.args), decodeSealedChatRow);
    expect((await (await chatOf(eli)).open(row)).content).toBe("dm selada");
    const {
      rows: [stored],
    } = await withPg((db) =>
      db.query<{ ct: string }>("select ct::text as ct from public.chat_messages where client_id = $1", [
        seal.args.p_client_id,
      ]),
    );
    expect(stored).toEqual({ ct: seal.args.p_ct });

    await withPg((db) => db.query("update public.groups set dm_closed_at = now() where id = $1", [dmClosedId]));
    const next = await danaChat.seal({ groupId: dmClosedId, text: "depois do fecho" });
    expect(await expectRpcError(clientOf(dana).rpc("send_message", next.args))).toBe("dm_closed");
    expect(actorRpcValue(await clientOf(dana).rpc("send_message", seal.args), decodeSealedChatRow)).toEqual(row);

    const dmBlockedId = await freshKeyedDm(fabio, greta);
    const { error } = await clientOf(fabio).rpc("block_user", { p_user_id: greta.id });
    expect(error).toBeNull();
    const fromFabio = await (await chatOf(fabio)).seal({ groupId: dmBlockedId, text: "bloqueio" });
    expect(await expectRpcError(clientOf(fabio).rpc("send_message", fromFabio.args))).toBe("member_excluded");
    const fromGreta = await (await chatOf(greta)).seal({ groupId: dmBlockedId, text: "resposta" });
    expect(await expectRpcError(clientOf(greta).rpc("send_message", fromGreta.args))).toBe("member_excluded");
  }, 180_000);

  it.each(["erase_chat_message", "delete_account"] as const)(
    "keeps a peer-visible tombstone after %s",
    async (rpc) => {
      if (!adminClient) throw new Error("service role key missing");
      const [sender, peer] = await createTestUsers(2);
      const groupId = await freshKeyedGroup(sender, [peer]);
      const seal = await (await chatOf(sender)).seal({ groupId, text: "mensagem para apagar" });
      const sent = actorRpcValue(await clientOf(sender).rpc("send_message", seal.args), decodeSealedChatRow);
      expect(sent).toMatchObject({ erased: false, ct: seal.args.p_ct });
      const { id, clientId, senderId, createdAt } = sent;
      const tombstone = {
        id,
        clientId,
        groupId,
        senderId,
        erased: true,
        epoch: null,
        senderGeneration: null,
        ct: null,
        commitment: null,
        signature: null,
      };
      const expectTombstone = (message: SealedChatRow) => {
        expect(message).toMatchObject(tombstone);
        expect(canonicalizeTimestamp(message.createdAt, [])).toEqual({ ok: true, value: createdAt });
      };

      const peerTopic = `user:${peer.id}`;
      const userTopics = [peerTopic, `user:${sender.id}`].sort();
      const messageDeliveries = async () =>
        (await deliveries(...userTopics, `chat:${groupId}`, `group:${groupId}`)).filter(
          ({ payload: { message } }) => z.object({ id: z.literal(id) }).safeParse(message).success,
        );
      const conversation = () => readFixtureConversation(clientOf(peer), groupId);
      const metadata = () => readFixtureMetadata(clientOf(peer), groupId);
      const [historyBefore, previewBefore, bootstrap, fanoutBefore] = await Promise.all([
        conversation(),
        metadata(),
        readFixtureBootstrap(clientOf(peer)),
        messageDeliveries(),
      ]);
      expect(historyBefore).toMatchObject({ messages: [sent], messageCursor: null, messagesComplete: true });
      expect(previewBefore).toMatchObject({ lastMessage: sent, unreadCount: 1 });
      expect(bootstrap.groups.find(({ group }) => group.id === groupId)).toEqual(previewBefore);
      expect(fanoutBefore.map(({ topic, event }) => [topic, event]).sort()).toEqual(
        userTopics.map((topic) => [topic, "sealed_message"]),
      );
      for (const { payload } of fanoutBefore) {
        expect(actorRpcValue({ data: payload.message, error: null }, decodeSealedChatRow)).toEqual(sent);
      }

      if (rpc === "erase_chat_message") {
        expectTombstone(
          actorRpcValue(await adminClient.rpc("erase_chat_message", { p_message_id: id }), decodeSealedChatRow),
        );
      } else {
        const { data, error } = await adminClient.rpc("delete_account", { p_user_id: sender.id });
        expect(error).toBeNull();
        expect(data).toMatchObject({ userId: sender.id, deletedAt: expect.any(String) });
      }

      const [historyAfter, previewAfter, { rows: stored }, fanoutAfter] = await Promise.all([
        conversation(),
        metadata(),
        withPg((db) =>
          db.query<Record<string, unknown>>(
            "select erased_at, ct, commitment, signature, epoch, sender_generation" +
              " from public.chat_messages where id = $1",
            [id],
          ),
        ),
        messageDeliveries(),
      ]);
      expect(historyAfter.messages).toHaveLength(1);
      for (const message of historyAfter.messages) expectTombstone(message);
      expectTombstone(previewAfter.lastMessage!);
      expect(stored).toEqual([
        {
          erased_at: expect.any(Date),
          ct: null,
          commitment: null,
          signature: null,
          epoch: null,
          sender_generation: null,
        },
      ]);
      const remainingTopics = rpc === "erase_chat_message" ? userTopics : [peerTopic];
      expect(fanoutAfter.map(({ topic, event }) => [topic, event]).sort()).toEqual(
        remainingTopics.map((topic) => [topic, "sealed_message"]),
      );
      for (const { payload } of fanoutAfter) {
        expectTombstone(actorRpcValue({ data: payload.message, error: null }, decodeSealedChatRow));
      }
    },
    180_000,
  );

  it("has no clear column, rejects partial sealed tuples and admits exactly sealed or tombstone shapes", async () => {
    const [sender] = await createTestUsers(1);
    const groupId = await freshKeyedGroup(sender, []);
    const generation = (await chatOf(sender)).publicKey().generation;
    const { rows: columns } = await withPg((db) =>
      db.query<{ column_name: string }>(
        "select column_name from information_schema.columns where table_schema = 'public' and table_name = 'chat_messages'",
      ),
    );
    expect(columns.map(({ column_name }) => column_name)).not.toContain("content");
    const { error: clearSend } = await clientOf(sender).rpc("send_message", {
      p_client_id: crypto.randomUUID(),
      p_group_id: groupId,
      p_content: "texto claro",
    });
    expect(clearSend?.code).toBe("PGRST202");

    const bytes = (length: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(length)));
    const insert =
      "insert into public.chat_messages (client_id, group_id, sender_id, erased_at," +
      " epoch, sender_generation, ct, commitment, signature) values";
    const rejected = async (values: string, params: unknown[], constraint: RegExp) => {
      await expect(
        withPg(async (db) => {
          await db.query("begin");
          try {
            await db.query(`${insert} ${values}`, params);
          } finally {
            await db.query("rollback");
          }
        }),
      ).rejects.toThrow(constraint);
    };
    await rejected(
      "($1,$2,$3,null,null,null,null,null,null)",
      [crypto.randomUUID(), groupId, sender.id],
      /sealed_only/,
    );
    await rejected(
      "($1,$2,$3,now(),$4,$5,$6,$7,$8)",
      [crypto.randomUUID(), groupId, sender.id, 1, generation, bytes(70), bytes(32), bytes(64)],
      /sealed_only/,
    );
    await rejected(
      "($1,$2,$3,null,$4,$5,$6,null,null)",
      [crypto.randomUUID(), groupId, sender.id, 1, generation, bytes(70)],
      /sealed_only/,
    );
    await rejected(
      "($1,$2,$3,null,null,null,null,null,$4)",
      [crypto.randomUUID(), groupId, sender.id, bytes(64)],
      /sealed_only/,
    );
    await rejected(
      "($1,$2,$3,null,$4,null,null,null,null)",
      [crypto.randomUUID(), groupId, sender.id, 1],
      /sealed_only/,
    );
    await rejected(
      "($1,$2,$3,null,$4,$5,$6,$7,$8)",
      [crypto.randomUUID(), groupId, sender.id, 9, generation, bytes(70), bytes(32), bytes(64)],
      /group_epoch_fk/,
    );
    await rejected(
      "($1,$2,$3,null,$4,$5,$6,$7,$8)",
      [crypto.randomUUID(), groupId, sender.id, 1, 9, bytes(70), bytes(32), bytes(64)],
      /sender_generation_fk/,
    );

    const sealedClientId = crypto.randomUUID();
    const tombstoneClientId = crypto.randomUUID();
    const stored = await withPg(async (db) => {
      await db.query("begin");
      try {
        await db.query(`${insert} ($1,$2,$3,null,$4,$5,$6,$7,$8)`, [
          sealedClientId,
          groupId,
          sender.id,
          1,
          generation,
          bytes(70),
          bytes(32),
          bytes(64),
        ]);
        await db.query(`${insert} ($1,$2,$3,now(),null,null,null,null,null)`, [tombstoneClientId, groupId, sender.id]);
        const { rows } = await db.query<{ erased: boolean }>(
          "select erased_at is not null as erased from public.chat_messages where client_id = any($1::uuid[]) order by erased",
          [[sealedClientId, tombstoneClientId]],
        );
        return rows;
      } finally {
        await db.query("rollback");
      }
    });
    expect(stored).toEqual([{ erased: false }, { erased: true }]);
  }, 180_000);
});
