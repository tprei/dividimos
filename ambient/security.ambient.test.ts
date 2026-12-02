import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { toPgBytea } from "../src/lib/e2ee/bytes";
import { isRecord } from "../src/lib/ledger/decode-expense";
import { createBotGroup } from "./actors";
import { BOT_SPECS, ensureTroupe, type Troupe } from "./bots";
import { edgeRetryFetch } from "./edge-retry";

// Production canary for the security fixes: every probe runs as the seeded
// bots, writes only inside a throwaway probe group, and cleans up in finally,
// so it is safe on the 30-minute schedule.

const PROTECTED_TABLES = [
  "users",
  "chat_messages",
  "push_subscriptions",
  "group_member_departures",
  "rate_limit_counters",
  "ledger_expenses",
  "ledger_expense_versions",
  "ledger_settlements",
  "ledger_guests",
  "ledger_membership_facts",
] as const;

const SERVICE_ONLY_RPCS: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ["delete_account", { p_user_id: "00000000-0000-4000-8000-000000000000" }],
  ["erase_chat_message", { p_message_id: "00000000-0000-4000-8000-000000000000" }],
  ["consume_ai_request", { p_user_id: "00000000-0000-4000-8000-000000000000" }],
  ["purge_realtime_message", { p_message_id: "00000000-0000-4000-8000-000000000000" }],
  [
    "is_former_member",
    {
      p_group_id: "00000000-0000-4000-8000-000000000000",
      p_user_id: "00000000-0000-4000-8000-000000000000",
    },
  ],
  [
    "claim_push_subscription",
    {
      p_user_id: "00000000-0000-4000-8000-000000000000",
      p_channel: "fcm",
      p_endpoint_digest: "probe",
      p_subscription_encrypted: "probe",
    },
  ],
];

const PROBE_GROUP_NAME = "Sonda de segurança (bots)";

let troupe: Troupe;
let anon: SupabaseClient;
const clients = new Map<string, SupabaseClient>();

function botClient(handle: string): SupabaseClient {
  const client = clients.get(handle);
  if (!client) throw new Error(`ambient: no client for ${handle}`);
  return client;
}

function botId(handle: string): string {
  const index = BOT_SPECS.findIndex((spec) => spec.handle === handle);
  return troupe.bots[index].id;
}

async function joinPrivate(client: SupabaseClient, topic: string): Promise<string> {
  const { promise, resolve } = Promise.withResolvers<string>();
  const channel = client.channel(topic, { config: { private: true } });
  channel.on("broadcast", { event: "probe" }, () => {}).subscribe((status) => {
    if (status === "SUBSCRIBED" || status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
      resolve(status);
    }
  }, 5000);
  const outcome = await promise;
  await client.removeChannel(channel);
  return outcome;
}

function sessionClient(accessToken: string): SupabaseClient {
  return createClient(troupe.env.supabaseUrl, troupe.env.anonKey, {
    accessToken: async () => accessToken,
    global: { fetch: edgeRetryFetch },
  });
}

beforeAll(async () => {
  troupe = await ensureTroupe();
  anon = createClient(troupe.env.supabaseUrl, troupe.env.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: edgeRetryFetch },
  });
  BOT_SPECS.forEach((spec, index) => {
    clients.set(spec.handle, sessionClient(troupe.bots[index].accessToken));
  });
});

afterAll(async () => {
  for (const client of clients.values()) {
    await client.removeAllChannels();
  }
});

describe("security canary", () => {
  it("refuses direct table reads for anon and bot sessions", async () => {
    for (const table of PROTECTED_TABLES) {
      const asAnon = await anon.from(table).select("*").limit(1);
      expect(asAnon.error, `anon read of ${table}`).not.toBeNull();
      const asBot = await botClient("bot_ana").from(table).select("*").limit(1);
      expect(asBot.error, `bot read of ${table}`).not.toBeNull();
    }
  });

  it("refuses service-only RPCs for bot sessions", async () => {
    for (const [fn, args] of SERVICE_ONLY_RPCS) {
      const { error } = await botClient("bot_ana").rpc(fn, args);
      expect(error?.message ?? "", fn).toMatch(/permission denied|Could not find the function/);
    }
  });

  it("admits a bot to its own user topic and refuses another bot's", async () => {
    const token = troupe.bots[BOT_SPECS.findIndex((spec) => spec.handle === "bot_ana")].accessToken;
    const client = sessionClient(token);
    await client.realtime.setAuth(token);
    const own = await joinPrivate(client, `user:${botId("bot_ana")}`);
    expect(own).toBe("SUBSCRIBED");
    const other = await joinPrivate(client, `user:${botId("bot_bruno")}`);
    expect(["CHANNEL_ERROR", "TIMED_OUT"]).toContain(other);
  });

  it("keeps a creator's block effective on side doors and uncapped settlements", async () => {
    const ana = await troupe.actorFor(botId("bot_ana"));
    const carla = await troupe.actorFor(botId("bot_carla"));
    const elisa = await troupe.actorFor(botId("bot_elisa"));
    const groupId = await createBotGroup({ groupId: crypto.randomUUID(), name: PROBE_GROUP_NAME, actors: [ana, carla] });
    try {
      expect((await ana.client.rpc("block_user", { p_user_id: elisa.userId })).error).toBeNull();

      const { sealed } = await carla.sealLinkKeyring(groupId);
      const { data: link, error: linkError } = await carla.client.rpc("create_invite_link", {
        p_group_id: groupId, p_sealed_keyring: toPgBytea(sealed),
      });
      expect(linkError).toBeNull();
      if (!isRecord(link) || typeof link.token !== "string") throw new Error("ambient: invalid invite link");
      const joined = await elisa.client.rpc("join_via_link", { p_token: link.token });
      expect(joined.error?.message).toBe("member_excluded");

      const id = crypto.randomUUID();
      const prepared = await carla.prepareSettlement({
        groupId, settlementId: id, operationId: id, fromKind: "user", fromId: carla.userId,
        toUserId: ana.userId, amountCents: 1, allowOverpay: true,
      });
      expect((await ana.client.rpc("block_user", { p_user_id: carla.userId })).error).toBeNull();
      await expect(prepared.send()).rejects.toMatchObject({ code: "member_excluded" });
    } finally {
      await ana.client.rpc("unblock_user", { p_user_id: elisa.userId });
      await ana.client.rpc("unblock_user", { p_user_id: carla.userId });
      const { error } = await ana.client.rpc("delete_group", { p_group_id: groupId });
      if (error) throw new Error(`ambient: could not clean up security probe: ${error.message}`);
    }
  });
});
