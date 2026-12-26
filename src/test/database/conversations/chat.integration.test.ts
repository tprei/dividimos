import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { decodeSealedChatRow } from "@/groups/infrastructure/message-wire";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  expectRpcError,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { waitForDelivery } from "@/test/realtime-delivery";
import {
  invokeFixtureMessage,
  openFixtureMessage,
  sealFixtureMessage,
  sendFixtureMessage,
  sendSealedFixture,
} from "@/test/chat-fixture";

async function storedRows(clientId: string) {
  const { rows } = await withPg((client) =>
    client.query<{ sender_id: string; group_id: string; ct: string }>(
      "select sender_id, group_id, ct::text as ct from public.chat_messages where client_id = $1",
      [clientId],
    ),
  );
  return rows;
}

describe.skipIf(!isIntegrationTestReady)("chat RPC — send_message replay safety", () => {
  let alice: TestUser;
  let bob: TestUser;
  let groupId: string;
  let otherGroupId: string;

  beforeAll(async () => {
    [alice, bob] = await createTestUsers(2);
    groupId = await createKeyedGroup({ owner: alice, accepted: [bob], name: "Grupo chat" });
    otherGroupId = await createKeyedGroup({ owner: alice, accepted: [bob], name: "Grupo chat 2" });
  });

  it("replaying the same envelope returns the first message and a divergent retry cannot replace it", async () => {
    const original = await sealFixtureMessage(alice, { groupId, text: "mensagem original" });
    const first = await sendSealedFixture(alice, original);
    expect(await sendSealedFixture(alice, original)).toEqual(first);

    const divergent = await sealFixtureMessage(alice, {
      groupId, text: "conteúdo divergente", clientId: original.args.p_client_id,
    });
    expect(await expectRpcError(invokeFixtureMessage(authenticateAs(alice), divergent.args))).toBe("invalid_argument");

    expect(await storedRows(original.args.p_client_id)).toEqual([
      { sender_id: alice.id, group_id: groupId, ct: original.args.p_ct },
    ]);
    expect((await openFixtureMessage(bob, first)).content).toBe("mensagem original");
  });

  it("rejects a client id already used by another sender with invalid_argument", async () => {
    const fromAlice = await sendFixtureMessage(alice, { groupId, text: "de alice" });
    const fromBob = await sealFixtureMessage(bob, { groupId, text: "tentativa de bob", clientId: fromAlice.clientId });

    expect(await expectRpcError(invokeFixtureMessage(authenticateAs(bob), fromBob.args))).toBe("invalid_argument");

    const rows = await storedRows(fromAlice.clientId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.sender_id).toBe(alice.id);
  });

  it("rejects a client id already used in another group with invalid_argument", async () => {
    const first = await sendFixtureMessage(alice, { groupId, text: "no grupo um" });
    const elsewhere = await sealFixtureMessage(alice, { groupId: otherGroupId, text: "no grupo dois", clientId: first.clientId });

    expect(await expectRpcError(invokeFixtureMessage(authenticateAs(alice), elsewhere.args))).toBe("invalid_argument");

    const rows = await storedRows(first.clientId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.group_id).toBe(groupId);
  });
});

function subscribePrivate(channel: RealtimeChannel): Promise<void> {
  return new Promise((resolve, reject) => {
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        resolve();
      } else {
        reject(new Error(`${channel.topic} failed to subscribe: ${status}`));
      }
    }, 5_000);
  });
}

function channelObserver(channel: RealtimeChannel, event: string) {
  const seen: Array<Record<string, unknown>> = [];
  const waiters: Array<(payload: Record<string, unknown>) => void> = [];
  channel.on("broadcast", { event }, ({ payload }) => {
    seen.push(payload);
    for (const wake of waiters.splice(0)) wake(payload);
  });
  return {
    next(timeoutMs = 8_000): Promise<Record<string, unknown>> {
      const { promise, resolve, reject } = Promise.withResolvers<Record<string, unknown>>();
      if (seen.length > 0) {
        resolve(seen[0]!);
        return promise;
      }
      const timer = setTimeout(() => reject(new Error(`missing ${event} on ${channel.topic}`)), timeoutMs);
      waiters.push((payload) => {
        clearTimeout(timer);
        resolve(payload);
      });
      return promise;
    },
    expectNone(): Promise<void> {
      if (seen.length > 0) {
        return Promise.reject(new Error(`unexpected ${event} broadcast`));
      }
      const { promise, resolve, reject } = Promise.withResolvers<void>();
      const timer = setTimeout(resolve, 1_500);
      waiters.push(() => {
        clearTimeout(timer);
        reject(new Error(`unexpected ${event} broadcast`));
      });
      return promise;
    },
  };
}

function sealedDelivery(received: Record<string, unknown>, groupId: string) {
  expect(Object.keys(received).filter((key) => key !== "id").sort()).toEqual(["group_id", "message"]);
  expect(received.group_id).toBe(groupId);
  expect(Object.keys(received.message as Record<string, unknown>)).not.toContain("content");
  return actorRpcValue({ data: received.message, error: null }, decodeSealedChatRow);
}

describe.skipIf(!isIntegrationTestReady)(
  "chat RPC — private member broadcasts",
  () => {
    let alice: TestUser;
    let bob: TestUser;
    let carol: TestUser;
    let clientAlice: SupabaseClient;
    let clientBob: SupabaseClient;
    let clientCarol: SupabaseClient;
    let groupId: string;

    beforeEach(async () => {
      [alice, bob, carol] = await createTestUsers(3);
      clientAlice = authenticateAs(alice);
      clientBob = authenticateAs(bob);
      clientCarol = authenticateAs(carol);
      await Promise.all([
        clientAlice.realtime.setAuth(alice.accessToken!),
        clientBob.realtime.setAuth(bob.accessToken!),
        clientCarol.realtime.setAuth(carol.accessToken!),
      ]);
      groupId = await createKeyedGroup({ owner: alice, accepted: [bob, carol], name: "Grupo fanout" });
    });

    it("delivers the sealed message on each accepted member's user topic and never on the shared topics", async () => {
      const userChannelAlice = clientAlice.channel(`user:${alice.id}`, { config: { private: true } });
      const userChannelBob = clientBob.channel(`user:${bob.id}`, { config: { private: true } });
      const userChannelCarol = clientCarol.channel(`user:${carol.id}`, { config: { private: true } });
      const chatChannel = clientAlice.channel(`chat:${groupId}`, { config: { private: true } });
      const groupChannel = clientAlice.channel(`group:${groupId}`, { config: { private: true } });
      const userMessagesAlice = channelObserver(userChannelAlice, "sealed_message");
      const userMessagesBob = channelObserver(userChannelBob, "sealed_message");
      const userMessagesCarol = channelObserver(userChannelCarol, "sealed_message");
      const clearMessagesBob = channelObserver(userChannelBob, "message");
      const chatMessages = channelObserver(chatChannel, "sealed_message");
      const groupMessages = channelObserver(groupChannel, "sealed_message");
      const groupActivity = channelObserver(groupChannel, "chat_activity");

      const channels = [userChannelAlice, userChannelBob, userChannelCarol, chatChannel, groupChannel];
      try {
        await Promise.all(channels.map(subscribePrivate));
        await waitForDelivery(userChannelAlice);
        const sentMessage = await sendFixtureMessage(alice, { groupId, text: "conteúdo do grupo" });
        const [receivedByAlice, receivedByBob, receivedByCarol, activity] = await Promise.all([
          userMessagesAlice.next(),
          userMessagesBob.next(),
          userMessagesCarol.next(),
          groupActivity.next(),
        ]);

        for (const received of [receivedByAlice, receivedByBob, receivedByCarol]) {
          expect(sealedDelivery(received, groupId)).toEqual(sentMessage);
        }
        expect((await openFixtureMessage(bob, sealedDelivery(receivedByBob, groupId))).content).toBe("conteúdo do grupo");
        expect(Object.keys(activity).filter((key) => key !== "id")).toEqual(["group_id"]);
        expect(activity).toMatchObject({ group_id: groupId });

        await Promise.all([chatMessages.expectNone(), groupMessages.expectNone(), clearMessagesBob.expectNone()]);
      } finally {
        await Promise.all(channels.map((channel) => channel.unsubscribe()));
      }
    }, 180_000);

    it("stops delivering to a member removed before the send while accepted members still receive it", async () => {
      const userChannelCarol = clientCarol.channel(`user:${carol.id}`, { config: { private: true } });
      const chatChannel = clientCarol.channel(`chat:${groupId}`, { config: { private: true } });
      const userChannelBob = clientBob.channel(`user:${bob.id}`, { config: { private: true } });
      const userMessagesBob = channelObserver(userChannelBob, "sealed_message");
      const userMessagesCarol = channelObserver(userChannelCarol, "sealed_message");
      const chatMessages = channelObserver(chatChannel, "sealed_message");

      const channels = [userChannelBob, userChannelCarol, chatChannel];
      try {
        await Promise.all(channels.map(subscribePrivate));
        await waitForDelivery(userChannelBob);
        const { error } = await clientAlice.rpc("remove_member", {
          p_group_id: groupId,
          p_user_id: carol.id,
        });
        expect(error).toBeNull();
        expect(await (await createE2eeActor(alice)).rotate(groupId)).toBe(2);
        const sent = await sendFixtureMessage(bob, { groupId, text: "depois da saída" });
        expect(sent).toMatchObject({ senderId: bob.id, epoch: 2 });
        expect(sealedDelivery(await userMessagesBob.next(), groupId)).toEqual(sent);
        expect((await openFixtureMessage(bob, sent)).content).toBe("depois da saída");

        await Promise.all([userMessagesCarol.expectNone(), chatMessages.expectNone()]);
      } finally {
        await Promise.all(channels.map((channel) => channel.unsubscribe()));
      }
    }, 180_000);
  },
);
