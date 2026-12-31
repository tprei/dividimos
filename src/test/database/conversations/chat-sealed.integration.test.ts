import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import * as z from "zod/mini";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { canonicalizeTimestamp } from "@/shared/kernel/timestamps";
import { decodeSealedChatRow, type SealedChatRow } from "@/groups/infrastructure/message-wire";
import {
  deniedFixtureProbe,
  openFixtureMessage,
  readFixtureBootstrap,
  readFixtureConversation,
  readFixtureMetadata,
  sealFixtureMessage,
  sendFixtureMessage,
  sendSealedFixture,
  TOMBSTONE,
} from "@/test/chat-fixture";
import type { SealedChatSendArgs } from "@/test/e2ee-actor-chat";
import { closeDm, createDm, createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import {
  acceptInvitation,
  anonymousVisitor,
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  expectRpcError,
  inviteArgs,
  queryRows,
  rpcDecoded,
  serviceClient,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

type RealtimeDelivery = { topic: string; event: string; payload: Record<string, unknown> };

async function deliveries(...topics: string[]): Promise<RealtimeDelivery[]> {
  return queryRows<RealtimeDelivery>(
    "select topic, event, payload from realtime.messages where topic = any($1::text[])",
    [topics],
  );
}

async function storedMessages(groupId: string): Promise<number> {
  const rows = await queryRows("select 1 from public.chat_messages where group_id = $1", [groupId]);
  return rows.length;
}

function refusal(user: TestUser, args: SealedChatSendArgs): Promise<string> {
  return expectRpcError(authenticateAs(user).rpc("send_message", args));
}

describe.skipIf(!isIntegrationTestReady)("sealed chat RPC — send_message", () => {
  async function acceptedDm(owner: TestUser, peer: TestUser): Promise<string> {
    const groupId = await createDm(owner, peer.id);
    await acceptInvitation(peer, groupId);
    return groupId;
  }

  it("stores a fully sealed row without clear content and fans it out only on private user topics", async () => {
    const [alice, bob, carol] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob, carol] });
    const seal = await sealFixtureMessage(alice, { groupId, text: "mensagem selada" });
    const row = await sendSealedFixture(alice, seal);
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

    const [stored] = await queryRows(
      "select erased_at, ct::text as ct, commitment::text as commitment, signature::text as signature," +
        " epoch, sender_generation from public.chat_messages where client_id = $1",
      [seal.args.p_client_id],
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

    for (const reader of [bob, alice]) {
      const opened = await openFixtureMessage(reader, row);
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
    const groupId = await createKeyedGroup({ owner: author, accepted: [member, blocker] });
    const { error } = await authenticateAs(blocker).rpc("block_user", { p_user_id: author.id });
    expect(error).toBeNull();
    const seal = await sealFixtureMessage(author, { groupId, text: "depois do bloqueio" });
    const first = await sendSealedFixture(author, seal);

    const topics = [`user:${author.id}`, `user:${member.id}`, `user:${blocker.id}`, `group:${groupId}`];
    const afterSend = await deliveries(...topics);
    expect(
      afterSend
        .filter((delivery) => delivery.event === "sealed_message")
        .map((delivery) => delivery.topic)
        .sort(),
    ).toEqual([`user:${author.id}`, `user:${member.id}`].sort());
    expect(afterSend.filter((delivery) => delivery.event === "chat_activity")).toHaveLength(1);

    expect(await sendSealedFixture(author, seal)).toEqual(first);
    const afterReplay = await deliveries(...topics);
    expect(afterReplay.filter((delivery) => delivery.event === "sealed_message")).toHaveLength(2);
    expect(afterReplay.filter((delivery) => delivery.event === "chat_activity")).toHaveLength(1);
    expect(await storedMessages(groupId)).toBe(1);
  }, 180_000);

  it("denies outsiders before and pending invitees after their wrap with their own signed envelopes, and anonymous callers", async () => {
    const [owner, invited, outsider] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner, accepted: [] });

    expect(await refusal(outsider, await deniedFixtureProbe(outsider, groupId))).toBe("not_a_member");
    expect(await refusal(invited, await deniedFixtureProbe(invited, groupId))).toBe("not_a_member");

    await rpcDecoded(
      authenticateAs(owner),
      "invite_member",
      await inviteArgs(owner, groupId, invited.id),
      decodeMutationAck,
    );
    expect(await refusal(invited, await deniedFixtureProbe(invited, groupId))).toBe("not_a_member");

    const outsiderProbe = await deniedFixtureProbe(outsider, groupId);
    expect(await expectRpcError(anonymousVisitor().rpc("send_message", outsiderProbe))).toMatch(
      /permission denied for function send_message/,
    );

    expect(await storedMessages(groupId)).toBe(0);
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
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob] });
    const seal = await sealFixtureMessage(alice, { groupId, text: "replay estável" });
    const first = await sendSealedFixture(alice, seal);
    expect(await sendSealedFixture(alice, seal)).toEqual(first);

    const divergent = await sealFixtureMessage(alice, {
      groupId,
      text: "conteúdo divergente",
      clientId: seal.args.p_client_id,
    });
    expect(await refusal(alice, divergent.args)).toBe("invalid_argument");
    expect(await refusal(bob, seal.args)).toBe("invalid_argument");

    expect(
      await queryRows("select client_id from public.chat_messages where client_id = $1", [seal.args.p_client_id]),
    ).toHaveLength(1);
  }, 180_000);

  it("refuses pending rotation and stale epochs while committed envelopes still replay", async () => {
    const [owner, member, departing] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner, accepted: [member, departing] });
    const committed = await sealFixtureMessage(member, { groupId, text: "antes da saída" });
    const committedRow = await sendSealedFixture(member, committed);
    expect(committedRow.epoch).toBe(1);

    const { error } = await authenticateAs(owner).rpc("remove_member", {
      p_group_id: groupId,
      p_user_id: departing.id,
    });
    expect(error).toBeNull();
    const stopped = await sealFixtureMessage(member, { groupId, text: "durante a rotação" });
    expect(await refusal(member, stopped.args)).toBe("epoch_rotation_required");

    expect(await (await createE2eeActor(owner)).rotate(groupId)).toBe(2);

    const stale = await sealFixtureMessage(member, { groupId, text: "época antiga", epoch: 1 });
    expect(await refusal(member, stale.args)).toBe("stale_epoch");

    const mismatch = await sealFixtureMessage(member, {
      groupId,
      text: "outro conteúdo",
      clientId: committed.args.p_client_id,
      epoch: 1,
    });
    expect(await refusal(member, mismatch.args)).toBe("invalid_argument");

    expect(await sendSealedFixture(member, committed)).toEqual(committedRow);

    const freshRow = await sendFixtureMessage(member, { groupId, text: "época nova" });
    expect(freshRow.epoch).toBe(2);
    expect((await openFixtureMessage(member, freshRow)).content).toBe("época nova");
  }, 180_000);

  it("refuses closed-DM writes, keeps their replays and denies blocked contacts in both directions", async () => {
    const [dana, eli, fabio, greta] = await createTestUsers(4);
    const dmClosedId = await acceptedDm(dana, eli);
    const seal = await sealFixtureMessage(dana, { groupId: dmClosedId, text: "dm selada" });
    const row = await sendSealedFixture(dana, seal);
    expect((await openFixtureMessage(eli, row)).content).toBe("dm selada");
    expect(
      await queryRows("select ct::text as ct from public.chat_messages where client_id = $1", [seal.args.p_client_id]),
    ).toEqual([{ ct: seal.args.p_ct }]);

    await closeDm(dmClosedId);
    const next = await sealFixtureMessage(dana, { groupId: dmClosedId, text: "depois do fecho" });
    expect(await refusal(dana, next.args)).toBe("dm_closed");
    expect(await sendSealedFixture(dana, seal)).toEqual(row);

    const dmBlockedId = await acceptedDm(fabio, greta);
    const { error } = await authenticateAs(fabio).rpc("block_user", { p_user_id: greta.id });
    expect(error).toBeNull();
    const fromFabio = await sealFixtureMessage(fabio, { groupId: dmBlockedId, text: "bloqueio" });
    expect(await refusal(fabio, fromFabio.args)).toBe("member_excluded");
    const fromGreta = await sealFixtureMessage(greta, { groupId: dmBlockedId, text: "resposta" });
    expect(await refusal(greta, fromGreta.args)).toBe("member_excluded");
  }, 180_000);

  it.each(["erase_chat_message", "delete_account"] as const)(
    "keeps a peer-visible tombstone after %s",
    async (rpc) => {
      const [sender, peer] = await createTestUsers(2);
      const groupId = await createKeyedGroup({ owner: sender, accepted: [peer] });
      const seal = await sealFixtureMessage(sender, { groupId, text: "mensagem para apagar" });
      const sent = await sendSealedFixture(sender, seal);
      expect(sent).toMatchObject({ erased: false, ct: seal.args.p_ct });
      const { id, clientId, senderId, createdAt } = sent;
      const expectTombstone = (message: SealedChatRow) => {
        expect(message).toMatchObject({ ...TOMBSTONE, id, clientId, groupId, senderId });
        expect(canonicalizeTimestamp(message.createdAt, [])).toEqual({ ok: true, value: createdAt });
      };

      const peerTopic = `user:${peer.id}`;
      const userTopics = [peerTopic, `user:${sender.id}`].sort();
      const messageDeliveries = async () =>
        (await deliveries(...userTopics, `chat:${groupId}`, `group:${groupId}`)).filter(
          ({ payload: { message } }) => z.object({ id: z.literal(id) }).safeParse(message).success,
        );
      const conversation = () => readFixtureConversation(authenticateAs(peer), groupId);
      const metadata = () => readFixtureMetadata(authenticateAs(peer), groupId);
      const [historyBefore, previewBefore, bootstrap, fanoutBefore] = await Promise.all([
        conversation(),
        metadata(),
        readFixtureBootstrap(authenticateAs(peer)),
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
          actorRpcValue(await serviceClient().rpc("erase_chat_message", { p_message_id: id }), decodeSealedChatRow),
        );
      } else {
        const { data, error } = await serviceClient().rpc("delete_account", { p_user_id: sender.id });
        expect(error).toBeNull();
        expect(data).toMatchObject({ userId: sender.id, deletedAt: expect.any(String) });
      }

      const [historyAfter, previewAfter, stored, fanoutAfter] = await Promise.all([
        conversation(),
        metadata(),
        queryRows(
          "select erased_at, ct, commitment, signature, epoch, sender_generation" +
            " from public.chat_messages where id = $1",
          [id],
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
    const groupId = await createKeyedGroup({ owner: sender, accepted: [] });
    const generation = (await createE2eeActor(sender)).publicKey().generation;
    const columns = await queryRows<{ column_name: string }>(
      "select column_name from information_schema.columns where table_schema = 'public' and table_name = 'chat_messages'",
    );
    expect(columns.map(({ column_name }) => column_name)).not.toContain("content");
    const client: SupabaseClient = authenticateAs(sender);
    const { error: clearSend } = await client.rpc("send_message", {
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
      const identity = [crypto.randomUUID(), groupId, sender.id];
      await expect(
        withPg(async (db) => {
          await db.query("begin");
          try {
            await db.query(`${insert} ${values}`, [...identity, ...params]);
          } finally {
            await db.query("rollback");
          }
        }),
      ).rejects.toThrow(constraint);
    };
    await rejected("($1,$2,$3,null,null,null,null,null,null)", [], /sealed_only/);
    await rejected("($1,$2,$3,now(),$4,$5,$6,$7,$8)", [1, generation, bytes(70), bytes(32), bytes(64)], /sealed_only/);
    await rejected("($1,$2,$3,null,$4,$5,$6,null,null)", [1, generation, bytes(70)], /sealed_only/);
    await rejected("($1,$2,$3,null,null,null,null,null,$4)", [bytes(64)], /sealed_only/);
    await rejected("($1,$2,$3,null,$4,null,null,null,null)", [1], /sealed_only/);
    await rejected(
      "($1,$2,$3,null,$4,$5,$6,$7,$8)",
      [9, generation, bytes(70), bytes(32), bytes(64)],
      /group_epoch_fk/,
    );
    await rejected("($1,$2,$3,null,$4,$5,$6,$7,$8)", [1, 9, bytes(70), bytes(32), bytes(64)], /sender_generation_fk/);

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
