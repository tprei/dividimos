import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Client } from "pg";
import { toPgBytea } from "@/lib/e2ee/bytes";
import type { PixVaultV1 } from "@/lib/e2ee/pix-vault";
import {
  decodeChargePage, decodeInvitePreview, decodeLedgerClaimCapability, decodeLedgerConversation, decodeMutationAck,
} from "@/lib/ledger/decode";
import { decodeGroupLedgerMetadata } from "@/lib/ledger/decode-group-overview";
import type { GroupLedgerState } from "@/lib/ledger/facts/fold";
import { LedgerError } from "@/lib/sync/errors";
import type { AppendNewExpenseInput, AppendSettlementInput } from "@/lib/sync/ledger-write";
import { openE2eeActor, type E2eeActor } from "@/test/e2ee-actor";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { epochProofArgs } from "@/test/e2ee-actor-keyring";
import { actorRpcValue, actorRpcVoid } from "@/test/e2ee-actor-rpc";
import type { Database } from "@/types/database";
import type { ExpensePayload } from "@/types/ledger";

export type Observation = { label: string; value: unknown };
export type VerificationFixture = { identities: Record<string, string>; observations: Observation[] };
type ActorName = "alice" | "bob" | "carol" | "outsider";
type FinanceActor = Exclude<ActorName, "outsider">;
export type VerificationLedgerContext = {
  database: Client;
  admin: SupabaseClient<Database>;
  actors: Record<ActorName, SupabaseClient<Database>>;
};
type SeedRun = { context: VerificationLedgerContext; identities: Record<string, string>; actors: Record<FinanceActor, E2eeActor> };

const ACTOR_NAMES: readonly ActorName[] = ["alice", "bob", "carol", "outsider"];
const FINANCE_ACTORS: readonly FinanceActor[] = ["alice", "bob", "carol"];
const ACTOR_SEED = new Uint8Array(32).fill(23);
const RECEIPT_ACCESS_KEY = "35260927654896000136550010000927651092765109";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const ALICE_PIX: PixVaultV1 = { v: 1, type: "email", key: "alice-pix@verify-ledger.dividimos.local" };
const EXPECTED: Readonly<Record<string, unknown>> = {
  "expense:main:head": { versionNo: 2, lifecycle: "active" },
  "settlement:main:state": { valid: true, voided: true },
  "settlement:main:void": { ok: true },
  "replay:settlement:main": "settlement_voided",
  "guest:claim:resolve": "already_claimed",
  "guest:claim:owner": "user:carol",
  "receipt:expense:main": "32-byte digest",
  "ledger:outsider:read": "not_a_member",
  "dm:outsider:read": "not_a_member",
  "lookup:direct:authenticated": "denied",
  "pix:alice:read": pixDigest(ALICE_PIX),
  "pix:bob:read": pixDigest(ALICE_PIX),
  "pix:carol:read": pixDigest(ALICE_PIX),
};

function requireIdentity(identities: Record<string, string>, name: string): string {
  const value = identities[name];
  if (value === undefined) throw new Error(`ledger fixture identity ${name} is missing`);
  return value;
}

function pixDigest(pix: PixVaultV1 | null): string | null {
  return pix === null ? null : createHash("sha256").update(JSON.stringify([pix.v, pix.type, pix.key])).digest("hex");
}

function normalize(value: unknown, names: ReadonlyMap<string, string>, label: string): unknown {
  if (typeof value === "string") {
    const name = names.get(value);
    if (name !== undefined) return name;
    if (UUID.test(value)) throw new Error(`${label}: unmapped id ${value}`);
    return value;
  }
  if (Array.isArray(value)) return value.map((item) => normalize(item, names, label));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalize(item, names, label)]));
  }
  return value;
}

function expensePayload(participants: ExpensePayload["participants"], shares: number[]): ExpensePayload {
  return { items: [], participants, shares, payers: [{ participantIndex: 0, amountCents: 10000 }], itemAssignments: null };
}

function mainExpense(identities: Record<string, string>): AppendNewExpenseInput {
  const users = ["alice", "bob"].map((name) => ({ kind: "user" as const, userId: requireIdentity(identities, `user:${name}`) }));
  return {
    groupId: requireIdentity(identities, "group:main"), expenseId: requireIdentity(identities, "expense:main"),
    clientId: requireIdentity(identities, "expense:main:client"), assignmentRoomId: null, receiptAccessKey: RECEIPT_ACCESS_KEY,
    header: {
      title: "Verify Expense", occurredOn: "2026-11-27", expenseType: "single_amount", merchantName: null,
      totalCents: 10000, serviceFeeBasisPoints: 0, fixedFeeCents: 0,
    },
    payload: expensePayload(users, [5000, 5000]),
  };
}

function mainSettlement(identities: Record<string, string>): AppendSettlementInput {
  return {
    groupId: requireIdentity(identities, "group:main"), settlementId: requireIdentity(identities, "settlement:main"),
    operationId: requireIdentity(identities, "settlement:main:operation"), fromKind: "user",
    fromId: requireIdentity(identities, "user:bob"), toUserId: requireIdentity(identities, "user:alice"),
    amountCents: 4000, allowOverpay: false,
  };
}

async function errorCode(attempt: () => Promise<unknown>): Promise<string> {
  try {
    await attempt();
  } catch (error) {
    if (error instanceof LedgerError) return error.code;
    throw error;
  }
  return "accepted";
}

async function registerActors(context: VerificationLedgerContext): Promise<Record<string, string>> {
  const identities: Record<string, string> = {};
  for (const name of ACTOR_NAMES) {
    const email = `${name}@verify-ledger.dividimos.local`;
    const password = `${name}-verify-${crypto.randomUUID()}`;
    const created = await context.admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error !== null) throw new Error(`createUser ${name}: ${created.error.message}`);
    identities[`user:${name}`] = created.data.user.id;
    const signedIn = await context.actors[name].auth.signInWithPassword({ email, password });
    if (signedIn.error !== null) throw new Error(`signInWithPassword ${name}: ${signedIn.error.message}`);
    const profile = await context.actors[name].rpc("update_profile", { p_handle: `verify_${name}`, p_name: `Verify ${name}` });
    if (profile.error !== null) throw new Error(`update_profile ${name}: ${profile.error.message}`);
  }
  return identities;
}

async function openKeyedGroup({ actors: { alice, bob }, identities }: SeedRun): Promise<void> {
  const groupId = crypto.randomUUID();
  const { proof, wraps } = await alice.prepareKeyring({ groupId, epoch: 1, recipients: [alice.publicKey(), bob.publicKey()] });
  actorRpcValue(await alice.client.rpc("create_group", {
    p_group_id: groupId, p_name: "Verify Group", p_member_ids: [bob.userId], p_wraps: wraps, ...epochProofArgs(proof),
  }), decodeMutationAck);
  actorRpcValue(await bob.client.rpc("accept_invitation", { p_group_id: groupId }), decodeMutationAck);
  identities["group:main"] = groupId;
}

async function recordExpenses({ actors: { alice }, identities }: SeedRun): Promise<void> {
  for (const name of ["expense:main", "expense:main:client", "expense:guest", "expense:guest:client", "guest:main"]) {
    identities[name] = crypto.randomUUID();
  }
  const main = mainExpense(identities);
  await alice.createExpense(main);
  await alice.editExpense({
    groupId: main.groupId, expenseId: main.expenseId, expectedVersionNo: 1,
    header: { ...main.header, title: "Verify Expense Edited" }, payload: main.payload,
  });
  await alice.createExpense({
    ...main, expenseId: identities["expense:guest"], clientId: identities["expense:guest:client"], receiptAccessKey: null,
    header: { ...main.header, title: "Verify Guest Expense" },
    payload: expensePayload([
      { kind: "user", userId: alice.userId },
      { kind: "guest", guestId: identities["guest:main"], displayName: "Verify Guest" },
    ], [5000, 5000]),
  });
}

async function claimGuest({ actors: { alice, carol }, identities }: SeedRun): Promise<void> {
  const claim = await prepareActorClaim(alice, {
    groupId: identities["group:main"], guestId: identities["guest:main"], versionNo: 1, epoch: 1,
    preview: { v: 1, displayName: "Verify Guest", expenseTitle: "Verify Guest Expense", shareCents: 5000 },
  });
  const credential = await claim.send();
  await carol.claimGuest(credential);
  identities["guest:claim:token"] = credential.token;
}

async function sharePix({ actors: { alice }, identities }: SeedRun): Promise<void> {
  // put_my_pix drops the user's group shares whenever the own key changes, so the group share must follow it.
  await alice.putOwnPix(ALICE_PIX);
  await alice.putGroupPix(identities["group:main"], ALICE_PIX);
}

async function settleAndVoid({ actors: { alice, bob }, identities }: SeedRun): Promise<void> {
  identities["settlement:main"] = crypto.randomUUID();
  identities["settlement:main:operation"] = crypto.randomUUID();
  const settlement = mainSettlement(identities);
  await bob.recordSettlement(settlement);
  await alice.voidSettlement({ groupId: settlement.groupId, settlementId: settlement.settlementId });
}

async function sendMessage(client: SupabaseClient<Database>, groupId: string, content: string): Promise<string> {
  const { data, error } = await client.rpc("send_message", { p_client_id: crypto.randomUUID(), p_group_id: groupId, p_content: content });
  if (error !== null) throw new Error(`send_message: ${error.message}`);
  if (data === null || typeof data !== "object" || !("id" in data) || typeof data.id !== "string") {
    throw new Error("send_message returned no message id");
  }
  return data.id;
}

async function sendChat({ actors: { alice, bob }, identities }: SeedRun): Promise<void> {
  const groupId = identities["group:main"];
  await sendMessage(alice.client, groupId, "verify-alice-1");
  const second = await sendMessage(alice.client, groupId, "verify-alice-2");
  await sendMessage(bob.client, groupId, "verify-bob-1");
  actorRpcVoid(await bob.client.rpc("mark_read", { p_group_id: groupId, p_last_read_message_id: second }));
}

async function recordVendorCharges({ actors: { alice } }: SeedRun): Promise<void> {
  for (const [description, amountCents, finish] of [
    ["verify-received", 2500, "confirm_vendor_charge"], ["verify-cancelled", 700, "cancel_vendor_charge"],
  ] as const) {
    const { data, error } = await alice.client.rpc("record_vendor_charge", { p_amount_cents: amountCents, p_description: description });
    if (error !== null || data === null || typeof data !== "object" || !("id" in data) || typeof data.id !== "string") {
      throw new Error(`record_vendor_charge: ${error?.message ?? "no charge id"}`);
    }
    actorRpcVoid(await alice.client.rpc(finish, { p_charge_id: data.id }));
  }
}

async function openInviteLink({ actors: { alice }, identities }: SeedRun): Promise<void> {
  const groupId = identities["group:main"];
  const { sealed } = await alice.sealLinkKeyring(groupId);
  const { data, error } = await alice.client.rpc("create_invite_link", { p_group_id: groupId, p_sealed_keyring: toPgBytea(sealed) });
  if (error !== null || data === null || typeof data !== "object" || !("token" in data) || typeof data.token !== "string") {
    throw new Error(`create_invite_link: ${error?.message ?? "no token"}`);
  }
  identities["invite:token"] = data.token;
}

async function openDm({ actors: { alice, carol }, identities }: SeedRun): Promise<void> {
  const groupId = crypto.randomUUID();
  const { proof, wraps } = await alice.prepareKeyring({ groupId, epoch: 1, recipients: [alice.publicKey(), carol.publicKey()] });
  actorRpcValue(await alice.client.rpc("get_or_create_dm", {
    p_user_id: carol.userId, p_group_id: groupId, p_wraps: wraps, ...epochProofArgs(proof),
  }), decodeMutationAck);
  await sendMessage(alice.client, groupId, "verify-dm-1");
  identities["group:dm"] = groupId;
}

const SEED_STEPS: readonly ((run: SeedRun) => Promise<void>)[] = [
  openKeyedGroup, recordExpenses, claimGuest, sharePix, settleAndVoid, sendChat, recordVendorCharges, openInviteLink, openDm,
];

async function openFinanceActors(
  context: VerificationLedgerContext, identities: Record<string, string>,
): Promise<Record<FinanceActor, E2eeActor>> {
  const [alice, bob, carol] = await Promise.all(FINANCE_ACTORS.map((name) => openE2eeActor(
    { userId: requireIdentity(identities, `user:${name}`), client: context.actors[name], seed: ACTOR_SEED }, new Map(),
  )));
  return { alice, bob, carol };
}

function foldObservation(actor: E2eeActor, state: GroupLedgerState) {
  return {
    lastSeq: state.lastSeq,
    members: [...state.members].sort(([a], [b]) => a.localeCompare(b)),
    guestClaims: [...state.guestClaims].sort(([a], [b]) => a.localeCompare(b)),
    voidVerdicts: [...state.voidVerdicts].sort(([a], [b]) => a - b),
    projection: actor.projection(state.groupId),
  };
}

async function captureFinance(context: VerificationLedgerContext, identities: Record<string, string>): Promise<Observation[]> {
  const actors = await openFinanceActors(context, identities);
  const groupId = requireIdentity(identities, "group:main");
  const expenseId = requireIdentity(identities, "expense:main");
  const settlementId = requireIdentity(identities, "settlement:main");
  const folds = await Promise.all(FINANCE_ACTORS.map(async (name) => {
    const state = await actors[name].sync(groupId);
    return { name, state, value: foldObservation(actors[name], state) };
  }));
  const [alice] = folds;
  for (const fold of folds) {
    if (JSON.stringify(fold.value) !== JSON.stringify(alice.value)) {
      throw new Error(`ledger fold of ${fold.name} disagrees with alice`);
    }
  }
  const head = alice.state.expenses.get(expenseId)?.current;
  const first = alice.state.expenses.get(expenseId)?.versions.find((version) => version.versionNo === 1);
  const settlement = alice.state.settlements.get(settlementId);
  if (!head || first === undefined || settlement === undefined) {
    throw new Error("ledger fold is missing the seeded expense or settlement");
  }
  const replay = await actors.alice.createExpense(mainExpense(identities));
  if (replay.ledgerVersion !== first.seq || replay.eventId !== null) {
    throw new Error(`expense replay moved: ${JSON.stringify({ replay, firstSeq: first.seq })}`);
  }
  const { voidSeq } = settlement;
  const digest = await context.database.query<{ digest: Buffer | null }>(
    "select receipt_digest as digest from public.ledger_expenses where id = $1", [expenseId],
  );
  const stored = digest.rows[0]?.digest ?? null;
  const pix = await Promise.all(FINANCE_ACTORS.map(async (name) => ({
    label: `pix:${name}:read`, value: pixDigest(await actors[name].groupPix(groupId, actors.alice.userId)),
  })));
  return [
    ...folds.map(({ name, value }) => ({ label: `ledger:${name}:fold`, value })),
    ...pix,
    { label: "expense:main:head", value: { versionNo: head.versionNo, lifecycle: head.lifecycle } },
    { label: "settlement:main:state", value: { valid: settlement.valid, voided: settlement.voided } },
    { label: "settlement:main:void", value: voidSeq === null ? null : alice.state.voidVerdicts.get(voidSeq) ?? null },
    { label: "replay:expense:main", value: { seq: replay.ledgerVersion, versionNo: replay.versionNo, eventId: replay.eventId } },
    {
      label: "replay:settlement:main",
      value: await errorCode(async () => (await actors.bob.prepareSettlement(mainSettlement(identities))).send()),
    },
    { label: "guest:claim:owner", value: alice.state.guestClaims.get(requireIdentity(identities, "guest:main")) ?? null },
    {
      label: "receipt:expense:main",
      value: stored !== null && stored.length === 32 && stored.some((byte) => byte !== 0) ? "32-byte digest" : "absent",
    },
  ];
}

async function memberEntries(client: SupabaseClient<Database>, groupId: string): Promise<string[][]> {
  const metadata = actorRpcValue(await client.rpc("get_group_ledger_metadata", { p_group_id: groupId }), decodeGroupLedgerMetadata);
  return metadata.members.map((member) => [member.userId, member.status]).sort(([a], [b]) => a.localeCompare(b));
}

async function captureChat(context: VerificationLedgerContext, groupId: string): Promise<Observation[]> {
  const pages = await Promise.all((["alice", "bob"] as const).map(async (name) => ({
    name,
    page: actorRpcValue(await context.actors[name].rpc("get_ledger_conversation", { p_group_id: groupId }), decodeLedgerConversation),
  })));
  const ordinals = new Map([...pages[0].page.messages].reverse().map((message, index) => [message.id, index + 1]));
  return pages.flatMap(({ name, page }) => [
    {
      label: `conversation:${name}:messages`,
      value: [...page.messages].reverse()
        .map((message) => [ordinals.get(message.id) ?? "outside", message.senderId, message.erased ? "" : message.content]),
    },
    {
      label: `conversation:${name}:watermark`,
      value: page.readWatermark === null ? null : ordinals.get(page.readWatermark.lastReadMessageId) ?? "outside",
    },
  ]);
}

async function captureStorage(database: Client): Promise<Observation[]> {
  const counts = await database.query<{ schema_name: string; table_name: string; count: number }>(
    `select n.nspname as schema_name, c.relname as table_name,
            (xpath('/row/c/text()', query_to_xml(
               format('select count(*) as c from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::int as count
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('public', 'guest_credentials') and c.relkind = 'r'`,
  );
  const clearPix = await database.query<{ column_name: string; count: number }>(
    `select a.attname as column_name,
            (xpath('/row/c/text()', query_to_xml(
               format('select count(*) as c from public.users where %I is not null', a.attname), false, true, '')))[1]::text::int as count
       from pg_attribute a
      where a.attrelid = 'public.users'::regclass and a.attnum > 0 and not a.attisdropped and a.attname like 'pix\\_key\\_%'`,
  );
  return [
    ...counts.rows.map((row) => ({ label: `db:count:${row.schema_name}.${row.table_name}`, value: row.count })),
    ...clearPix.rows.map((row) => ({ label: `db:clear-pix:public.users.${row.column_name}`, value: row.count })),
  ];
}

async function captureAccess(context: VerificationLedgerContext, identities: Record<string, string>): Promise<Observation[]> {
  const { alice, outsider } = context.actors;
  const groupId = requireIdentity(identities, "group:main");
  const dmId = requireIdentity(identities, "group:dm");
  const charges = actorRpcValue(await alice.rpc("get_vendor_charges", {}), decodeChargePage);
  const preview = actorRpcValue(await outsider.rpc("preview_invite_link", {
    p_token: requireIdentity(identities, "invite:token"),
  }), decodeInvitePreview);
  const claim = actorRpcValue(await outsider.rpc("resolve_ledger_guest_claim", {
    p_token: requireIdentity(identities, "guest:claim:token"),
  }), decodeLedgerClaimCapability);
  const lookup = await alice.rpc("lookup_user_by_handle", { p_handle: "verify_bob" });
  return [
    { label: "group:main:members", value: await memberEntries(alice, groupId) },
    { label: "dm:members", value: await memberEntries(alice, dmId) },
    { label: "dm:outsider:read", value: await errorCode(async () => memberEntries(outsider, dmId)) },
    {
      label: "ledger:outsider:read",
      value: await errorCode(async () => actorRpcVoid(await outsider.rpc("get_ledger_since", { p_group_id: groupId, p_after_seq: 0 }))),
    },
    { label: "vendor:visible", value: charges.charges.map((charge) => `${charge.description}|${charge.amountCents}|${charge.status}`).sort() },
    { label: "vendor:totals", value: { total: charges.total, receivedCount: charges.receivedCount, receivedTodayCents: charges.receivedTodayCents } },
    { label: "invite:preview", value: { groupName: preview.groupName, memberCount: preview.memberCount, creatorName: preview.creatorName, valid: preview.valid } },
    { label: "guest:claim:resolve", value: claim.status },
    { label: "lookup:direct:authenticated", value: lookup.error !== null && /permission denied/i.test(lookup.error.message) ? "denied" : "success" },
    ...await captureChat(context, groupId),
  ];
}

export async function captureLedgerVerificationFixture(
  context: VerificationLedgerContext, identities: Record<string, string>,
): Promise<Observation[]> {
  const observations = [
    ...await captureFinance(context, identities),
    ...await captureAccess(context, identities),
    ...await captureStorage(context.database),
  ];
  const names = new Map(Object.entries(identities).map(([name, id]) => [id, name]));
  return observations
    .map(({ label, value }) => ({ label, value: normalize(value, names, label) }))
    .sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
}

export async function seedLedgerVerificationFixture(context: VerificationLedgerContext): Promise<VerificationFixture> {
  const identities = await registerActors(context);
  const run: SeedRun = { context, identities, actors: await openFinanceActors(context, identities) };
  for (const step of SEED_STEPS) await step(run);
  const observations = await captureLedgerVerificationFixture(context, run.identities);
  for (const [label, expected] of Object.entries(EXPECTED)) {
    const actual = observations.find((observation) => observation.label === label)?.value;
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new Error(`ledger fixture ${label}: expected ${JSON.stringify(expected)}, observed ${JSON.stringify(actual)}`);
    }
  }
  return { identities: run.identities, observations };
}
