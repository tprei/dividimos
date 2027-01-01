import { beforeAll, describe, expect, it } from "vitest";
import {
  decodeInviteLink,
  decodeInvitePreview,
  decodeIssuedLedgerClaim,
  decodeLedgerClaimCapability,
} from "@/groups/infrastructure/invite-wire";
import { randomBytes } from "@/keys/infrastructure/hash";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import type { Database } from "@/shared/backend/database";
import { toBase64Url } from "@/shared/kernel/bytes";
import { forceLockContentionRace } from "@/test/db-race-barrier";
import { inviteLinkArgs } from "@/test/e2ee-actor";
import { prepareActorClaim, prepareOneBillClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, lunchExpenseWithGuest } from "@/test/e2ee-actor-fixtures";
import {
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  rpcDecoded,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

type Functions = Database["public"]["Functions"];
type ClaimArgs = Functions["issue_ledger_guest_claim"]["Args"];
type LinkArgs = Functions["create_invite_link"]["Args"];
type Refusal = { code: string; message: string; details: string | null; hint: string | null };

const PREVIEW = { displayName: "Convidada", expenseTitle: "Almoço", shareCents: 800 };
const UNAVAILABLE: Refusal = { code: "P0001", message: "invalid_argument", details: null, hint: null };
const STRANGER: Refusal = { ...UNAVAILABLE, message: "not_a_member" };

const newGuestToken = () => `gst2_${toBase64Url(randomBytes(32))}`;
const newGroupToken = () => toBase64Url(randomBytes(30));
const serverGuestToken = () => `gst1_${toBase64Url(randomBytes(32))}`;
const serverGroupToken = () => toBase64Url(randomBytes(24));
const codeOf = (token: string) => token.slice(0, 8);

async function guestOf(owner: TestUser, accepted: TestUser[] = []) {
  const groupId = await createKeyedGroup({ owner, accepted });
  const actor = await createE2eeActor(owner);
  const guestId = crypto.randomUUID();
  const { versionNo } = await actor.createExpense(lunchExpenseWithGuest({ groupId, guestId, payerId: owner.id }));
  const input = { groupId, guestId, versionNo, epoch: 1, preview: PREVIEW };
  const [{ args }, older] = await Promise.all([prepareActorClaim(actor, input), prepareOneBillClaim(actor, input)]);
  return { groupId, guestId, args, serverMadeArgs: older.args };
}

type ClaimedGuest = Awaited<ReturnType<typeof guestOf>>;

async function groupOf(owner: TestUser, accepted: TestUser[] = []) {
  const groupId = await createKeyedGroup({ owner, accepted });
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const { args } = await inviteLinkArgs(await createE2eeActor(owner), groupId, { expiresAt });
  return { groupId, args };
}

const issueClaim = (user: TestUser, args: ClaimArgs) =>
  rpcDecoded(authenticateAs(user), "issue_ledger_guest_claim", args, decodeIssuedLedgerClaim);
const createLink = (user: TestUser, args: LinkArgs) =>
  rpcDecoded(authenticateAs(user), "create_invite_link", args, decodeInviteLink);

async function refusalOf(call: PromiseLike<{ error: Refusal | null }>): Promise<Refusal> {
  const { error } = await call;
  if (error === null) throw new Error("Expected RPC to fail, but it succeeded");
  const { code, message, details, hint } = error;
  return { code, message, details, hint };
}

const claimRefusal = (user: TestUser, args: ClaimArgs) =>
  refusalOf(authenticateAs(user).rpc("issue_ledger_guest_claim", args));
const linkRefusal = (user: TestUser, args: LinkArgs) => refusalOf(authenticateAs(user).rpc("create_invite_link", args));

const opens = (user: TestUser, token: string) =>
  rpcDecoded(
    authenticateAs(user),
    "resolve_ledger_guest_claim",
    { p_token: token, p_preview_version: 3 },
    decodeLedgerClaimCapability,
  );
const previewOf = (user: TestUser, token: string) =>
  rpcDecoded(
    authenticateAs(user),
    "preview_invite_link",
    { p_token: token, p_preview_version: 1 },
    decodeInvitePreview,
  );

// What the old functions did to these rows before used_link_tokens existed: the token before is gone without a trace.
async function overwriteGuestToken(guestId: string, token: string): Promise<void> {
  const { rowCount } = await withPg((pg) =>
    pg.query(
      `UPDATE guest_credentials.ledger_claim_tokens
     SET token_digest = extensions.digest(convert_to($2, 'utf8'), 'sha256'), generation = generation + 1 WHERE guest_id = $1`,
      [guestId, token],
    ),
  );
  expect(rowCount).toBe(1);
}

async function overwriteGroupToken(groupId: string, token: string): Promise<void> {
  const { rowCount } = await withPg((pg) =>
    pg.query("UPDATE public.group_invite_links SET token = $2 WHERE group_id = $1", [groupId, token]),
  );
  expect(rowCount).toBe(1);
}

async function deleteGroup(owner: TestUser, groupId: string): Promise<void> {
  await rpcDecoded(authenticateAs(owner), "delete_group", { p_group_id: groupId }, (raw) => ({ ok: true, value: raw }));
}

async function generationOf(guestId: string): Promise<number> {
  const {
    rows: [row],
  } = await withPg((pg) =>
    pg.query<{ generation: number }>(
      "SELECT generation FROM guest_credentials.ledger_claim_tokens WHERE guest_id = $1",
      [guestId],
    ),
  );
  return row.generation;
}

describe.skipIf(!isIntegrationTestReady)("used link tokens", () => {
  let databaseUrl = "";

  beforeAll(() => {
    databaseUrl = process.env.SUPABASE_DB_URL ?? "";
    if (!databaseUrl) throw new Error("SUPABASE_DB_URL is required for contention tests");
  });

  async function raceForToken(functionName: string, startRace: () => Promise<boolean[]>) {
    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: "LOCK TABLE guest_credentials.used_link_tokens IN SHARE MODE",
        lockParams: [],
        queryContains: [functionName],
        expectedRacers: 2,
        expectedLockWaiters: 2,
      },
      startRace,
    );
    expect(contention.observed).toBe(true);
    return result;
  }

  it.each([
    { maker: "the app", linkOf: ({ args }: ClaimedGuest) => ({ ...args, p_token: newGuestToken() }) },
    { maker: "the server", linkOf: ({ serverMadeArgs }: ClaimedGuest) => serverMadeArgs },
  ])("keeps a guest token made by $maker from another group's guest, replaced, live or revoked", async ({ linkOf }) => {
    const [ana, eve] = await createTestUsers(2);
    const [mine, theirs] = [await guestOf(ana), await guestOf(eve)];
    const takeOver = (taken: string) => claimRefusal(eve, { ...theirs.args, p_token: taken });

    const first = await issueClaim(ana, linkOf(mine));
    const second = await issueClaim(ana, linkOf(mine));
    expect(await takeOver(first.token)).toEqual(UNAVAILABLE);
    expect(await opens(eve, first.token)).toEqual({ status: "not_found" });
    expect(await takeOver(second.token)).toEqual(UNAVAILABLE);

    const { error } = await authenticateAs(ana).rpc("revoke_ledger_guest_claim", { p_guest_id: mine.guestId });
    expect(error).toBeNull();
    expect(await takeOver(second.token)).toEqual(UNAVAILABLE);
    expect(await opens(eve, second.token)).toEqual({ status: "not_found" });
  });

  it("refuses a guest token the server made and overwrote before used tokens were kept", async () => {
    const [ana, eve] = await createTestUsers(2);
    const [mine, theirs] = [await guestOf(ana), await guestOf(eve)];
    await issueClaim(ana, mine.args);
    const [first, second] = [serverGuestToken(), serverGuestToken()];
    await overwriteGuestToken(mine.guestId, first);
    expect(await opens(eve, first)).toMatchObject({ status: "ready", guestId: mine.guestId });
    await overwriteGuestToken(mine.guestId, second);

    expect(await claimRefusal(eve, { ...theirs.args, p_token: first })).toEqual(UNAVAILABLE);
    expect(await opens(eve, first)).toEqual({ status: "not_found" });
    expect(await opens(eve, second)).toMatchObject({ status: "ready", guestId: mine.guestId });
  });

  it.each([
    { shape: "32 characters", oldToken: serverGroupToken },
    { shape: "a UUID, as the first links had", oldToken: () => crypto.randomUUID() as string },
  ])("refuses a deleted group's old token of $shape, even under its code", async ({ oldToken }) => {
    const [ana, eve] = await createTestUsers(2);
    const [mine, theirs] = [await groupOf(ana), await groupOf(eve)];
    await createLink(ana, mine.args);
    const old = oldToken();
    await overwriteGroupToken(mine.groupId, old);
    expect(await previewOf(eve, old)).toMatchObject({ valid: true, groupId: mine.groupId });
    await deleteGroup(ana, mine.groupId);

    expect(await linkRefusal(eve, { ...theirs.args, p_token: old })).toEqual(UNAVAILABLE);
    await createLink(eve, { ...theirs.args, p_token: codeOf(old) + newGroupToken().slice(8) });
    expect(await previewOf(eve, old)).toMatchObject({ valid: false, groupId: null });
    expect(await refusalOf(authenticateAs(ana).rpc("join_via_link", { p_token: old }))).toMatchObject({
      message: "invalid_link",
    });
  });

  it("refuses a code that a link the server made still has, and keeps that link", async () => {
    const [ana, eve] = await createTestUsers(2);
    const [mine, theirs] = [await groupOf(ana), await groupOf(eve)];
    const { token } = await createLink(ana, mine.args);

    expect(await linkRefusal(eve, { ...theirs.args, p_token: codeOf(token) + newGroupToken().slice(8) })).toEqual(
      UNAVAILABLE,
    );
    expect(await previewOf(eve, token)).toMatchObject({ valid: true, groupId: mine.groupId });
  });

  it("refuses a code that the server gives another link at the same moment", async () => {
    const [ana, eve] = await createTestUsers(2);
    const [mine, theirs] = [await groupOf(ana), await groupOf(eve)];
    await createLink(ana, mine.args);
    const old = serverGroupToken();
    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: "UPDATE public.group_invite_links SET token = $2 WHERE group_id = $1",
        lockParams: [mine.groupId, old],
        queryContains: ["create_invite_link"],
        expectedRacers: 1,
      },
      () => linkRefusal(eve, { ...theirs.args, p_token: codeOf(old) + newGroupToken().slice(8) }),
    );

    expect(contention.observed).toBe(true);
    expect(result).toEqual(UNAVAILABLE);
    expect(await previewOf(eve, old)).toMatchObject({ valid: true, groupId: mine.groupId });
  });

  it("still opens, joins and claims by the links the server makes", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const [guest, group] = [await guestOf(ana), await groupOf(ana)];
    const [claimant, joiner] = await Promise.all([createE2eeActor(bruno), createE2eeActor(carla)]);

    const claim = await issueClaim(ana, guest.serverMadeArgs);
    expect(claim.token).toMatch(/^gst1_/);
    expect(await opens(bruno, claim.token)).toMatchObject({ status: "ready", guestId: guest.guestId });
    const claimed = await rpcDecoded(
      claimant.client,
      "redeem_ledger_guest_claim",
      { p_token: claim.token },
      decodeMutationAck,
    );
    expect(claimed.groupId).toBe(guest.groupId);

    const link = await createLink(ana, group.args);
    expect(link.token).toHaveLength(32);
    expect(await previewOf(carla, link.token)).toMatchObject({ valid: true, groupId: group.groupId });
    const joined = await rpcDecoded(joiner.client, "join_via_link", { p_token: link.token }, decodeMutationAck);
    expect(joined.groupId).toBe(group.groupId);
  });

  it("keeps a claimed guest's token from another group's guest", async () => {
    const [ana, bruno, eve] = await createTestUsers(3);
    const [mine, theirs] = [await guestOf(ana), await guestOf(eve)];
    const { token } = await issueClaim(ana, { ...mine.args, p_token: newGuestToken() });
    const claimant = await createE2eeActor(bruno);
    await rpcDecoded(claimant.client, "redeem_ledger_guest_claim", { p_token: token }, decodeMutationAck);

    expect(await claimRefusal(eve, { ...theirs.args, p_token: token })).toEqual(UNAVAILABLE);
    expect(await opens(eve, token)).toEqual({ status: "already_claimed" });
  });

  it("keeps a group token the app made, and its code, from another group after the group is deleted", async () => {
    const [ana, eve] = await createTestUsers(2);
    const [mine, theirs] = [await groupOf(ana), await groupOf(eve)];
    const link = await createLink(ana, { ...mine.args, p_token: newGroupToken() });
    await deleteGroup(ana, mine.groupId);

    for (const taken of [link.token, codeOf(link.token) + newGroupToken().slice(8)]) {
      expect(await linkRefusal(eve, { ...theirs.args, p_token: taken })).toEqual(UNAVAILABLE);
    }
    expect(await previewOf(eve, codeOf(link.token))).toMatchObject({ valid: false, groupId: null, creatorName: null });
  });

  it("answers a repeated guest request with the link it made, and never brings a replaced one back", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const { guestId, args } = await guestOf(ana, [bruno]);
    const request = { ...args, p_token: newGuestToken() };
    const issued = await issueClaim(ana, request);
    expect(await issueClaim(ana, request)).toEqual(issued);
    expect(await generationOf(guestId)).toBe(1);

    expect(await claimRefusal(bruno, request)).toEqual(UNAVAILABLE);
    expect(await claimRefusal(ana, { ...request, p_sealed_preview: "\\x01" })).toEqual(UNAVAILABLE);

    const next = await issueClaim(ana, { ...args, p_token: newGuestToken() });
    expect(await claimRefusal(ana, request)).toEqual(UNAVAILABLE);
    expect(await opens(bruno, next.token)).toMatchObject({ status: "ready", guestId });
  });

  it("answers a repeated group request with the link it made, and never brings a replaced one back", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const { groupId, args } = await groupOf(ana, [bruno]);
    const request = { ...args, p_token: newGroupToken() };
    const created = await createLink(ana, request);
    expect(await createLink(ana, request)).toEqual(created);
    expect(await previewOf(bruno, created.token)).toMatchObject({ valid: true, groupId });

    expect(await linkRefusal(bruno, request)).toEqual(UNAVAILABLE);
    expect(await linkRefusal(ana, { ...request, p_max_uses: 1 })).toEqual(UNAVAILABLE);

    const next = await createLink(ana, { ...args, p_token: newGroupToken() });
    expect(await linkRefusal(ana, request)).toEqual(UNAVAILABLE);
    expect(await previewOf(bruno, next.token)).toMatchObject({ valid: true, groupId });
  });

  it("answers a repeated group request after the group's profile changed, and no request with another revision", async () => {
    const [ana] = await createTestUsers(1);
    const { groupId, args } = await groupOf(ana);
    const request = { ...args, p_token: newGroupToken() };
    const created = await createLink(ana, request);
    await withPg((pg) =>
      pg.query("UPDATE public.groups SET profile_revision = profile_revision + 1 WHERE id = $1", [groupId]),
    );

    expect(await createLink(ana, request)).toEqual(created);
    expect(await linkRefusal(ana, { ...request, p_profile_revision: args.p_profile_revision + 1 })).toEqual(
      UNAVAILABLE,
    );
    expect(await linkRefusal(ana, { ...args, p_token: newGroupToken() })).toEqual({
      ...UNAVAILABLE,
      message: "stale_version",
    });
  });

  it("refuses a group link that expires while the call waits for the group", async () => {
    const [ana] = await createTestUsers(1);
    const { groupId, args } = await groupOf(ana);
    const refusal = await withPg(async (pg) => {
      await pg.query("BEGIN");
      await pg.query("SELECT id FROM public.groups WHERE id = $1 FOR UPDATE", [groupId]);
      const {
        rows: [{ expiry }],
      } = await pg.query<{ expiry: string }>("SELECT (clock_timestamp() + interval '1 second')::text AS expiry");
      const waiting = linkRefusal(ana, { ...args, p_token: newGroupToken(), p_expires_at: expiry });
      waiting.catch(() => undefined);
      await pg.query("SELECT pg_sleep_until($1::timestamptz + interval '100 milliseconds')", [expiry]);
      await pg.query("COMMIT");
      return waiting;
    });
    expect(refusal).toEqual(UNAVAILABLE);
  });

  it("refuses a repeated guest request after the bill changed, although its link still opens", async () => {
    const [ana] = await createTestUsers(1);
    const { groupId, guestId, args } = await guestOf(ana);
    const request = { ...args, p_token: newGuestToken() };
    const issued = await issueClaim(ana, request);
    const actor = await createE2eeActor(ana);
    const {
      rows: [bill],
    } = await withPg((pg) =>
      pg.query<{ id: string }>("SELECT created_in_expense_id AS id FROM public.ledger_guests WHERE id = $1", [guestId]),
    );
    const { header, payload } = lunchExpenseWithGuest({ groupId, guestId, payerId: ana.id });
    await actor.editExpense({
      groupId,
      expenseId: bill.id,
      header: { ...header, title: "Jantar" },
      payload,
      expectedVersionNo: 1,
    });

    expect(await opens(ana, issued.token)).toMatchObject({ status: "ready", guestId });
    expect(await claimRefusal(ana, request)).toEqual({ ...UNAVAILABLE, message: "stale_version" });
  });

  it("gives a guest token to only one of two calls made at the same moment", async () => {
    const [ana, eve] = await createTestUsers(2);
    const [mine, theirs] = [await guestOf(ana), await guestOf(eve)];
    const token = newGuestToken();
    const won = await raceForToken("issue_ledger_guest_claim", () =>
      Promise.all([
        authenticateAs(ana)
          .rpc("issue_ledger_guest_claim", { ...mine.args, p_token: token })
          .then(({ error }) => error === null),
        authenticateAs(eve)
          .rpc("issue_ledger_guest_claim", { ...theirs.args, p_token: token })
          .then(({ error }) => error === null),
      ]),
    );

    expect(won.filter(Boolean)).toHaveLength(1);
    const [winner, loser] = won[0] ? [mine, { user: eve, ...theirs }] : [theirs, { user: ana, ...mine }];
    expect(await opens(ana, token)).toMatchObject({ status: "ready", guestId: winner.guestId });
    expect(await claimRefusal(loser.user, { ...loser.args, p_token: token })).toEqual(UNAVAILABLE);
  });

  it("gives a group token to only one of two calls made at the same moment", async () => {
    const [ana, eve] = await createTestUsers(2);
    const [mine, theirs] = [await groupOf(ana), await groupOf(eve)];
    const token = newGroupToken();
    const won = await raceForToken("create_invite_link", () =>
      Promise.all([
        authenticateAs(ana)
          .rpc("create_invite_link", { ...mine.args, p_token: token })
          .then(({ error }) => error === null),
        authenticateAs(eve)
          .rpc("create_invite_link", { ...theirs.args, p_token: token })
          .then(({ error }) => error === null),
      ]),
    );

    expect(won.filter(Boolean)).toHaveLength(1);
    const [winner, loser] = won[0] ? [mine, { user: eve, ...theirs }] : [theirs, { user: ana, ...mine }];
    expect(await previewOf(ana, token)).toMatchObject({ valid: true, groupId: winner.groupId });
    expect(await linkRefusal(loser.user, { ...loser.args, p_token: token })).toEqual(UNAVAILABLE);
  });

  it("refuses a stranger without using up the token, and says the same for a malformed one as for a used one", async () => {
    const [ana, eve] = await createTestUsers(2);
    const [guest, group] = [await guestOf(ana), await groupOf(ana)];
    const claim = { ...guest.args, p_token: newGuestToken() };
    const link = { ...group.args, p_token: newGroupToken() };

    expect(await claimRefusal(eve, claim)).toEqual(STRANGER);
    expect(await linkRefusal(eve, link)).toEqual(STRANGER);
    expect(await issueClaim(ana, claim)).toMatchObject({ token: claim.p_token });
    expect(await createLink(ana, link)).toMatchObject({ token: link.p_token });

    for (const malformed of ["gst2_curto", serverGuestToken()]) {
      expect(await claimRefusal(ana, { ...claim, p_token: malformed })).toEqual(UNAVAILABLE);
    }
    for (const malformed of ["curto", serverGroupToken()]) {
      expect(await linkRefusal(ana, { ...link, p_token: malformed })).toEqual(UNAVAILABLE);
    }
  });
});
