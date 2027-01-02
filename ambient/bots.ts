import type { SupabaseClient } from "@supabase/supabase-js";
import { SeedHelper, type SeededUser } from "../e2e/seed-helper";
import { transfersFromBalances } from "../src/ledger/domain/transfers";
import type { Transfer } from "../src/ledger/domain/balances";
import { RequestError } from "../src/shared/kernel/request-error";
import { openE2eeActor, type E2eeActor } from "../src/test/e2ee-actor";
import { actorRpcVoid, openActorGroupMetadata } from "../src/test/e2ee-actor-rpc";
import type { Database } from "../src/shared/backend/database";
import { acceptBotInvite, archiveBotGroup, botClient, createBotGroup, isVerified, verifyActors } from "./actors";
import { note } from "./diary";
import { edgeRetryFetch } from "./edge-retry";
import { type AmbientEnv, readAmbientEnv } from "./env";

export interface BotSpec {
  handle: string;
  name: string;
}

export const BOT_SPECS: readonly BotSpec[] = [
  { handle: "bot_ana", name: "Ana (bot)" },
  { handle: "bot_bruno", name: "Bruno (bot)" },
  { handle: "bot_carla", name: "Carla (bot)" },
  { handle: "bot_diego", name: "Diego (bot)" },
  { handle: "bot_elisa", name: "Elisa (bot)" },
] as const;

const BOT_EMAIL_DOMAIN = "bots.dividimos.ai";
export const BOT_GROUP_NAME = "Bots da casa";
export const MAX_HOUSE_FACTS = 600;
export const MAX_ACTIVE_BOT_EXPENSES = 60;
export const MAX_BOT_CHAT_MESSAGES = 200;
const CHAT_SWEEP_BATCH = 100;

export const OWNER_HANDLE = process.env.AMBIENT_OWNER_HANDLE ?? "tprei";
export const JOURNEY_GROUP_PREFIX = "Jornada dos bots";
export const TRIP_GROUP_PREFIX = "Viagem dos bots";
const RETAIN_CLOSED_GROUPS = 4;

export interface Troupe {
  env: AmbientEnv;
  admin: SupabaseClient<Database>;
  bots: SeededUser[];
  groupId: string;
  actorFor(userId: string): Promise<E2eeActor>;
}

export async function pruneOldExpenses(troupe: Troupe): Promise<number> {
  const observer = await troupe.actorFor(troupe.bots[0].id);
  const state = await observer.sync(troupe.groupId);
  if (!isVerified(state)) throw new Error("ambient: cannot prune unverifiable expenses");
  const botIds = new Set(troupe.bots.map((bot) => bot.id));
  const active = [...state.expenses].filter(([, entry]) => entry.current?.lifecycle === "active");
  const excess = Math.max(0, active.length - MAX_ACTIVE_BOT_EXPENSES);
  let deleted = 0;
  for (const [expenseId, entry] of active) {
    if (deleted >= excess) break;
    if (!entry.creatorId || !botIds.has(entry.creatorId)) continue;
    const actor = await troupe.actorFor(entry.creatorId);
    await actor.deleteExpense({ groupId: troupe.groupId, expenseId });
    deleted++;
  }
  return deleted;
}

export async function sweepBotChat(troupe: Troupe): Promise<number> {
  const { admin, groupId } = troupe;
  const botIds = troupe.bots.map((bot) => bot.id);
  const reads = await admin.from("conversation_reads").select("last_read_message_id").eq("group_id", groupId);
  if (reads.error) throw new Error(`ambient: list house chat read markers failed: ${reads.error.message}`);
  const pinned = [...new Set(reads.data.flatMap(({ last_read_message_id }) =>
    last_read_message_id === null ? [] : [last_read_message_id]))];
  const keepUnpinned = Math.max(0, MAX_BOT_CHAT_MESSAGES - pinned.length);
  let candidates = admin.from("chat_messages").select("id").eq("group_id", groupId).in("sender_id", botIds);
  if (pinned.length > 0) candidates = candidates.not("id", "in", `(${pinned.join(",")})`);
  const listed = await candidates.order("created_at", { ascending: false }).order("id", { ascending: false })
    .range(keepUnpinned, keepUnpinned + CHAT_SWEEP_BATCH - 1);
  if (listed.error) throw new Error(`ambient: list old house chat failed: ${listed.error.message}`);
  if (listed.data.length === 0) return 0;

  const removed = await admin.from("chat_messages").delete({ count: "exact" })
    .eq("group_id", groupId).in("sender_id", botIds).in("id", listed.data.map(({ id }) => id));
  if (removed.error) throw new Error(`ambient: delete old house chat failed: ${removed.error.message}`);
  if (removed.count === null) throw new Error("ambient: missing house chat deletion count");
  return removed.count;
}

export function tripCreator<T extends { id: string }>(bots: readonly T[]): T {
  return bots[0];
}

export function journeyCreator<T extends { id: string }>(bots: readonly T[]): T {
  return bots[1];
}

export function houseCreator<T extends { id: string }>(bots: readonly T[]): T {
  return bots[3];
}

export type BotGroupKind = "trip" | "journey";

// Group names are sealed, so the kind comes from the creator, never from the name.
export function botGroupKind(
  group: { creator_id: string; kind: string },
  troupe: { bots: readonly { id: string }[] },
): BotGroupKind | null {
  if (group.kind !== "group") return null;
  if (group.creator_id === tripCreator(troupe.bots).id) return "trip";
  if (group.creator_id === journeyCreator(troupe.bots).id) return "journey";
  return null;
}

export async function listBotGroups(troupe: Troupe) {
  const { data, error } = await troupe.admin.from("groups")
    .select("id,creator_id,kind,ledger_version,group_members!inner(user_id,status,archived_at)")
    .in("creator_id", troupe.bots.map((bot) => bot.id)).not("current_epoch", "is", null)
    .order("created_at", { ascending: false }).order("id", { ascending: false });
  if (error) throw new Error(`ambient: list bot groups failed: ${error.message}`);
  return data;
}

export async function sweepBotGroups(troupe: Troupe): Promise<number> {
  const botIds = troupe.bots.map((bot) => bot.id);
  const groups = await listBotGroups(troupe);
  let retired = 0;
  for (const kind of ["journey", "trip"] as const) {
    const closed = groups.filter((group) => botGroupKind(group, troupe) === kind)
      .filter((group) => group.group_members.some((member) =>
        member.user_id === group.creator_id && member.archived_at !== null));
    for (const group of closed.slice(RETAIN_CLOSED_GROUPS)) {
      if (group.group_members.some((member) => !botIds.includes(member.user_id) || member.status !== "accepted")) continue;
      const actors = await Promise.all(group.group_members.map((member) => troupe.actorFor(member.user_id)));
      const states = await Promise.all(actors.map((actor) => actor.sync(group.id)));
      if (states.some((state, index) => !isVerified(state) || state.guestLabels.size !== 0 ||
          troupe.bots.some((bot) => state.departedUserIds.has(bot.id)) ||
          [...state.members.keys()].some((id) => !botIds.includes(id)) ||
          actors[index].projection(group.id).balances.length !== 0)) continue;

      const result = await troupe.admin.rpc("retire_closed_bot_group", {
        p_group_id: group.id, p_expected_ledger_version: group.ledger_version,
      });
      if (result.error) throw new Error(`ambient: retire group failed: ${result.error.message}`);
      if (result.data) retired++;
    }
  }
  return retired;
}

export async function settleBotTransfer(troupe: Troupe, groupId: string, transfer: Transfer, operationId: string) {
  if (transfer.fromKind !== "user") {
    throw new Error("ambient: bot settlement requires two users");
  }
  const actor = await troupe.actorFor(transfer.fromId);
  return actor.recordSettlement({
    groupId, settlementId: operationId, operationId, fromKind: "user", fromId: transfer.fromId,
    toUserId: transfer.toId, amountCents: transfer.amountCents, allowOverpay: false,
  });
}

interface UserRow {
  id: string;
  handle: string;
  name: string;
  is_bot: boolean;
}

async function ensureBot(
  admin: SupabaseClient<Database>,
  seed: SeedHelper,
  spec: BotSpec,
): Promise<SeededUser> {
  const email = `${spec.handle}@${BOT_EMAIL_DOMAIN}`;

  const { data: existingUser, error: lookupError } = await admin
    .from("users")
    .select("id,handle,name,is_bot")
    .eq("email", email)
    .maybeSingle<UserRow>();

  if (lookupError) {
    throw new Error(`ambient: lookup bot user (${email}) failed: ${lookupError.message}`);
  }

  let created = false;
  let row = existingUser;
  if (!row) {
    created = true;
    const { error: createAuthError } = await admin.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: { full_name: spec.name },
    });
    if (createAuthError) {
      throw new Error(`ambient: createUser (${email}) failed: ${createAuthError.message}`);
    }

    const { data: reselectedUser, error: reselectError } = await admin
      .from("users")
      .select("id,handle,name,is_bot")
      .eq("email", email)
      .maybeSingle<UserRow>();

    if (reselectError) {
      throw new Error(`ambient: re-select bot user (${email}) failed: ${reselectError.message}`);
    }
    if (!reselectedUser) {
      throw new Error(`ambient: user profile (${email}) missing after createUser`);
    }

    row = reselectedUser;
  }

  if (!created && row.handle !== spec.handle) {
    throw new Error(`ambient: ${email} has handle ${row.handle}, expected ${spec.handle}`);
  }

  if (created || !row.is_bot || row.name !== spec.name) {
    const { error: updateError } = await admin
      .from("users")
      .update({
        handle: spec.handle,
        is_bot: true,
        onboarded: true,
        name: spec.name,
      })
      .eq("id", row.id);

    if (updateError) {
      throw new Error(`ambient: update bot user (${email}) failed: ${updateError.message}`);
    }
  }

  const accessToken = await seed.mintAccessToken(row.id, email);
  const botUser: SeededUser = {
    id: row.id,
    email,
    handle: spec.handle,
    name: spec.name,
    onboarded: true,
    isBot: true,
    accessToken,
    refreshToken: "noop",
    accountKeys: null,
  };

  return botUser;
}

async function openHouse(
  admin: SupabaseClient<Database>,
  creator: E2eeActor,
  peers: readonly E2eeActor[],
): Promise<string> {
  const { data: created, error } = await admin.from("groups")
    .select("id,ledger_version,group_members(user_id,status)")
    .eq("creator_id", creator.userId).eq("kind", "group").not("current_epoch", "is", null)
    .order("created_at", { ascending: false }).order("id", { ascending: false });
  if (error) throw new Error(`ambient: list house groups failed: ${error.message}`);
  const names = await Promise.all(created.map(async ({ id }) => (await openActorGroupMetadata(creator, id)).group.name));
  const houses = created.filter((_, index) => names[index] === BOT_GROUP_NAME);

  const newest = houses.at(0);
  const current = newest && newest.ledger_version < MAX_HOUSE_FACTS ? newest : null;
  const groupId = current?.id ?? await createBotGroup({
    groupId: crypto.randomUUID(), name: BOT_GROUP_NAME, actors: [creator, ...peers],
  });
  if (current) {
    for (const peer of peers) {
      const member = current.group_members.find((row) => row.user_id === peer.userId);
      if (!member) {
        actorRpcVoid(await creator.client.rpc("invite_member", {
          p_group_id: groupId, p_user_id: peer.userId, p_wraps: await creator.wrapEpochs(groupId, [peer.publicKey()]),
        }));
      }
      if (member?.status !== "accepted") await acceptBotInvite(peer, groupId);
    }
  }

  for (const house of houses) {
    if (house.id === groupId) continue;
    await archiveBotGroup(creator, house.id);
    const retired = await admin.rpc("retire_closed_bot_group", {
      p_group_id: house.id, p_expected_ledger_version: house.ledger_version,
    });
    if (retired.error) throw new Error(`ambient: retire replaced house failed: ${retired.error.message}`);
    if (retired.data) note(`"${BOT_GROUP_NAME}" started over after ${house.ledger_version} events`);
  }
  return groupId;
}

export async function ensureTroupe(): Promise<Troupe> {
  const env = readAmbientEnv();

  const seed = new SeedHelper({
    supabaseUrl: env.supabaseUrl,
    anonKey: env.anonKey,
    serviceRoleKey: env.serviceRoleKey,
    jwtSecret: env.jwtSecret,
    fetch: edgeRetryFetch,
  });
  const admin: SupabaseClient<Database> = seed.admin;

  const bots: SeededUser[] = [];
  for (const spec of BOT_SPECS) {
    bots.push(await ensureBot(admin, seed, spec));
  }

  const byId = new Map(bots.map((bot) => [bot.id, bot]));
  const actors = new Map<string, Promise<E2eeActor>>();
  function actorFor(userId: string): Promise<E2eeActor> {
    const bot = byId.get(userId);
    if (!bot) throw new Error(`ambient: ${userId} is not a troupe bot`);
    const existing = actors.get(userId);
    if (existing) return existing;
    const opened = openE2eeActor({ userId, client: botClient(env, bot.accessToken), seed: env.botKeySeed });
    actors.set(userId, opened);
    return opened;
  }
  const troupeActors = await Promise.all(bots.map(async (bot) => {
    const actor = await actorFor(bot.id);
    bot.accountKeys = actor.bundle();
    return actor;
  }));
  const creator = await actorFor(houseCreator(bots).id);
  const groupId = await openHouse(admin, creator, troupeActors.filter((actor) => actor !== creator));
  const troupe: Troupe = { env, admin, bots, groupId, actorFor };
  await inviteOwner(troupe, creator, troupeActors);
  return troupe;
}

async function inviteOwner(troupe: Troupe, creator: E2eeActor, actors: readonly E2eeActor[]) {
  if (!OWNER_HANDLE) return;
  const { groupId } = troupe;
  const { data: owner, error } = await troupe.admin.from("users").select("id")
    .eq("handle", OWNER_HANDLE).eq("onboarded", true).eq("is_bot", false).is("deleted_at", null).maybeSingle();
  if (error) throw new Error(`ambient: lookup owner failed: ${error.message}`);
  if (!owner) return;
  const { data: membership, error: memberError } = await troupe.admin.from("group_members").select("status")
    .eq("group_id", groupId).eq("user_id", owner.id).maybeSingle();
  if (memberError) throw new Error(`ambient: owner membership lookup failed: ${memberError.message}`);
  const projection = await verifyActors({ groupId, actors });
  if (!membership) {
    if (projection.balances.length === 0) return;
    try {
      actorRpcVoid(await creator.client.rpc("invite_member", {
        p_group_id: groupId, p_user_id: owner.id, p_wraps: await creator.wrapsForActive(groupId, [owner.id]),
      }));
      note(`@${OWNER_HANDLE} was invited to watch ${BOT_GROUP_NAME}`);
    } catch (error) {
      if (!(error instanceof RequestError) || error.code !== "recipient_has_no_keys") throw error;
      note(`@${OWNER_HANDLE} needs account keys before watching ${BOT_GROUP_NAME}`);
    }
    return;
  }
  if (membership.status !== "accepted") return;

  for (;;) {
    await creator.sync(groupId);
    const transfer = transfersFromBalances(creator.projection(groupId).balances).find(
      (candidate) => candidate.toId === owner.id && troupe.bots.some((bot) => bot.id === candidate.fromId),
    );
    if (!transfer) break;
    await settleBotTransfer(troupe, groupId, transfer, crypto.randomUUID());
  }
}
