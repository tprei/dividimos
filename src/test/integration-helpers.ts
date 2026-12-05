import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterEach, expect } from "vitest";
import { importAeadKey } from "@/lib/e2ee/aead";
import { toPgBytea } from "@/lib/e2ee/bytes";
import type { Database } from "@/types/database";
import type { ValidationResult } from "@/lib/expense-money";
import { sealCreationProfile } from "@/lib/sync/sealed-group-profile";
import { epochProofArgs, type ActorPublicKey } from "./e2ee-actor-keyring";
import { openE2eeActor, type E2eeActor } from "./e2ee-actor";
import { openActorChat, type ActorChat } from "./e2ee-actor-chat";
import type { ActorAccountOpenings } from "./e2ee-actor-rpc";
import type { ExpensePayload, WireIssue } from "@/types/ledger";
import {
  adminClient,
  registerTestUser,
  unregisterTestUser,
  isIntegrationTestReady,
} from "./integration-setup";

export interface TestUser {
  id: string;
  email: string;
  handle: string;
  name: string;
  pixKeyType: "cpf" | "email" | "random";
  pixKeyHint: string;
  onboarded: boolean;
  password?: string;
  accessToken?: string;
  refreshToken?: string;
}

const fixtureUsers = new Map<string, TestUser>();
const actorOpenings: ActorAccountOpenings = new Map();
let actorSessions = new WeakMap<TestUser, { accessToken: string | undefined; actor: Promise<E2eeActor> }>();
let chatSessions = new WeakMap<TestUser, { accessToken: string | undefined; chat: Promise<TestChatActor> }>();
const actorSeed = new Uint8Array(32).fill(42);

afterEach(() => {
  actorSessions = new WeakMap();
  chatSessions = new WeakMap();
});

export interface CreateTestUserOptions {
  handle?: string;
  name?: string;
  email?: string;
  pixKeyType?: "cpf" | "email" | "random";
  onboarded?: boolean;
}

function generateTestId(): string {
  const ts = Date.now().toString(36).slice(-4);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${ts}_${rand}`;
}

/**
 * Signs the user in from a second device (fresh auth session) and returns a
 * client bound to it. Rebinds user.accessToken, so create any client for the
 * original session before calling this.
 */
export async function signInSecondSession(user: TestUser): Promise<SupabaseClient<Database>> {
  const anon = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false } },
  );
  const { data, error } = await anon.auth.signInWithPassword({
    email: user.email,
    password: user.password ?? "",
  });
  if (error || !data.session) {
    throw new Error(`second sign-in failed: ${error?.message ?? "no session"}`);
  }
  user.accessToken = data.session.access_token;
  return authenticateAs(user);
}

export async function createTestUser(
  options: CreateTestUserOptions = {},
): Promise<TestUser> {
  if (!isIntegrationTestReady || !adminClient) {
    throw new Error(
      "Integration tests require Supabase environment variables. " +
        "Run `supabase start` and ensure env vars are set.",
    );
  }

  const testId = generateTestId();
  const handle = options.handle ?? `test_${testId}`;
  const name = options.name ?? `Test User ${testId.slice(0, 8)}`;
  const email = options.email ?? `test_${testId}@test.dividimos.local`;
  const pixKeyType = options.pixKeyType ?? "email";
  const onboarded = options.onboarded ?? true;

  const { data: authData, error: authError } =
    await adminClient.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: { full_name: name },
    });

  if (authError || !authData.user) {
    throw new Error(`Failed to create auth user: ${authError?.message}`);
  }

  const userId = authData.user.id;
  registerTestUser(userId);

  const { error: profileError } = await adminClient
    .from("users")
    .update({
      handle,
      name,
      pix_key_type: pixKeyType,
      pix_key_hint: `${pixKeyType === "email" ? "test" : "***"}@hint.local`,
      onboarded,
    })
    .eq("id", userId);

  if (profileError) {
    await adminClient.auth.admin.deleteUser(userId);
    unregisterTestUser(userId);
    throw new Error(`Failed to update user profile: ${profileError.message}`);
  }

  const password = `test_${testId}_pass!`;
  await adminClient.auth.admin.updateUserById(userId, { password });

  const anonClient = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false } },
  );
  const { data: signInData, error: signInError } =
    await anonClient.auth.signInWithPassword({ email, password });

  if (signInError || !signInData.session) {
    throw new Error(`Failed to sign in test user: ${signInError?.message}`);
  }

  const user: TestUser = {
    id: userId,
    email,
    handle,
    name,
    pixKeyType,
    pixKeyHint: `${pixKeyType === "email" ? "test" : "***"}@hint.local`,
    onboarded,
    password,
    accessToken: signInData.session.access_token,
    refreshToken: signInData.session.refresh_token,
  };
  fixtureUsers.set(userId, user);
  return user;
}

export function authenticateAs(user: TestUser): SupabaseClient<Database> {
  if (!isIntegrationTestReady) {
    throw new Error(
      "Integration tests require Supabase environment variables. " +
        "Run `supabase start` and ensure env vars are set.",
    );
  }

  if (!user.accessToken) {
    throw new Error(`User ${user.handle} has no access token`);
  }

  return createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: {
        headers: { Authorization: `Bearer ${user.accessToken}` },
      },
      auth: { persistSession: false, autoRefreshToken: false },
    },
  );
}

export async function createTestUsers(
  count: number,
  baseOptions: CreateTestUserOptions = {},
): Promise<TestUser[]> {
  return Promise.all(
    Array.from({ length: count }, (_, i) =>
      createTestUser({
        ...baseOptions,
        handle: baseOptions.handle ? `${baseOptions.handle}_${i + 1}` : undefined,
        name: baseOptions.name ? `${baseOptions.name} ${i + 1}` : undefined,
      }),
    ),
  );
}

async function callRpc<T>(
  client: SupabaseClient<Database>,
  fn: string,
  args: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await client.rpc(fn as never, args as never);
  if (error) {
    throw new Error(error.message);
  }
  return data as T;
}

export function decodeRpcData<T>(
  fn: string,
  data: unknown,
  decode: (raw: unknown) => ValidationResult<T, WireIssue>,
): T {
  const result = decode(data);
  if (!result.ok) {
    throw new Error(
      `${fn} returned invalid wire data at ${result.issue.path.join(".")}`,
    );
  }
  return result.value;
}

type PublicFunctions = Database["public"]["Functions"];

export async function rpcDecoded<F extends keyof PublicFunctions, T>(
  client: SupabaseClient<Database>,
  fn: F,
  args: PublicFunctions[F]["Args"],
  decode: (raw: unknown) => ValidationResult<T, WireIssue>,
): Promise<T> {
  const { data, error } = await client.rpc(fn, args);
  if (error) {
    throw new Error(error.message);
  }
  return decodeRpcData(fn, data, decode);
}

function randomHexBytes(length: number): string {
  return `\\x${Buffer.from(crypto.getRandomValues(new Uint8Array(length))).toString("hex")}`;
}

/**
 * Returns the user's active key generation, inserting opaque generation-1
 * keys first when the user has none. The server never interprets key bytes,
 * so random bytes stand in for real Ed25519/X25519 keys in SQL contract tests.
 */
export async function registerTestKeys(user: { id: string }): Promise<number> {
  return withPg(async (client) => {
    await client.query(
      "insert into public.account_keys (user_id, generation, identity_public_key, encryption_public_key) " +
        "select $1, 1, extensions.gen_random_bytes(32), extensions.gen_random_bytes(32) " +
        "where not exists (select 1 from public.account_keys where user_id = $1)",
      [user.id],
    );
    const active = await client.query<{ generation: number }>(
      "select generation from public.account_keys where user_id = $1 and superseded_at is null",
      [user.id],
    );
    const row = active.rows[0];
    if (row === undefined) throw new Error(`user ${user.id} has keys but no active generation`);
    return row.generation;
  });
}

export type TestWrap = { epoch: number; recipientId: string; recipientGeneration: number; sealed: string };

/** Opaque wraps: one per (epoch, recipient) at each recipient's registered generation. */
export async function testWraps(
  recipients: readonly { id: string }[],
  epochs: readonly number[],
): Promise<TestWrap[]> {
  const wraps: TestWrap[] = [];
  for (const recipient of recipients) {
    const generation = await registerTestKeys(recipient);
    for (const epoch of epochs) {
      wraps.push({ epoch, recipientId: recipient.id, recipientGeneration: generation, sealed: randomHexBytes(80) });
    }
  }
  return wraps;
}

export type KeyedCreateArgs = Extract<PublicFunctions["create_group"]["Args"], { p_group_id: string }>;
export type KeyedDmCreateArgs = Required<Extract<PublicFunctions["get_or_create_dm"]["Args"], { p_wraps: unknown }>>;
export type KeyedInviteArgs = Extract<PublicFunctions["invite_member"]["Args"], { p_wraps: unknown }>;

export function createE2eeActor(user: TestUser): Promise<E2eeActor> {
  const held = actorSessions.get(user);
  if (held !== undefined && held.accessToken === user.accessToken) return held.actor;
  const actor = openE2eeActor({ userId: user.id, client: authenticateAs(user), seed: actorSeed }, actorOpenings);
  actorSessions.set(user, { accessToken: user.accessToken, actor });
  return actor;
}

export type TestChatActor = { client: SupabaseClient<Database>; chat: ActorChat };

export function createTestChatActor(user: TestUser): Promise<TestChatActor> {
  const held = chatSessions.get(user);
  if (held !== undefined && held.accessToken === user.accessToken) return held.chat;
  const chat = createE2eeActor(user).then(async (actor) => ({
    client: actor.client,
    chat: await openActorChat({
      userId: actor.userId, client: actor.client, seed: actorSeed, generation: actor.publicKey().generation,
    }, actorOpenings),
  }));
  chatSessions.set(user, { accessToken: user.accessToken, chat });
  return chat;
}

async function fixtureRecipient(recipient: string | ActorPublicKey): Promise<ActorPublicKey | undefined> {
  if (typeof recipient !== "string") return recipient;
  const user = fixtureUsers.get(recipient);
  return user?.onboarded ? (await createE2eeActor(user)).publicKey() : undefined;
}

async function newFixtureKeyring(
  creator: TestUser, input: { groupId: string; memberIds: readonly (string | ActorPublicKey)[] },
) {
  const owner = await createE2eeActor(creator);
  const members = new Map(input.memberIds.map((member) => [typeof member === "string" ? member : member.userId, member]));
  members.delete(creator.id);
  const recipients = (await Promise.all([...members.values()].map(fixtureRecipient)))
    .filter((recipient) => recipient !== undefined);
  const { proof, wraps, raw } = await owner.prepareKeyring({
    groupId: input.groupId, epoch: 1, recipients: [owner.publicKey(), ...recipients],
  });
  return { raw, args: { p_group_id: input.groupId, p_wraps: wraps, ...epochProofArgs(proof) } };
}

export async function createGroupArgs(
  creator: TestUser, name: string, memberIds: readonly string[] = [], groupId = crypto.randomUUID(),
): Promise<KeyedCreateArgs> {
  const { raw, args } = await newFixtureKeyring(creator, { groupId, memberIds });
  const profileCt = await sealCreationProfile({ groupId, key: await importAeadKey(raw), name });
  return { ...args, p_profile_ct: toPgBytea(profileCt), p_member_ids: [...memberIds] };
}

export async function dmArgs(
  actor: TestUser, peer: string | ActorPublicKey, groupId = crypto.randomUUID(),
): Promise<KeyedDmCreateArgs> {
  const p_user_id = typeof peer === "string" ? peer : peer.userId;
  const { args } = await newFixtureKeyring(actor, { groupId, memberIds: [peer] });
  return { ...args, p_user_id };
}

export async function inviteArgs(
  actor: TestUser, groupId: string, recipient: string | ActorPublicKey,
): Promise<KeyedInviteArgs> {
  const p_user_id = typeof recipient === "string" ? recipient : recipient.userId;
  const key = await fixtureRecipient(recipient);
  const wraps = key ? await (await createE2eeActor(actor)).wrapEpochs(groupId, [key]) : [];
  return { p_group_id: groupId, p_user_id, p_wraps: wraps };
}

export function wrapsForActive(actor: E2eeActor, groupId: string, recipientIds: readonly string[]) {
  return actor.wrapsForActive(groupId, recipientIds);
}

export async function createGroup(
  creator: TestUser,
  name: string,
  memberIds: string[] = [],
): Promise<{ groupId: string }> {
  const client = authenticateAs(creator);
  const data = await callRpc<{ groupId: string }>(client, "create_group", {
    p_name: name,
    p_member_ids: memberIds,
  });
  return { groupId: data.groupId };
}

export async function acceptInvitation(
  user: TestUser,
  groupId: string,
): Promise<void> {
  const client = authenticateAs(user);
  await callRpc<unknown>(client, "accept_invitation", { p_group_id: groupId });
}

export async function createGroupWithMembers(
  creator: TestUser,
  members: TestUser[],
  name = "Grupo teste",
): Promise<string> {
  const { groupId } = await createGroup(
    creator,
    name,
    members.map((member) => member.id),
  );
  for (const member of members) {
    await acceptInvitation(member, groupId);
  }
  return groupId;
}

/**
 * Creates a group with everyone already accepted, bypassing the RPC path.
 * Property soaks create far more groups per actor than the abuse limits a
 * human is allowed, and the ledger suites assert expense and settlement math,
 * not group creation.
 */
export async function createAcceptedGroupBySql(
  creator: TestUser,
  members: TestUser[],
  name = "Grupo teste",
): Promise<string> {
  const userIds = [creator.id, ...members.map((member) => member.id)];
  const result = await withPg((client) =>
    client.query<{ id: string }>(
      `with new_group as (
         insert into public.groups (kind, name, creator_id)
         values ('group', $1, $2)
         returning id
       ), inserted as (
         insert into public.group_members (group_id, user_id, status, accepted_at)
         select id, u, 'accepted', now()
         from new_group cross join unnest($3::uuid[]) as u
         returning group_id
       )
       select group_id as id from inserted limit 1`,
      [name, creator.id, userIds],
    ),
  );
  return result.rows[0].id;
}

export interface CreateExpenseInput {
  groupId: string;
  title?: string;
  occurredOn?: string;
  expenseType?: "itemized" | "single_amount";
  totalCents: number;
  serviceFeeBps?: number;
  fixedFeeCents?: number;
  payload: unknown;
  clientId?: string;
  receiptAccessKey?: string | null;
}

export async function createExpense(
  actor: TestUser,
  input: CreateExpenseInput,
): Promise<{
  expenseId: string;
  versionNo: number;
  ledgerVersion: number;
  eventId: number;
}> {
  const client = authenticateAs(actor);
  return callRpc(client, "create_expense", {
    p_client_id: input.clientId ?? crypto.randomUUID(),
    p_group_id: input.groupId,
    p_occurred_on: input.occurredOn ?? new Date().toISOString().slice(0, 10),
    p_title: input.title ?? "Despesa",
    p_merchant_name: null,
    p_expense_type: input.expenseType ?? "single_amount",
    p_total_cents: input.totalCents,
    p_service_fee_bps: input.serviceFeeBps ?? 0,
    p_fixed_fee_cents: input.fixedFeeCents ?? 0,
    p_chave_acesso: input.receiptAccessKey ?? null,
    p_payload: input.payload,
  });
}

export function equalSplitPayload(
  userIds: string[],
  totalCents: number,
  payerIndex = 0,
): ExpensePayload {
  const base = Math.floor(totalCents / userIds.length);
  const remainder = totalCents % userIds.length;
  const shares = userIds.map((_, index) => (index < remainder ? base + 1 : base));
  return {
    items: [],
    participants: userIds.map((userId) => ({ kind: "user", userId })),
    shares,
    payers: [{ participantIndex: payerIndex, amountCents: totalCents }],
    itemAssignments: null,
  };
}

export async function withPg<T>(
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  const dbUrl = process.env.SUPABASE_DB_URL;
  if (!dbUrl) {
    throw new Error(
      "SUPABASE_DB_URL is not set; direct database access is required.",
    );
  }
  const client = new Client(dbUrl);
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/**
 * Clears one rate-limit bucket for one subject. Only suites that reuse a
 * fixed fixture user across more calls than a real person would make in
 * the window may call it, and only for the bucket they would otherwise
 * saturate; limiter behavior itself is covered in
 * rpc-abuse-rate-limits.integration.test.ts, which never calls this.
 */
export async function requireGroupRotation(groupId: string): Promise<void> {
  const { rowCount } = await withPg((db) => db.query(
    "UPDATE public.groups SET rotation_required_at = now() WHERE id = $1 AND dm_closed_at IS NULL", [groupId],
  ));
  if (rowCount !== 1) throw new Error(`requireGroupRotation: ${groupId} is not an open group`);
}

/**
 * Clears one rate-limit bucket for one subject. Only suites that reuse a
 * fixed fixture user across more calls than a real person would make in
 * the window may call it, and only for the bucket they would otherwise
 * saturate; limiter behavior itself is covered in
 * rpc-abuse-rate-limits.integration.test.ts, which never calls this.
 */
export async function resetRateLimit(bucket: string, subject: string): Promise<void> {
  await withPg((client) =>
    client.query("DELETE FROM public.rate_limit_counters WHERE bucket = $1 AND subject = $2", [
      bucket,
      subject,
    ]),
  );
}

export async function getBalances(
  groupId: string,
): Promise<Array<{ kind: string; participant_id: string; net_cents: number }>> {
  return withPg(async (client) => {
    const result = await client.query<{
      kind: string;
      participant_id: string;
      net_cents: number;
    }>(
      "select kind, participant_id, net_cents::int " +
        "from public.group_balances where group_id = $1 " +
        "order by kind, participant_id",
      [groupId],
    );
    return result.rows;
  });
}

export async function expectRpcError(
  call: PromiseLike<{ error: { message: string } | null }>,
): Promise<string> {
  const { error } = await call;
  if (!error) {
    throw new Error("Expected RPC to fail, but it succeeded");
  }
  return error.message;
}

export async function expectMembershipDenied(
  call: () => PromiseLike<{ data: unknown; error: { message: string } | null }>,
  message: string | RegExp,
  groupId: string,
): Promise<void> {
  const facts = async () => (await withPg((pg) => pg.query(
    "SELECT seq, change, user_id FROM public.ledger_membership_facts WHERE group_id = $1 ORDER BY seq", [groupId],
  ))).rows;
  const before = await facts();
  const result = await call();
  expect(result.data).toBeNull();
  if (typeof message === "string") expect(result.error?.message).toBe(message);
  else expect(result.error?.message).toMatch(message);
  expect(await facts()).toEqual(before);
}
