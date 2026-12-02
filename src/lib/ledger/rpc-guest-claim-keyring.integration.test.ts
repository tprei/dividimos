import { describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  acceptInvitation,
  authenticateAs,
  createE2eeActor,
  createExpense,
  createGroup,
  createTestUsers,
  expectRpcError,
  registerTestKeys,
  rpcDecoded,
  testWraps,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { exactKeys, fail, isRecord, ok, str, type Path } from "@/lib/ledger/decode-expense";
import { decodeLedgerClaimCapability, decodeMutationAck } from "@/lib/ledger/decode";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, lunchExpenseWithGuest } from "@/test/e2ee-actor-fixtures";
import type { ValidationResult } from "@/lib/expense-money";
import type { Database } from "@/types/database";
import type { WireIssue } from "@/types/ledger";

const SEALED = `\\x${"cd".repeat(150)}`;

function decodeIssuedToken(raw: unknown, path: Path = []): ValidationResult<{ token: string }, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, ["token", "expiresAt"] as const, path);
  if (!keys.ok) return keys;
  const token = str(raw.token, [...path, "token"]);
  if (!token.ok) return token;
  return ok({ token: token.value });
}

const RESOLUTION_KEYS = [
  "guestId", "displayName", "expenseTitle", "groupName", "shareCents", "status", "groupId", "currentEpoch", "sealedKeyring",
] as const;
function decodeResolution(raw: unknown, path: Path = []): ValidationResult<Record<string, unknown>, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, RESOLUTION_KEYS, path);
  if (!keys.ok) return keys;
  return ok(raw);
}

// The generated types refuse null for a bytea argument; the server must still refuse it.
function rpcErrorCode(client: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<string> {
  return expectRpcError(client.rpc(fn, args));
}

function anonClient(): SupabaseClient<Database> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("the anon client needs the Supabase URL and anon key");
  return createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function keyedGroup(creator: TestUser, members: readonly TestUser[]): Promise<string> {
  const groupId = crypto.randomUUID();
  const { error } = await authenticateAs(creator).rpc("create_group", {
    p_group_id: groupId,
    p_name: "Grupo com convidado",
    p_member_ids: members.map((member) => member.id),
    p_wraps: await testWraps([creator, ...members], [1]),
  });
  if (error) throw new Error(`create_group failed: ${error.message}`);
  for (const member of members) await acceptInvitation(member, groupId);
  return groupId;
}

async function guestOf(payer: TestUser, groupId: string, otherMember: TestUser): Promise<string> {
  const created = await createExpense(payer, {
    groupId,
    title: "Pizza",
    totalCents: 9000,
    payload: {
      items: [],
      participants: [
        { kind: "user", userId: payer.id },
        { kind: "user", userId: otherMember.id },
        { kind: "guest", guestId: null, displayName: "Zé" },
      ],
      shares: [3000, 3000, 3000],
      payers: [{ participantIndex: 0, amountCents: 9000 }],
      itemAssignments: null,
    },
  });
  const rows = await withPg((db) =>
    db.query<{ id: string }>("select id from public.guests where expense_id = $1", [created.expenseId]),
  );
  const guest = rows.rows[0];
  if (!guest) throw new Error("the expense has no guest row");
  return guest.id;
}

describe.skipIf(!isIntegrationTestReady)("keyed guest claim tokens", () => {
  it("store the sealed keyring and hand it out only while the guest is unclaimed", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await keyedGroup(ana, [bruno]);
    const guestId = await guestOf(ana, groupId, bruno);

    const { token } = await rpcDecoded(
      authenticateAs(bruno),
      "create_guest_claim_token",
      { p_guest_id: guestId, p_sealed_keyring: SEALED },
      decodeIssuedToken,
    );
    const ready = await rpcDecoded(
      anonClient(),
      "resolve_guest_claim_token",
      { p_token: token },
      decodeResolution,
    );
    expect(ready).toMatchObject({ status: "ready", groupId, currentEpoch: 1, sealedKeyring: SEALED });

    await registerTestKeys(carla);
    await rpcDecoded(authenticateAs(carla), "claim_guest", { p_token: token }, decodeMutationAck);
    const claimed = await rpcDecoded(
      anonClient(),
      "resolve_guest_claim_token",
      { p_token: token },
      decodeResolution,
    );
    expect(claimed).toMatchObject({ status: "already_claimed", groupId: null, currentEpoch: null, sealedKeyring: null });
  });

  it("refuse a keyring that does not match the group, a pending rotation and outsiders", async () => {
    const [ana, bruno, outsider] = await createTestUsers(3);
    const keyed = await keyedGroup(ana, [bruno]);
    const keyedGuest = await guestOf(ana, keyed, bruno);
    const { groupId: keyless } = await createGroup(ana, "Sem chaveiro", [bruno.id]);
    await acceptInvitation(bruno, keyless);
    const keylessGuest = await guestOf(ana, keyless, bruno);
    const client = authenticateAs(ana);

    const refusal = (guestId: string, sealed: string | null) =>
      rpcErrorCode(client, "create_guest_claim_token", { p_guest_id: guestId, p_sealed_keyring: sealed });

    expect(await refusal(keyedGuest, null)).toBe("invalid_argument");
    expect(await refusal(keylessGuest, SEALED)).toBe("invalid_argument");
    expect(await refusal(keyedGuest, `\\x${"00".repeat(65537)}`)).toBe("invalid_argument");
    expect(
      await expectRpcError(
        authenticateAs(outsider).rpc("create_guest_claim_token", { p_guest_id: keyedGuest, p_sealed_keyring: SEALED }),
      ),
    ).toBe("not_a_member");

    await withPg((db) => db.query("update public.groups set rotation_required_at = now() where id = $1", [keyed]));
    expect(await refusal(keyedGuest, SEALED)).toBe("epoch_rotation_required");
  });

  it("turn away a claimer without keys from a keyringed group only", async () => {
    const [ana, bruno, dora] = await createTestUsers(3);
    const keyed = await keyedGroup(ana, [bruno]);
    const keyedGuest = await guestOf(ana, keyed, bruno);
    const { groupId: keyless } = await createGroup(ana, "Sem chaveiro", [bruno.id]);
    await acceptInvitation(bruno, keyless);
    const keylessGuest = await guestOf(ana, keyless, bruno);
    const keyedToken = await rpcDecoded(
      authenticateAs(ana),
      "create_guest_claim_token",
      { p_guest_id: keyedGuest, p_sealed_keyring: SEALED },
      decodeIssuedToken,
    );
    const keylessToken = await rpcDecoded(
      authenticateAs(ana),
      "create_guest_claim_token",
      { p_guest_id: keylessGuest },
      decodeIssuedToken,
    );

    expect(await expectRpcError(authenticateAs(dora).rpc("claim_guest", { p_token: keyedToken.token }))).toBe(
      "no_account_keys",
    );
    await rpcDecoded(authenticateAs(dora), "claim_guest", { p_token: keylessToken.token }, decodeMutationAck);
  });
});

describe.skipIf(!isIntegrationTestReady)("encrypted ledger guest claim keyrings", () => {
  it("store exactly the sealed keyring and preview and refuse a missing or oversized one", async () => {
    const [ana] = await createTestUsers(1);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const owner = await createE2eeActor(ana);
    const guestId = crypto.randomUUID();
    await owner.createExpense(lunchExpenseWithGuest({ groupId, payerId: ana.id, guestId }));
    const { args, send } = await prepareActorClaim(owner, {
      groupId, guestId, versionNo: 1, epoch: 1,
      preview: { v: 1, displayName: "Convidada", expenseTitle: "Almoço", shareCents: 800 },
    });
    for (const malformed of [
      { p_sealed_keyring: null }, { p_sealed_preview: null }, { p_sealed_keyring: `\\x${"00".repeat(65537)}` },
    ]) {
      expect(await rpcErrorCode(owner.client, "issue_ledger_guest_claim", { ...args, ...malformed })).toBe("invalid_argument");
    }
    const { token } = await send();
    expect(await rpcDecoded(anonClient(), "resolve_ledger_guest_claim", { p_token: token }, decodeLedgerClaimCapability))
      .toMatchObject({ status: "ready", currentEpoch: 1, sealedKeyring: args.p_sealed_keyring, sealedPreview: args.p_sealed_preview });
  });
});
