import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { toBase64Url } from "@/shared/kernel/bytes";
import { decodeLedgerEvents } from "@/conversations/infrastructure/event-wire";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import {
  decodeIssuedLedgerClaim,
  decodeLedgerClaimCapability,
  decodeRevokedLedgerClaim,
} from "@/groups/infrastructure/invite-wire";
import { randomBytes } from "@/keys/infrastructure/hash";
import { credentialsFromGuestSecret, newInviteSecret } from "@/keys/infrastructure/invite-secret";
import { groupSpendingOf } from "@/ledger/domain/ledger-views";
import { decodeLedgerExpenseContext, decodeLedgerSince } from "@/ledger/infrastructure/ledger-wire";
import type { E2eeActor } from "@/test/e2ee-actor";
import { readFixtureMetadata } from "@/test/chat-fixture";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import {
  openActorClaimPreview,
  prepareActorClaim,
  prepareOneBillClaim,
  renewActorClaim,
} from "@/test/e2ee-actor-claim";
import { createKeyedGroup, lunchExpense, lunchExpenseWithGuest } from "@/test/e2ee-actor-fixtures";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import {
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  dmArgs,
  expectRpcError,
  requireGroupRotation,
  withPg,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { Database } from "@/shared/backend/database";

type ClaimClient = SupabaseClient<Database>;
const preview = { displayName: "Convidada", expenseTitle: "Almoço", shareCents: 800 };

function anonClient(): ClaimClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("the anon client needs the Supabase URL and anon key");
  return createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

const resolveAs = (client: ClaimClient, token: string, version: number) =>
  client.rpc("resolve_ledger_guest_claim", { p_token: token, p_preview_version: version });

async function resolve(client: ClaimClient, token: string) {
  return actorRpcValue(await resolveAs(client, token, 3), decodeLedgerClaimCapability);
}

async function guestExpense() {
  const [ana, bruno] = await createTestUsers(2);
  const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
  const [owner, claimant] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
  const guestId = crypto.randomUUID();
  const expense = lunchExpenseWithGuest({ groupId, guestId, payerId: ana.id });
  const { versionNo, ledgerVersion } = await owner.createExpense(expense);
  return { owner, claimant, expense, issue: { groupId, guestId, versionNo, epoch: 1, preview }, ledgerVersion };
}

async function tokenState(guestId: string) {
  const {
    rows: [row],
  } = await withPg((pg) =>
    pg.query<{ generation: number; revoked: boolean; cleared: boolean }>(
      `SELECT generation, revoked_at IS NOT NULL AS revoked,
      sealed_keyring IS NULL AND sealed_preview IS NULL AS cleared
    FROM guest_credentials.ledger_claim_tokens WHERE guest_id = $1`,
      [guestId],
    ),
  );
  return row;
}

async function claimLinksOn(actor: E2eeActor, expenseId: string) {
  return actorRpcValue(
    await actor.client.rpc("get_ledger_expense_context", { p_expense_id: expenseId }),
    decodeLedgerExpenseContext,
  ).claimLinks;
}

async function expectDeadToken(client: ClaimClient, token: string) {
  expect(await resolve(client, token)).toEqual({ status: "not_found" });
  expect(await expectRpcError(client.rpc("redeem_ledger_guest_claim", { p_token: token }))).toBe("invalid_token");
}

// A refusal that waits for the group lock never returns while the lock is held, so the test times out rather than passing.
async function outcomeUnderGroupLock<T>(groupId: string, call: () => Promise<T>): Promise<T> {
  const locked = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const holder = withPg(async (pg) => {
    await pg.query("BEGIN");
    await pg.query("SELECT id FROM public.groups WHERE id = $1 FOR UPDATE", [groupId]);
    locked.resolve();
    await release.promise;
    await pg.query("ROLLBACK");
  });
  try {
    await Promise.race([locked.promise, holder]);
    return await call();
  } finally {
    release.resolve();
    await holder;
  }
}

describe.skipIf(!isIntegrationTestReady)("encrypted ledger guest capabilities", () => {
  it("serves only sealed preview material and sequences the claim after membership without changing signed money", async () => {
    const { owner, claimant, issue, expense, ledgerVersion } = await guestExpense();
    const { groupId, guestId } = issue;
    const credential = await (await prepareActorClaim(owner, issue)).send();
    expect(Date.parse(credential.expiresAt)).toBeGreaterThan(Date.now());
    const capability = await resolve(anonClient(), credential.token);
    expect(capability).toMatchObject({ status: "ready", groupId, guestId, versionNo: 1, currentEpoch: 1 });
    if (capability.status !== "ready") throw new Error("missing claim capability");
    expect(await openActorClaimPreview(capability, credential.linkKey)).toEqual({
      v: 3,
      ...preview,
      groupName: "Viagem",
      owedCents: 800,
      countedAtSeq: ledgerVersion,
    });
    await expect(claimant.claimGuest({ ...credential, linkKey: toBase64Url(new Uint8Array(32)) })).rejects.toThrow();
    expect(await expectRpcError(claimant.client.rpc("get_ledger_since", { p_group_id: groupId, p_after_seq: 0 }))).toBe(
      "not_a_member",
    );

    const ack = await claimant.claimGuest(credential);
    expect(ack).toEqual({
      groupId,
      expenseId: expense.expenseId,
      ledgerVersion: ledgerVersion + 2,
      eventId: expect.any(Number),
    });
    const page = actorRpcValue(
      await owner.client.rpc("get_ledger_since", {
        p_group_id: groupId,
        p_after_seq: ledgerVersion,
        p_limit: 500,
        p_fact_version: 2,
      }),
      decodeLedgerSince,
    );
    expect(page.facts).toEqual([
      {
        kind: "membership",
        groupId,
        userId: claimant.userId,
        change: "accepted",
        seq: ack.ledgerVersion - 1,
        createdAt: expect.any(String),
      },
      {
        kind: "guest_claim",
        groupId,
        guestId,
        userId: claimant.userId,
        seq: ack.ledgerVersion,
        createdAt: expect.any(String),
      },
    ]);
    const activity = actorRpcValue(
      await owner.client.rpc("get_ledger_activity", { p_before_id: Number.MAX_SAFE_INTEGER }),
      decodeLedgerEvents,
    );
    expect(activity.find(({ id }) => id === ack.eventId)).toMatchObject({
      kind: "guest_claimed",
      expenseId: expense.expenseId,
      subjectUserId: claimant.userId,
      ledgerPosition: { seq: ack.ledgerVersion, versionNo: null },
      payload: { guestId },
    });
    const projection = await expectActorsAgree([owner, claimant], groupId);
    expect(projection.expenses[0].shares).toContainEqual({ kind: "guest", id: guestId, shareCents: 800, paidCents: 0 });
    expect(projection.balances).toContainEqual({ kind: "user", participantId: claimant.userId, netCents: -800 });
    expect(projection.balances).not.toContainEqual(expect.objectContaining({ participantId: guestId }));
    const state = await claimant.sync(groupId);
    expect(state.rawNets.get(`guest:${guestId}`)).toBe(-800);
    expect(state.guestClaims.get(guestId)).toBe(claimant.userId);
    const metadata = await readFixtureMetadata(claimant.client, groupId);
    const profiles = new Map(metadata.members.map((member) => [member.userId, member.user]));
    expect(groupSpendingOf(state, profiles).participants).toContainEqual(
      expect.objectContaining({
        kind: "user",
        participantId: claimant.userId,
        user: expect.objectContaining({ id: claimant.userId }),
      }),
    );
    expect((await claimant.history(expense.expenseId)).versions[0].money?.participants[1]).toMatchObject({
      kind: "guest",
      guestId,
    });
    expect(await tokenState(guestId)).toEqual({ generation: 1, revoked: false, cleared: false });
    expect(await resolve(anonClient(), credential.token)).toEqual({ status: "already_claimed" });
    expect(
      actorRpcValue(
        await claimant.client.rpc("redeem_ledger_guest_claim", { p_token: credential.token }),
        decodeMutationAck,
      ),
    ).toEqual(ack);
    expect(
      await expectRpcError(owner.client.rpc("issue_ledger_guest_claim", (await prepareActorClaim(owner, issue)).args)),
    ).toBe("guest_already_claimed");
  });

  it("issues a claim under the token the app made, and refuses a malformed one", async () => {
    const { owner, claimant, issue } = await guestExpense();
    const { args } = await prepareActorClaim(owner, issue);
    const newToken = () => `gst2_${toBase64Url(randomBytes(32))}`;
    const issueUnder = async (client: ClaimClient, token: string) =>
      client.rpc("issue_ledger_guest_claim", { ...args, p_token: token });

    const token = newToken();
    for (const malformed of ["", token.slice(5), token.slice(0, -1), `${token}a`, `${token.slice(0, -1)}!`]) {
      expect(await expectRpcError(issueUnder(owner.client, malformed))).toBe("invalid_argument");
    }
    expect(await expectRpcError(issueUnder(claimant.client, token))).toBe("not_a_member");
    expect(await expectRpcError(issueUnder(anonClient(), token))).toMatch(/permission denied/i);
    expect(await tokenState(issue.guestId)).toBeUndefined();

    expect(actorRpcValue(await issueUnder(owner.client, token), decodeIssuedLedgerClaim).token).toBe(token);
    expect(await resolve(anonClient(), token)).toMatchObject({ status: "ready", guestId: issue.guestId });

    const next = newToken();
    actorRpcValue(await issueUnder(owner.client, next), decodeIssuedLedgerClaim);
    await expectDeadToken(claimant.client, token);
    expect(await tokenState(issue.guestId)).toEqual({ generation: 2, revoked: false, cleared: false });
    expect(
      actorRpcValue(await claimant.client.rpc("redeem_ledger_guest_claim", { p_token: next }), decodeMutationAck),
    ).toMatchObject({ groupId: issue.groupId });
  });

  it("retires replaced, revoked, expired and rotated capabilities without resetting generation", async () => {
    const { owner, claimant, issue } = await guestExpense();
    const prep = await prepareActorClaim(owner, issue);
    const first = await prep.send();
    const second = await prep.send();
    expect(second.token).not.toBe(first.token);
    await expectDeadToken(claimant.client, first.token);
    for (let i = 0; i < 2; i++) {
      expect(
        actorRpcValue(
          await owner.client.rpc("revoke_ledger_guest_claim", { p_guest_id: issue.guestId }),
          decodeRevokedLedgerClaim,
        ),
      ).toEqual({ guestId: issue.guestId });
    }
    await expectDeadToken(claimant.client, second.token);
    expect(await tokenState(issue.guestId)).toEqual({ generation: 2, revoked: true, cleared: true });

    const third = await prep.send();
    await withPg((pg) =>
      pg.query(
        "UPDATE guest_credentials.ledger_claim_tokens SET expires_at = clock_timestamp() - interval '1 second' WHERE guest_id = $1",
        [issue.guestId],
      ),
    );
    expect(await expectRpcError(claimant.client.rpc("redeem_ledger_guest_claim", { p_token: third.token }))).toBe(
      "invalid_token",
    );
    expect(await resolve(anonClient(), third.token)).toEqual({ status: "not_found" });
    expect(await tokenState(issue.guestId)).toEqual({ generation: 3, revoked: false, cleared: false });

    const fourth = await prep.send();
    await requireGroupRotation(issue.groupId);
    expect(await owner.rotate(issue.groupId)).toBe(2);
    expect(await tokenState(issue.guestId)).toEqual({ generation: 4, revoked: true, cleared: true });
    await expectDeadToken(claimant.client, fourth.token);
    expect(await expectRpcError(owner.client.rpc("issue_ledger_guest_claim", prep.args))).toBe("stale_epoch");
    const fresh = await (await prepareActorClaim(owner, { ...issue, epoch: 2 })).send();
    await withPg((pg) =>
      pg.query("UPDATE public.groups SET rotation_required_at = now() WHERE id = $1", [issue.groupId]),
    );
    await expectDeadToken(claimant.client, fresh.token);
    expect(await tokenState(issue.guestId)).toEqual({ generation: 5, revoked: true, cleared: true });
    expect(await expectRpcError(owner.client.rpc("issue_ledger_guest_claim", prep.args))).toBe(
      "epoch_rotation_required",
    );
  });

  it("keeps a link through an edit and a restored bill, and refuses it while no active bill lists the guest", async () => {
    const { owner, claimant, issue, expense } = await guestExpense();
    const prep = await prepareActorClaim(owner, issue);
    const { token, expiresAt } = await prep.send();
    expect(Date.parse(expiresAt) - Date.now()).toBeGreaterThan(29 * 24 * 60 * 60 * 1000);
    await owner.editExpense({ ...expense, expectedVersionNo: 1, header: { ...expense.header, title: "Jantar" } });
    expect(await expectRpcError(owner.client.rpc("issue_ledger_guest_claim", prep.args))).toBe("stale_version");
    expect(await resolve(anonClient(), token)).toMatchObject({ status: "ready", versionNo: 1 });
    expect(await claimLinksOn(owner, expense.expenseId)).toEqual([{ guestId: issue.guestId, generation: 1 }]);

    await owner.deleteExpense(expense);
    expect(await expectRpcError(owner.client.rpc("issue_ledger_guest_claim", prep.args))).toBe("guest_not_found");
    await expectDeadToken(claimant.client, token);
    const restored = await owner.restoreExpense(expense);
    expect(await resolve(anonClient(), token)).toMatchObject({ status: "ready", versionNo: 1 });

    const { payload } = lunchExpense(issue.groupId, [owner.userId]);
    await owner.editExpense({ ...expense, payload, expectedVersionNo: restored.versionNo });
    expect(await expectRpcError(owner.client.rpc("issue_ledger_guest_claim", prep.args))).toBe("guest_not_found");
    await expectDeadToken(claimant.client, token);
    expect(
      await expectRpcError(claimant.client.rpc("get_ledger_since", { p_group_id: issue.groupId, p_after_seq: 0 })),
    ).toBe("not_a_member");
  });

  describe.each(["long", "short"] as const)("a %s link from an app that was not updated", (form) => {
    const madeByApp = async () => (form === "short" ? credentialsFromGuestSecret(newInviteSecret()) : undefined);
    it("opens in both apps, each with the answer it knows, and is claimed", async () => {
      const { owner, claimant, issue, ledgerVersion } = await guestExpense();
      const link = await (await prepareOneBillClaim(owner, issue, await madeByApp())).send();
      expect(link.token).toMatch(form === "long" ? /^gst1_/ : /^gst2_/);
      expect(Date.parse(link.expiresAt) - Date.now()).toBeLessThan(8 * 24 * 60 * 60 * 1000);

      const known = ["status", "guestId", "versionNo", "groupId", "currentEpoch", "sealedKeyring", "sealedPreview"];
      const old = await resolveAs(anonClient(), link.token, 2);
      expect(Object.keys(old.data as object).sort()).toEqual([...known].sort());
      const capability = await resolve(anonClient(), link.token);
      expect(capability).toEqual({ ...(old.data as object), billCount: 1, changedAtSeq: ledgerVersion });
      if (capability.status !== "ready") throw new Error("the link does not open");
      expect(await openActorClaimPreview(capability, link.linkKey)).toEqual({ v: 2, ...preview, groupName: "Viagem" });

      await claimant.claimGuest(link);
      expect((await claimant.sync(issue.groupId)).guestClaims.get(issue.guestId)).toBe(claimant.userId);
    });

    it("stops when its bill changes, as it always did, and no longer comes back", async () => {
      const { owner, claimant, issue, expense } = await guestExpense();
      const prep = await prepareOneBillClaim(owner, issue, await madeByApp());
      const { token } = await prep.send();
      const dinner = lunchExpenseWithGuest({ groupId: issue.groupId, guestId: issue.guestId, payerId: owner.userId });
      await owner.createExpense(dinner);
      expect(await resolve(anonClient(), token)).toMatchObject({ status: "ready", billCount: 2 });
      expect(await claimLinksOn(owner, expense.expenseId)).toEqual([{ guestId: issue.guestId, generation: 1 }]);

      await owner.editExpense({ ...expense, expectedVersionNo: 1, header: { ...expense.header, title: "Jantar" } });
      await expectDeadToken(claimant.client, token);
      expect(await claimLinksOn(owner, expense.expenseId)).toEqual([]);
      expect(await expectRpcError(owner.client.rpc("issue_ledger_guest_claim", prep.args))).toBe("stale_version");
      const again = await (await prepareOneBillClaim(owner, { ...issue, versionNo: 2 }, await madeByApp())).send();
      expect(await resolve(anonClient(), again.token)).toMatchObject({ status: "ready", versionNo: 2 });
    });

    it("is for every bill once this app renews it, and then an app that was not updated has to load again", async () => {
      const { owner, issue, expense } = await guestExpense();
      const link = await (await prepareOneBillClaim(owner, issue, await madeByApp())).send();
      const renewed = await renewActorClaim(owner, link, issue);
      expect(renewed.token).toBe(link.token);
      expect(Date.parse(renewed.expiresAt) - Date.now()).toBeGreaterThan(29 * 24 * 60 * 60 * 1000);
      await owner.editExpense({ ...expense, expectedVersionNo: 1, header: { ...expense.header, title: "Jantar" } });

      expect(await resolve(anonClient(), link.token)).toMatchObject({ status: "ready", versionNo: 1, billCount: 1 });
      expect(await expectRpcError(resolveAs(anonClient(), link.token, 2))).toBe("unsupported_schema");
    });
  });

  it("renews what a link says and starts its 30 days over without changing the link", async () => {
    const { owner, claimant, issue } = await guestExpense();
    const { groupId, guestId } = issue;
    const link = await (await prepareActorClaim(owner, issue)).send();
    await withPg((pg) =>
      pg.query(
        "UPDATE guest_credentials.ledger_claim_tokens SET expires_at = clock_timestamp() + interval '1 day' WHERE guest_id = $1",
        [guestId],
      ),
    );
    const dinner = lunchExpenseWithGuest({ groupId, guestId, payerId: owner.userId });
    await owner.createExpense(dinner);
    expect(await claimLinksOn(owner, dinner.expenseId)).toEqual([{ guestId, generation: 1 }]);

    const now = { ...preview, owedCents: 1600 };
    const renewed = await renewActorClaim(owner, link, { ...issue, preview: now });
    expect(renewed.token).toBe(link.token);
    expect(Date.parse(renewed.expiresAt) - Date.now()).toBeGreaterThan(29 * 24 * 60 * 60 * 1000);
    const {
      rows: [stored],
    } = await withPg((pg) =>
      pg.query<{ expires_at: Date }>(
        "SELECT expires_at FROM guest_credentials.ledger_claim_tokens WHERE guest_id = $1",
        [guestId],
      ),
    );
    expect(stored.expires_at.getTime()).toBe(Date.parse(renewed.expiresAt));
    expect(await tokenState(guestId)).toEqual({ generation: 1, revoked: false, cleared: false });
    const capability = await resolve(anonClient(), link.token);
    if (capability.status !== "ready") throw new Error("the renewed link does not open");
    expect(await openActorClaimPreview(capability, link.linkKey)).toMatchObject(now);

    await claimant.claimGuest(link);
    expect((await expectActorsAgree([owner, claimant], groupId)).balances).toContainEqual({
      kind: "user",
      participantId: claimant.userId,
      netCents: -1600,
    });
    await expect(renewActorClaim(owner, link, issue)).rejects.toMatchObject({ code: "guest_already_claimed" });
  });

  it("says how many bills a link is for now, and where a bill or payment of the guest's changed last", async () => {
    const { owner, issue, expense, ledgerVersion } = await guestExpense();
    const { groupId, guestId } = issue;
    const { token } = await (await prepareActorClaim(owner, issue)).send();
    const answer = async () => {
      const capability = await resolve(anonClient(), token);
      return capability.status === "ready" ? [capability.billCount, capability.changedAtSeq] : capability.status;
    };
    expect(await answer()).toEqual([1, ledgerVersion]);
    const { payload } = lunchExpense(groupId, [owner.userId]);
    await owner.createExpense(lunchExpense(groupId, [owner.userId]));
    expect(await answer()).toEqual([1, ledgerVersion]);

    const dinner = lunchExpenseWithGuest({ groupId, guestId, payerId: owner.userId });
    const added = await owner.createExpense(dinner);
    expect(await answer()).toEqual([2, added.ledgerVersion]);
    const settlementId = crypto.randomUUID();
    const paid = await owner.recordSettlement({
      groupId,
      settlementId,
      operationId: crypto.randomUUID(),
      fromKind: "guest",
      fromId: guestId,
      toUserId: owner.userId,
      amountCents: 500,
      allowOverpay: false,
    });
    expect(await answer()).toEqual([2, paid.ledgerVersion]);
    const undone = await owner.voidSettlement({ groupId, settlementId });
    expect(await answer()).toEqual([2, undone.ledgerVersion]);

    const without = await owner.editExpense({ ...dinner, payload, expectedVersionNo: 1 });
    expect(await answer()).toEqual([1, without.ledgerVersion]);
    const deleted = await owner.deleteExpense(expense);
    expect(await answer()).toBe("not_found");
    const restored = await owner.restoreExpense(expense);
    expect(restored.ledgerVersion).toBeGreaterThan(deleted.ledgerVersion);
    expect(await answer()).toEqual([1, restored.ledgerVersion]);
  });

  it("claims only the bills the person was shown, and answers the same again whatever changed since", async () => {
    const { owner, claimant, issue } = await guestExpense();
    const { groupId, guestId } = issue;
    const { token } = await (await prepareActorClaim(owner, issue)).send();
    const shownAtSeq = async () => {
      const capability = await resolve(claimant.client, token);
      if (capability.status !== "ready" || capability.changedAtSeq === undefined) throw new Error("the link is dead");
      return capability.changedAtSeq;
    };
    const redeem = (p_shown_at_seq: number) =>
      claimant.client.rpc("redeem_ledger_guest_claim", { p_token: token, p_shown_at_seq });

    const first = await shownAtSeq();
    await owner.createExpense(lunchExpenseWithGuest({ groupId, guestId, payerId: owner.userId }));
    expect(await expectRpcError(redeem(first))).toBe("stale_version");
    expect((await owner.sync(groupId)).guestClaims.size).toBe(0);
    const read = { p_group_id: groupId, p_chat_version: 1 };
    expect(await expectRpcError(claimant.client.rpc("get_group_ledger_metadata", read))).toBe("not_a_member");

    const second = await shownAtSeq();
    const ack = actorRpcValue(await redeem(second), decodeMutationAck);
    await owner.createExpense(lunchExpense(groupId, [owner.userId, claimant.userId]));
    expect(actorRpcValue(await redeem(first), decodeMutationAck)).toEqual(ack);
    expect(
      await expectRpcError(anonClient().rpc("redeem_ledger_guest_claim", { p_token: token, p_shown_at_seq: 1 })),
    ).toMatch(/permission denied/i);
  });

  it.each([
    ["a link from before", prepareOneBillClaim],
    ["a link for every bill", prepareActorClaim],
  ])("lets an app that only shows one bill claim %s while that is the guest's only bill", async (_name, prepare) => {
    const { owner, claimant, issue } = await guestExpense();
    const { groupId, guestId } = issue;
    const { token } = await (await prepare(owner, issue)).send();
    const redeem = () => claimant.client.rpc("redeem_ledger_guest_claim", { p_token: token });

    const dinner = lunchExpenseWithGuest({ groupId, guestId, payerId: owner.userId });
    await owner.createExpense(dinner);
    expect(await expectRpcError(redeem())).toBe("stale_version");
    expect((await owner.sync(groupId)).guestClaims.size).toBe(0);
    const read = { p_group_id: groupId, p_chat_version: 1 };
    expect(await expectRpcError(claimant.client.rpc("get_group_ledger_metadata", read))).toBe("not_a_member");

    await owner.deleteExpense(dinner);
    const ack = actorRpcValue(await redeem(), decodeMutationAck);
    expect((await owner.sync(groupId)).guestClaims.get(guestId)).toBe(claimant.userId);
    await owner.createExpense(lunchExpense(groupId, [owner.userId, claimant.userId]));
    expect(actorRpcValue(await redeem(), decodeMutationAck)).toEqual(ack);
  });

  it("refuses that app once the bill it showed changed, and lets the page that shows the new one claim", async () => {
    const { owner, claimant, expense, issue } = await guestExpense();
    const { token } = await (await prepareActorClaim(owner, issue)).send();
    const edited = await owner.editExpense({ ...expense, expectedVersionNo: 1 });
    const redeem = (shown = {}) => claimant.client.rpc("redeem_ledger_guest_claim", { p_token: token, ...shown });
    expect(await expectRpcError(redeem())).toBe("stale_version");
    const ack = actorRpcValue(await redeem({ p_shown_at_seq: edited.ledgerVersion }), decodeMutationAck);
    expect(actorRpcValue(await redeem(), decodeMutationAck)).toEqual(ack);
  });

  it("only lets accepted members who hold a live link renew it", async () => {
    const { owner, claimant, issue } = await guestExpense();
    const other = await guestExpense();
    const prep = await prepareActorClaim(owner, issue);
    const link = await prep.send();
    const theirs = await (await prepareActorClaim(other.owner, other.issue)).send();
    const args = { p_guest_id: issue.guestId, p_token: link.token, p_sealed_preview: prep.args.p_sealed_preview };

    expect(await expectRpcError(anonClient().rpc("renew_ledger_guest_claim", args))).toMatch(/permission denied/i);
    expect(await expectRpcError(claimant.client.rpc("renew_ledger_guest_claim", args))).toBe("not_a_member");
    for (const p_sealed_preview of ["\\x", `\\x${"ab".repeat(4097)}`]) {
      expect(await expectRpcError(owner.client.rpc("renew_ledger_guest_claim", { ...args, p_sealed_preview }))).toBe(
        "invalid_argument",
      );
    }
    for (const p_token of ["", theirs.token, `${link.token.slice(0, -1)}${link.token.endsWith("A") ? "B" : "A"}`]) {
      expect(await expectRpcError(owner.client.rpc("renew_ledger_guest_claim", { ...args, p_token }))).toBe(
        "invalid_token",
      );
    }
    await prep.send();
    expect(await expectRpcError(owner.client.rpc("renew_ledger_guest_claim", args))).toBe("invalid_token");
    const latest = await prep.send();
    actorRpcValue(
      await owner.client.rpc("revoke_ledger_guest_claim", { p_guest_id: issue.guestId }),
      decodeRevokedLedgerClaim,
    );
    expect(await expectRpcError(owner.client.rpc("renew_ledger_guest_claim", { ...args, p_token: latest.token }))).toBe(
      "invalid_token",
    );
    await expectDeadToken(claimant.client, latest.token);
  });

  it("gates management by accepted membership and redemption by capability, keys, and eligibility", async () => {
    const [ana, bruno, carla, diego, eva] = await createTestUsers(5);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno], invited: [carla] });
    const [owner, author, invitee, outsider] = await Promise.all([ana, bruno, carla, diego].map(createE2eeActor));
    const guestId = crypto.randomUUID();
    const expense = lunchExpenseWithGuest({ groupId, guestId, payerId: author.userId });
    await author.createExpense(expense);
    const { args, send } = await prepareActorClaim(owner, { groupId, guestId, versionNo: 1, epoch: 1, preview });
    for (const { client } of [invitee, outsider]) {
      expect(await expectRpcError(client.rpc("issue_ledger_guest_claim", args))).toBe("not_a_member");
      expect(await expectRpcError(client.rpc("revoke_ledger_guest_claim", { p_guest_id: guestId }))).toBe(
        "not_a_member",
      );
    }
    const anon = anonClient();
    expect(await expectRpcError(anon.rpc("issue_ledger_guest_claim", args))).toMatch(/permission denied/i);
    expect(await expectRpcError(anon.rpc("revoke_ledger_guest_claim", { p_guest_id: guestId }))).toMatch(
      /permission denied/i,
    );
    for (const malformed of [
      { p_sealed_keyring: "\\x" },
      { p_sealed_preview: "\\x" },
      { p_sealed_preview: `\\x${"ab".repeat(4097)}` },
    ]) {
      expect(await expectRpcError(owner.client.rpc("issue_ledger_guest_claim", { ...args, ...malformed }))).toBe(
        "invalid_argument",
      );
    }
    const { token } = await send();
    expect(await expectRpcError(anon.rpc("redeem_ledger_guest_claim", { p_token: token }))).toMatch(
      /permission denied/i,
    );
    expect(
      await expectRpcError(outsider.client.rpc("claim_ledger_guest_participant", { p_guest_id: guestId })),
    ).toMatch(/permission denied/i);
    expect(await resolve(anon, token.slice(0, -1))).toEqual({ status: "not_found" });
    expect(await expectRpcError(outsider.client.rpc("redeem_ledger_guest_claim", { p_token: "wrong" }))).toBe(
      "invalid_token",
    );
    expect(await expectRpcError(author.client.rpc("redeem_ledger_guest_claim", { p_token: token }))).toBe(
      "already_participant",
    );
    expect(await expectRpcError(authenticateAs(eva).rpc("redeem_ledger_guest_claim", { p_token: token }))).toBe(
      "no_account_keys",
    );

    for (const blocker of [ana.id, bruno.id]) {
      await withPg((pg) =>
        pg.query("INSERT INTO public.user_blocks (blocker_id, blocked_id) VALUES ($1, $2)", [blocker, diego.id]),
      );
      expect(await expectRpcError(outsider.client.rpc("redeem_ledger_guest_claim", { p_token: token }))).toBe(
        "member_excluded",
      );
      await withPg((pg) =>
        pg.query("DELETE FROM public.user_blocks WHERE blocker_id = $1 AND blocked_id = $2", [blocker, diego.id]),
      );
    }
    await withPg((pg) =>
      pg.query("INSERT INTO public.group_member_exclusions (group_id, user_id, excluded_by) VALUES ($1, $2, $3)", [
        groupId,
        diego.id,
        ana.id,
      ]),
    );
    expect(await expectRpcError(outsider.client.rpc("redeem_ledger_guest_claim", { p_token: token }))).toBe(
      "member_excluded",
    );
    expect(await expectRpcError(outsider.client.rpc("get_ledger_since", { p_group_id: groupId, p_after_seq: 0 }))).toBe(
      "not_a_member",
    );
    expect(await resolve(anon, token)).toMatchObject({ status: "ready" });
  });

  it("refuses a claimant from outside the DM pair and preserves the capability", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const [owner, outsider] = await Promise.all([ana, carla].map(createE2eeActor));
    const dm = await dmArgs(ana, bruno.id);
    const { groupId } = actorRpcValue(await owner.client.rpc("get_or_create_dm", dm), decodeMutationAck);
    const guestId = crypto.randomUUID();
    await owner.createExpense(lunchExpenseWithGuest({ groupId, guestId, payerId: owner.userId }));
    const { token } = await (
      await prepareActorClaim(owner, { groupId, guestId, versionNo: 1, epoch: 1, preview })
    ).send();
    expect(await expectRpcError(outsider.client.rpc("redeem_ledger_guest_claim", { p_token: token }))).toBe(
      "invalid_operation",
    );
    expect(await resolve(anonClient(), token)).toMatchObject({ status: "ready" });
  });

  it("refuses to issue a claim for a closed DM and stores no capability", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const owner = await createE2eeActor(ana);
    const dm = await dmArgs(ana, bruno.id);
    const { groupId } = actorRpcValue(await owner.client.rpc("get_or_create_dm", dm), decodeMutationAck);
    const guestId = crypto.randomUUID();
    await owner.createExpense(lunchExpenseWithGuest({ groupId, guestId, payerId: owner.userId }));
    const { args } = await prepareActorClaim(owner, { groupId, guestId, versionNo: 1, epoch: 1, preview });
    await withPg((pg) => pg.query("UPDATE public.groups SET dm_closed_at = now() WHERE id = $1", [groupId]));
    expect(await expectRpcError(owner.client.rpc("issue_ledger_guest_claim", args))).toBe("dm_closed");
    expect(await tokenState(guestId)).toBeUndefined();
  });

  it("refuses expired, revoked and billless capabilities without waiting for the group lock", async () => {
    const { owner, claimant, issue, expense } = await guestExpense();
    const { groupId, guestId } = issue;
    const prep = await prepareActorClaim(owner, issue);

    const expired = await prep.send();
    await withPg((pg) =>
      pg.query(
        "UPDATE guest_credentials.ledger_claim_tokens SET expires_at = clock_timestamp() - interval '1 second' WHERE guest_id = $1",
        [guestId],
      ),
    );
    expect(await outcomeUnderGroupLock(groupId, () => resolve(anonClient(), expired.token))).toEqual({
      status: "not_found",
    });
    expect(
      await outcomeUnderGroupLock(groupId, () =>
        expectRpcError(claimant.client.rpc("redeem_ledger_guest_claim", { p_token: expired.token })),
      ),
    ).toBe("invalid_token");

    const revoked = await prep.send();
    actorRpcValue(
      await owner.client.rpc("revoke_ledger_guest_claim", { p_guest_id: guestId }),
      decodeRevokedLedgerClaim,
    );
    expect(await outcomeUnderGroupLock(groupId, () => resolve(anonClient(), revoked.token))).toEqual({
      status: "not_found",
    });

    const billless = await prep.send();
    await owner.deleteExpense(expense);
    expect(await outcomeUnderGroupLock(groupId, () => resolve(anonClient(), billless.token))).toEqual({
      status: "not_found",
    });
    expect(
      await outcomeUnderGroupLock(groupId, () =>
        expectRpcError(claimant.client.rpc("redeem_ledger_guest_claim", { p_token: billless.token })),
      ),
    ).toBe("invalid_token");
  });

  it("replays the claimant's acknowledgement and resolve without a second claim event", async () => {
    const { owner, claimant, issue } = await guestExpense();
    const credential = await (await prepareActorClaim(owner, issue)).send();
    const before = await resolve(claimant.client, credential.token);
    expect(before).toMatchObject({ status: "ready", guestId: issue.guestId });
    const ack = await claimant.claimGuest(credential);
    expect(await resolve(claimant.client, credential.token)).toEqual(before);
    expect(
      actorRpcValue(
        await claimant.client.rpc("redeem_ledger_guest_claim", { p_token: credential.token }),
        decodeMutationAck,
      ),
    ).toEqual(ack);
    const events = await withPg((pg) =>
      pg.query<{ count: string }>(
        "SELECT count(*) AS count FROM public.group_events WHERE group_id = $1 AND kind = 'guest_claimed'",
        [issue.groupId],
      ),
    );
    expect(Number(events.rows[0].count)).toBe(1);
  });

  it("answers other signed-in users with already_claimed on resolve and redeem", async () => {
    const { owner, claimant, issue } = await guestExpense();
    const [stranger] = await createTestUsers(1);
    const outsider = await createE2eeActor(stranger);
    const credential = await (await prepareActorClaim(owner, issue)).send();
    await claimant.claimGuest(credential);
    expect(await resolve(outsider.client, credential.token)).toEqual({ status: "already_claimed" });
    expect(await expectRpcError(outsider.client.rpc("redeem_ledger_guest_claim", { p_token: credential.token }))).toBe(
      "already_claimed",
    );
  });
});
