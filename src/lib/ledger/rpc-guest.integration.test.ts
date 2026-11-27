import { describe, it, expect, beforeAll } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  createTestUsers,
  authenticateAs,
  createE2eeActor,
  createGroup,
  createGroupWithMembers,
  createExpense,
  dmArgs,
  equalSplitPayload,
  getBalances,
  expectRpcError,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import type { GuestClaimPreview } from "@/lib/e2ee/claim-preview";
import { decodeLedgerClaimCapability, decodeMutationAck } from "@/lib/ledger/decode";
import { decodeLedgerBootstrap } from "@/lib/ledger/decode-group-overview";
import type { E2eeActor } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, lunchExpenseWithGuest } from "@/test/e2ee-actor-fixtures";
import { anonymousVisitor } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import { assertLedgerInvariantsAfterEach } from "@/test/ledger-invariants";

assertLedgerInvariantsAfterEach();

interface GuestClaimResolve {
  guestId: string | null;
  displayName: string | null;
  expenseTitle: string | null;
  groupName: string | null;
  shareCents: number | null;
  status: "ready" | "already_claimed" | "not_found";
}

interface ClaimAck {
  expenseId: string;
  groupId: string;
  ledgerVersion: number;
  eventId: number | null;
}

interface IssuedToken {
  token: string;
  expiresAt: string;
}

interface EditAck {
  expenseId: string;
  groupId: string;
  versionNo: number;
  ledgerVersion: number;
  eventId: number | null;
}

interface PayloadParticipant {
  kind: "user" | "guest";
  userId?: string;
  guestId?: string | null;
  displayName?: string;
}

interface ExpenseDetail {
  current: { payload: { participants: PayloadParticipant[] } };
  versions: Array<{
    versionNo: number;
    payload: { participants: PayloadParticipant[] };
  }>;
  participants: Array<{
    participantIndex: number;
    kind: "user" | "guest";
    shareCents: number;
    paidCents: number;
    user: { id: string } | null;
    guest: {
      id: string;
      displayName: string;
      claimedBy: string | null;
      claimLinkGeneration: number;
    } | null;
  }>;
}

interface BootstrapPayload {
  groups: Array<{ group: { id: string } }>;
}

async function rpc<T>(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const { data, error } = (await client.rpc(fn, args)) as {
    data: T | null;
    error: { message: string } | null;
  };
  if (error) {
    throw new Error(`RPC ${fn} failed: ${error.message}`);
  }
  return data as T;
}

async function getExpenseDetail(
  client: SupabaseClient,
  expenseId: string,
): Promise<ExpenseDetail> {
  return rpc<ExpenseDetail>(client, "get_expense", { p_expense_id: expenseId });
}

describe.skipIf(!isIntegrationTestReady)(
  "Phase 1 ledger guest claim RPCs integration tests",
  () => {
    let payer: TestUser; // A: group creator, pays the whole expense
    let member: TestUser; // B: accepted member, can issue claim tokens
    let outsider: TestUser; // C: not in the group, claims the guest

    let payerClient: SupabaseClient;
    let memberClient: SupabaseClient;
    let outsiderClient: SupabaseClient;
    let anonClient: SupabaseClient;

    let groupId: string;
    let expenseId: string;
    let guestId: string;

    let initialToken: string; // issued first, invalidated by rotation
    let rotatedToken: string; // current token, used by C to claim

    beforeAll(async () => {
      const users = await createTestUsers(3);
      [payer, member, outsider] = users;

      payerClient = authenticateAs(payer);
      memberClient = authenticateAs(member);
      outsiderClient = authenticateAs(outsider);
      anonClient = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        { auth: { persistSession: false, autoRefreshToken: false } },
      );

      groupId = await createGroupWithMembers(
        payer,
        [member],
        "Grupo hóspedes",
      );

      const created = await createExpense(payer, {
        groupId,
        title: "Churrasco de sábado",
        totalCents: 9000,
        payload: {
          items: [],
          participants: [
            { kind: "user", userId: payer.id },
            { kind: "user", userId: member.id },
            { kind: "guest", guestId: null, displayName: "Zé" },
          ],
          shares: [3000, 3000, 3000],
          payers: [{ participantIndex: 0, amountCents: 9000 }],
          itemAssignments: null,
        },
      });
      expenseId = created.expenseId;

      const detail = await getExpenseDetail(payerClient, expenseId);
      const guestParticipant = detail.current.payload.participants[2];
      if (
        !guestParticipant ||
        guestParticipant.kind !== "guest" ||
        !guestParticipant.guestId
      ) {
        throw new Error("Fixture failure: guest participant was not materialized");
      }
      guestId = guestParticipant.guestId;
    });

    it("records the unclaimed guest as a balance row tied to the payload guest id", async () => {
      const balances = await getBalances(groupId);
      const guestRows = balances.filter((row) => row.kind === "guest");
      expect(guestRows).toHaveLength(1);
      expect(guestRows[0].net_cents).toBe(-3000);

      const detail = await getExpenseDetail(payerClient, expenseId);
      const payloadGuest = detail.current.payload.participants[2];
      expect(payloadGuest?.kind).toBe("guest");
      expect(payloadGuest?.guestId).toBe(guestRows[0].participant_id);
      expect(payloadGuest?.displayName).toBe("Zé");
    });

    it("lets any accepted member issue a claim token with an expiry", async () => {
      const issuedToken = await rpc<IssuedToken>(memberClient, "create_guest_claim_token", {
        p_guest_id: guestId,
      });
      expect(Object.keys(issuedToken).sort()).toEqual(["expiresAt", "token"]);
      expect(issuedToken.token.length).toBeGreaterThanOrEqual(40); // 32 random bytes, base64url
      expect(issuedToken.token).toMatch(/^[A-Za-z0-9_-]+$/);
      const ttlMs = Date.parse(issuedToken.expiresAt) - Date.now();
      expect(ttlMs).toBeGreaterThan(6 * 24 * 60 * 60 * 1000);
      expect(ttlMs).toBeLessThanOrEqual(7 * 24 * 60 * 60 * 1000);
      initialToken = issuedToken.token;

      const issued = await getExpenseDetail(payerClient, expenseId);
      expect(issued.participants[2]?.guest?.claimLinkGeneration).toBe(1);
    });

    it("refuses token issuance by a non-member with not_a_member", async () => {
      const code = await expectRpcError(
        Promise.resolve(
          outsiderClient.rpc("create_guest_claim_token", { p_guest_id: guestId }),
        ),
      );
      expect(code).toBe("not_a_member");
    });

    it("lets the anon client resolve the token with the guest details", async () => {
      const resolved = await rpc<GuestClaimResolve>(
        anonClient,
        "resolve_guest_claim_token",
        { p_token: initialToken },
      );
      expect(Object.keys(resolved).sort()).toEqual(
        [
          "currentEpoch",
          "displayName",
          "expenseTitle",
          "groupId",
          "groupName",
          "guestId",
          "sealedKeyring",
          "shareCents",
          "status",
        ].sort(),
      );
      expect(resolved.status).toBe("ready");
      expect(resolved.guestId).toBe(guestId);
      expect(resolved.displayName).toBe("Zé");
      expect(resolved.shareCents).toBe(3000);
      expect(resolved.expenseTitle).toBe("Churrasco de sábado");
      expect(resolved.groupName).toBe("Grupo hóspedes");
    });

    it("rotates the token on the first replacement: old resolves not_found, new resolves ready", async () => {
      const issuedToken = await rpc<IssuedToken>(payerClient, "create_guest_claim_token", {
        p_guest_id: guestId,
      });
      rotatedToken = issuedToken.token;
      expect(rotatedToken).not.toBe(initialToken);

      const oldResolved = await rpc<GuestClaimResolve>(
        anonClient,
        "resolve_guest_claim_token",
        { p_token: initialToken },
      );
      expect(oldResolved.status).toBe("not_found");
      expect(oldResolved.guestId).toBeNull();

      const newResolved = await rpc<GuestClaimResolve>(
        anonClient,
        "resolve_guest_claim_token",
        { p_token: rotatedToken },
      );
      expect(newResolved.status).toBe("ready");
      expect(newResolved.guestId).toBe(guestId);

      const rotated = await getExpenseDetail(payerClient, expenseId);
      expect(rotated.participants[2]?.guest?.claimLinkGeneration).toBe(2);
    });

    it("keeps rotating past the second issue: rotation is the safety valve", async () => {
      const issuedToken = await rpc<IssuedToken>(payerClient, "create_guest_claim_token", {
        p_guest_id: guestId,
      });
      const superseded = rotatedToken;
      rotatedToken = issuedToken.token;
      expect(rotatedToken).not.toBe(superseded);

      const oldResolved = await rpc<GuestClaimResolve>(
        anonClient,
        "resolve_guest_claim_token",
        { p_token: superseded },
      );
      expect(oldResolved.status).toBe("not_found");

      const detail = await getExpenseDetail(payerClient, expenseId);
      expect(detail.participants[2]?.guest?.claimLinkGeneration).toBe(3);
    });

    it("treats an expired token as unknown for both resolve and claim", async () => {
      await withPg(async (pg) => {
        await pg.query(
          "update guest_credentials.claim_tokens set expires_at = now() - interval '1 second' where guest_id = $1",
          [guestId],
        );
      });

      const resolved = await rpc<GuestClaimResolve>(
        anonClient,
        "resolve_guest_claim_token",
        { p_token: rotatedToken },
      );
      expect(resolved.status).toBe("not_found");
      expect(resolved.guestId).toBeNull();

      const code = await expectRpcError(
        Promise.resolve(outsiderClient.rpc("claim_guest", { p_token: rotatedToken })),
      );
      expect(code).toBe("invalid_token");

      const reissued = await rpc<IssuedToken>(payerClient, "create_guest_claim_token", {
        p_guest_id: guestId,
      });
      rotatedToken = reissued.token;
    });

    it("revokes the current token: it stops resolving and cannot be claimed", async () => {
      const revoked = await rpc<{ guestId: string }>(
        memberClient,
        "revoke_guest_claim_token",
        { p_guest_id: guestId },
      );
      expect(revoked.guestId).toBe(guestId);

      const resolved = await rpc<GuestClaimResolve>(
        anonClient,
        "resolve_guest_claim_token",
        { p_token: rotatedToken },
      );
      expect(resolved.status).toBe("not_found");

      const code = await expectRpcError(
        Promise.resolve(outsiderClient.rpc("claim_guest", { p_token: rotatedToken })),
      );
      expect(code).toBe("invalid_token");

      const detail = await getExpenseDetail(payerClient, expenseId);
      expect(detail.participants[2]?.guest?.claimLinkGeneration).toBe(0);

      const secondRevoke = await rpc<{ guestId: string }>(
        memberClient,
        "revoke_guest_claim_token",
        { p_guest_id: guestId },
      );
      expect(secondRevoke.guestId).toBe(guestId);
    });

    it("refuses revocation by a non-member with not_a_member", async () => {
      const code = await expectRpcError(
        Promise.resolve(
          outsiderClient.rpc("revoke_guest_claim_token", { p_guest_id: guestId }),
        ),
      );
      expect(code).toBe("not_a_member");
    });

    it("claims the guest with a freshly issued token", async () => {
      const issuedToken = await rpc<IssuedToken>(payerClient, "create_guest_claim_token", {
        p_guest_id: guestId,
      });
      rotatedToken = issuedToken.token;

      const stillCurrent = await rpc<GuestClaimResolve>(
        anonClient,
        "resolve_guest_claim_token",
        { p_token: rotatedToken },
      );
      expect(stillCurrent.status).toBe("ready");
      expect(stillCurrent.guestId).toBe(guestId);
    });

    it("claims the guest as a new member and returns the mutation ack", async () => {
      const ack = await rpc<ClaimAck>(outsiderClient, "claim_guest", {
        p_token: rotatedToken,
      });
      expect(Object.keys(ack).sort()).toEqual(
        ["eventId", "expenseId", "groupId", "ledgerVersion"].sort(),
      );
      expect(ack.expenseId).toBe(expenseId);
      expect(ack.groupId).toBe(groupId);
      expect(typeof ack.ledgerVersion).toBe("number");
      expect(ack.eventId).not.toBeNull();
    });

    it("moves the guest debt to the claimer and drops the guest balance row", async () => {
      const balances = await getBalances(groupId);
      expect(balances.filter((row) => row.kind === "guest")).toHaveLength(0);

      const netOf = (userId: string): number | undefined =>
        balances.find(
          (row) => row.kind === "user" && row.participant_id === userId,
        )?.net_cents;
      expect(netOf(outsider.id)).toBe(-3000);
      expect(netOf(payer.id)).toBe(6000);
      expect(netOf(member.id)).toBe(-3000);
      expect(balances.reduce((sum, row) => sum + row.net_cents, 0)).toBe(0);
    });

    it("shows the claimed participant as a user in get_expense", async () => {
      const detail = await getExpenseDetail(memberClient, expenseId);
      const claimed = detail.participants.find(
        (p) => p.participantIndex === 2,
      );
      expect(claimed?.kind).toBe("user");
      expect(claimed?.user?.id).toBe(outsider.id);
      expect(claimed?.guest).toBeNull();

      const payloadGuest = detail.current.payload.participants[2];
      expect(payloadGuest?.kind).toBe("user");
      expect(payloadGuest?.userId).toBe(outsider.id);
    });

    it("adds the claimer to the group bootstrap", async () => {
      const bootstrap = await rpc<BootstrapPayload>(
        outsiderClient,
        "bootstrap",
      );
      expect(bootstrap.groups.map((g) => g.group.id)).toContain(groupId);
    });

    it("resolves the claimed token with status already_claimed", async () => {
      const resolved = await rpc<GuestClaimResolve>(
        anonClient,
        "resolve_guest_claim_token",
        { p_token: rotatedToken },
      );
      expect(resolved.status).toBe("already_claimed");
      expect(resolved.guestId).toBe(guestId);
    });

    it("rejects a claim replay with already_claimed", async () => {
      const code = await expectRpcError(
        Promise.resolve(
          outsiderClient.rpc("claim_guest", { p_token: rotatedToken }),
        ),
      );
      expect(code).toBe("already_claimed");
    });

    it("rejects a garbage token with invalid_token (claim) and not_found (resolve)", async () => {
      const garbage = `garbage-${crypto.randomUUID()}`;
      const claimCode = await expectRpcError(
        Promise.resolve(
          outsiderClient.rpc("claim_guest", { p_token: garbage }),
        ),
      );
      expect(claimCode).toBe("invalid_token");

      const resolved = await rpc<GuestClaimResolve>(
        anonClient,
        "resolve_guest_claim_token",
        { p_token: garbage },
      );
      expect(resolved.status).toBe("not_found");
      expect(resolved.guestId).toBeNull();
    });

    it("treats an empty or blank token as unknown for resolve", async () => {
      for (const token of ["", "   "]) {
        const resolved = await rpc<GuestClaimResolve>(
          anonClient,
          "resolve_guest_claim_token",
          { p_token: token },
        );
        expect(resolved.status).toBe("not_found");
        expect(resolved.guestId).toBeNull();
        expect(resolved.displayName).toBeNull();
      }
    });

    it("rejects a claim by an existing participant of the same expense with already_participant", async () => {
      // Second expense where A participates alongside a fresh guest. Shares
      // [2000, 0] keep every per-participant delta at zero so group balances
      // stay untouched for the edit test below.
      const created = await createExpense(payer, {
        groupId,
        title: "Trilha do guest dois",
        totalCents: 2000,
        payload: {
          items: [],
          participants: [
            { kind: "user", userId: payer.id },
            { kind: "guest", guestId: null, displayName: "Zé 2" },
          ],
          shares: [2000, 0],
          payers: [{ participantIndex: 0, amountCents: 2000 }],
          itemAssignments: null,
        },
      });

      const detail = await getExpenseDetail(payerClient, created.expenseId);
      const guestParticipant = detail.current.payload.participants.find(
        (p) => p.kind === "guest",
      );
      if (!guestParticipant?.guestId) {
        throw new Error("Fixture failure: second guest was not materialized");
      }

      const issuedToken = await rpc<IssuedToken>(payerClient, "create_guest_claim_token", {
        p_guest_id: guestParticipant.guestId,
      });
      const code = await expectRpcError(
        Promise.resolve(payerClient.rpc("claim_guest", { p_token: issuedToken.token })),
      );
      expect(code).toBe("already_participant");
    });

    it("edits the claimed expense keeping the claimer as a user participant with consistent nets", async () => {
      const ack = await rpc<EditAck>(payerClient, "edit_expense", {
        p_expense_id: expenseId,
        p_expected_version_no: 1, // claim_guest rewrote the payload in place, no version bump
        p_occurred_on: new Date().toISOString().slice(0, 10),
        p_title: "Churrasco de sábado",
        p_merchant_name: null,
        p_expense_type: "single_amount",
        p_total_cents: 9000,
        p_service_fee_bps: 0,
        p_fixed_fee_cents: 0,
        p_payload: {
          items: [],
          participants: [
            { kind: "user", userId: payer.id },
            { kind: "user", userId: member.id },
            { kind: "user", userId: outsider.id },
          ],
          shares: [3000, 3000, 3000],
          payers: [{ participantIndex: 0, amountCents: 9000 }],
          itemAssignments: null,
        },
      });
      expect(ack.expenseId).toBe(expenseId);
      expect(ack.versionNo).toBe(2);

      const balances = await getBalances(groupId);
      expect(balances.filter((row) => row.kind === "guest")).toHaveLength(0);

      const netOf = (userId: string): number | undefined =>
        balances.find(
          (row) => row.kind === "user" && row.participant_id === userId,
        )?.net_cents;
      expect(netOf(payer.id)).toBe(6000);
      expect(netOf(member.id)).toBe(-3000);
      expect(netOf(outsider.id)).toBe(-3000);
      expect(balances.reduce((sum, row) => sum + row.net_cents, 0)).toBe(0);
    });
  },
);

describe.skipIf(!isIntegrationTestReady)(
  "orphaned guest claim tokens cannot grant membership",
  () => {
    let payer: TestUser;
    let member: TestUser;
    let stranger: TestUser;
    let payerClient: SupabaseClient;
    let strangerClient: SupabaseClient;
    let anonClient: SupabaseClient;
    let groupId: string;
    let guestId: string;
    let token: string;

    beforeAll(async () => {
      [payer, member, stranger] = await createTestUsers(3);
      payerClient = authenticateAs(payer);
      strangerClient = authenticateAs(stranger);
      anonClient = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        { auth: { persistSession: false, autoRefreshToken: false } },
      );

      groupId = await createGroupWithMembers(payer, [member], "Grupo órfãos");
      const created = await createExpense(payer, {
        groupId,
        title: "Convidado depois removido",
        totalCents: 6000,
        payload: {
          items: [],
          participants: [
            { kind: "user", userId: payer.id },
            { kind: "user", userId: member.id },
            { kind: "guest", guestId: null, displayName: "Zé órfão" },
          ],
          shares: [2000, 2000, 2000],
          payers: [{ participantIndex: 0, amountCents: 6000 }],
          itemAssignments: null,
        },
      });

      const detail = await getExpenseDetail(payerClient, created.expenseId);
      const guestParticipant = detail.current.payload.participants[2];
      if (
        !guestParticipant ||
        guestParticipant.kind !== "guest" ||
        !guestParticipant.guestId
      ) {
        throw new Error("Fixture failure: guest was not materialized");
      }
      guestId = guestParticipant.guestId;

      token = (
        await rpc<IssuedToken>(payerClient, "create_guest_claim_token", {
          p_guest_id: guestId,
        })
      ).token;

      const ack = await rpc<EditAck>(payerClient, "edit_expense", {
        p_expense_id: created.expenseId,
        p_expected_version_no: 1,
        p_occurred_on: new Date().toISOString().slice(0, 10),
        p_title: "Convidado depois removido",
        p_merchant_name: null,
        p_expense_type: "single_amount",
        p_total_cents: 6000,
        p_service_fee_bps: 0,
        p_fixed_fee_cents: 0,
        p_payload: {
          items: [],
          participants: [
            { kind: "user", userId: payer.id },
            { kind: "user", userId: member.id },
          ],
          shares: [3000, 3000],
          payers: [{ participantIndex: 0, amountCents: 6000 }],
          itemAssignments: null,
        },
      });
      expect(ack.versionNo).toBe(2);
    });

    it("drops the unclaimed guest, its claim token, and stops resolving the token", async () => {
      const counts = await withPg(async (client) => {
        const guests = await client.query<{ count: number }>(
          "select count(*)::int as count from public.guests where id = $1",
          [guestId],
        );
        const tokens = await client.query<{ count: number }>(
          "select count(*)::int as count from guest_credentials.claim_tokens " +
            "where token_digest = extensions.digest(convert_to($1, 'utf8'), 'sha256')",
          [token],
        );
        return { guests: guests.rows[0]?.count ?? 0, tokens: tokens.rows[0]?.count ?? 0 };
      });
      expect(counts.guests).toBe(0);
      expect(counts.tokens).toBe(0);

      const resolved = await rpc<GuestClaimResolve>(anonClient, "resolve_guest_claim_token", {
        p_token: token,
      });
      expect(resolved.status).toBe("not_found");
      expect(resolved.guestId).toBeNull();
    });

    it("rejects claiming the orphaned token with invalid_token and no membership appears", async () => {
      const code = await expectRpcError(
        Promise.resolve(strangerClient.rpc("claim_guest", { p_token: token })),
      );
      expect(code).toBe("invalid_token");

      const memberCount = await withPg(async (client) => {
        const memberships = await client.query<{ count: number }>(
          "select count(*)::int as count from public.group_members " +
            "where group_id = $1 and user_id = $2",
          [groupId, stranger.id],
        );
        return memberships.rows[0]?.count ?? 0;
      });
      expect(memberCount).toBe(0);

      const balances = await getBalances(groupId);
      expect(balances.filter((row) => row.kind === "guest")).toHaveLength(0);
    });
  },
);

describe.skipIf(!isIntegrationTestReady)(
  "a guest on an expense touched by a decline",
  () => {
    it("keeps the guest claimable and turns the decliner's share into a guest", async () => {
      const [payer, invitee, stranger] = await createTestUsers(3);
      const payerClient = authenticateAs(payer);
      const { groupId } = await createGroup(payer, "Recusa com convidado", [invitee.id]);

      const created = await createExpense(payer, {
        groupId,
        title: "Rodízio",
        totalCents: 6000,
        payload: {
          items: [],
          participants: [
            { kind: "user", userId: payer.id },
            { kind: "user", userId: invitee.id },
            { kind: "guest", guestId: null, displayName: "Convidada" },
          ],
          shares: [2000, 2000, 2000],
          payers: [{ participantIndex: 0, amountCents: 6000 }],
          itemAssignments: null,
        },
      });

      const detail = await getExpenseDetail(payerClient, created.expenseId);
      const guest = detail.current.payload.participants[2];
      if (guest.kind !== "guest" || !guest.guestId) {
        throw new Error("Fixture failure: guest was not materialized");
      }
      const issued = await rpc<IssuedToken>(payerClient, "create_guest_claim_token", {
        p_guest_id: guest.guestId,
      });
      const token = issued.token;

      await rpc(authenticateAs(invitee), "decline_invitation", { p_group_id: groupId });

      const afterDecline = await withPg(async (client) => {
        const expense = await client.query<{
          status: string;
          current_version_no: number;
        }>(
          "select status, current_version_no from public.expenses where id = $1",
          [created.expenseId],
        );
        const memberships = await client.query<{ count: number }>(
          "select count(*)::int as count from public.group_members where group_id = $1 and user_id = $2",
          [groupId, invitee.id],
        );
        const { rows: versionRows } = await client.query<{ payload: unknown }>(
          "select payload from public.expense_versions where expense_id = $1 and version_no = 2",
          [created.expenseId],
        );
        return {
          expense: expense.rows[0],
          memberships: memberships.rows[0].count,
          payload: versionRows[0]?.payload,
        };
      });
      expect(afterDecline.expense.status).toBe("active");
      expect(afterDecline.expense.current_version_no).toBe(2);
      expect(afterDecline.memberships).toBe(0);
      expect(afterDecline.payload).toMatchObject({
        participants: [
          { kind: "user", userId: payer.id },
          { kind: "guest", displayName: invitee.name },
          { kind: "guest", guestId: guest.guestId, displayName: "Convidada" },
        ],
      });

      const ack = await rpc<ClaimAck>(authenticateAs(stranger), "claim_guest", {
        p_token: token,
      });
      expect(ack.expenseId).toBe(created.expenseId);
      expect(ack.groupId).toBe(groupId);

      const balances = await getBalances(groupId);
      const netOf = (userId: string): number | undefined =>
        balances.find((row) => row.kind === "user" && row.participant_id === userId)?.net_cents;
      expect(netOf(payer.id)).toBe(4000);
      expect(netOf(stranger.id)).toBe(-2000);
      expect(balances.find((row) => row.kind === "guest")?.net_cents).toBe(-2000);

      const claimedDetail = await getExpenseDetail(payerClient, created.expenseId);
      const claimed = claimedDetail.participants.find((p) => p.participantIndex === 2);
      expect(claimed?.kind).toBe("user");
      expect(claimed?.user?.id).toBe(stranger.id);
    });

    it("keeps balances correct when the declined bill has a claimed guest", async () => {
      const [payer, invitee, stranger] = await createTestUsers(3);
      const payerClient = authenticateAs(payer);
      const { groupId } = await createGroup(payer, "Recusa com convidado reivindicado", [
        invitee.id,
      ]);

      const created = await createExpense(payer, {
        groupId,
        title: "Churrasco",
        totalCents: 3000,
        payload: {
          items: [],
          participants: [
            { kind: "user", userId: payer.id },
            { kind: "user", userId: invitee.id },
            { kind: "guest", guestId: null, displayName: "Convidada" },
          ],
          shares: [1000, 1000, 1000],
          payers: [{ participantIndex: 0, amountCents: 3000 }],
          itemAssignments: null,
        },
      });

      const detail = await getExpenseDetail(payerClient, created.expenseId);
      const guest = detail.current.payload.participants[2];
      if (guest.kind !== "guest" || !guest.guestId) {
        throw new Error("Fixture failure: guest was not materialized");
      }
      const issued = await rpc<IssuedToken>(payerClient, "create_guest_claim_token", {
        p_guest_id: guest.guestId,
      });
      await rpc<ClaimAck>(authenticateAs(stranger), "claim_guest", {
        p_token: issued.token,
      });

      await rpc(authenticateAs(invitee), "decline_invitation", { p_group_id: groupId });

      const balances = await getBalances(groupId);
      const netOf = (userId: string): number | undefined =>
        balances.find((row) => row.kind === "user" && row.participant_id === userId)?.net_cents;
      expect(netOf(payer.id)).toBe(2000);
      expect(netOf(stranger.id)).toBe(-1000);
      expect(balances.find((row) => row.kind === "guest")?.net_cents).toBe(-1000);
      expect(balances.reduce((sum, row) => sum + row.net_cents, 0)).toBe(0);
    });

    it("rejects claiming a guest when claimant is excluded and leaves all facts unchanged", async () => {
      const [creator, member, bystander] = await createTestUsers(3);
      const cCreator = authenticateAs(creator);
      const cMember = authenticateAs(member);
      const cBystander = authenticateAs(bystander);

      const groupId = await createGroupWithMembers(creator, [member], "Guest Exclusion Group");

      // Creator removes member -> member is now excluded
      await rpc(cCreator, "remove_member", { p_group_id: groupId, p_user_id: member.id });

      // Creator adds an expense with a guest
      const created = await createExpense(creator, {
        groupId,
        title: "Guest with Excluded Claimant",
        totalCents: 5000,
        payload: {
          items: [],
          participants: [
            { kind: "user", userId: creator.id },
            { kind: "guest", guestId: null, displayName: "Visitor" },
          ],
          shares: [2500, 2500],
          payers: [{ participantIndex: 0, amountCents: 5000 }],
          itemAssignments: null,
        },
      });

      const detailBefore = await getExpenseDetail(cCreator, created.expenseId);
      const guest = detailBefore.current.payload.participants[1];
      if (guest.kind !== "guest" || !guest.guestId) {
        throw new Error("Fixture failure: guest was not materialized");
      }
      const guestId = guest.guestId;

      const issued = await rpc<IssuedToken>(cCreator, "create_guest_claim_token", {
        p_guest_id: guestId,
      });

      // Record facts before failed claim
      const credBefore = await withPg(async (pg) => {
        const res = await pg.query<{ token_digest: Buffer; generation: number; expires_at: Date }>(
          "SELECT token_digest, generation, expires_at FROM guest_credentials.claim_tokens WHERE guest_id = $1",
          [guestId],
        );
        return res.rows[0];
      });
      const balancesBefore = await getBalances(groupId);

      // Excluded member tries to claim the guest -> member_excluded
      const claimErr = await expectRpcError(
        cMember.rpc("claim_guest", { p_token: issued.token }),
      );
      expect(claimErr).toBe("member_excluded");

      // Assert facts remain UNCHANGED:
      // 1. Credentials unchanged
      const credAfter = await withPg(async (pg) => {
        const res = await pg.query<{ token_digest: Buffer; generation: number; expires_at: Date }>(
          "SELECT token_digest, generation, expires_at FROM guest_credentials.claim_tokens WHERE guest_id = $1",
          [guestId],
        );
        return res.rows[0];
      });
      expect(credAfter?.token_digest).toEqual(credBefore?.token_digest);
      expect(credAfter?.generation).toBe(credBefore?.generation);
      expect(credAfter?.expires_at).toEqual(credBefore?.expires_at);

      // 2. Guest identity unchanged (unclaimed)
      const guestRow = await withPg(async (pg) => {
        const res = await pg.query<{ claimed_by: string | null }>(
          "SELECT claimed_by FROM public.guests WHERE id = $1::uuid",
          [guestId],
        );
        return res.rows[0];
      });
      expect(guestRow?.claimed_by).toBeNull();

      // 3. Membership unchanged (member not added)
      const isMember = await withPg(async (pg) => {
        const res = await pg.query(
          "SELECT 1 FROM public.group_members WHERE group_id = $1 AND user_id = $2",
          [groupId, member.id],
        );
        return res.rows.length > 0;
      });
      expect(isMember).toBe(false);

      // 4. Financial facts & participants unchanged
      const detailAfter = await getExpenseDetail(cCreator, created.expenseId);
      expect(detailAfter.current.payload.participants[1]).toEqual(guest);
      const balancesAfter = await getBalances(groupId);
      expect(balancesAfter).toEqual(balancesBefore);

      // 5. Another non-excluded user can claim the token normally
      const claimAck = await rpc<ClaimAck>(cBystander, "claim_guest", {
        p_token: issued.token,
      });
      expect(claimAck.groupId).toBe(groupId);
      expect(claimAck.expenseId).toBe(created.expenseId);
    });

    it("rejects claiming a guest in a DM when claimant is outside the canonical pair", async () => {
      const [alice, bob, carol] = await createTestUsers(3);
      const cAlice = authenticateAs(alice);
      const cBob = authenticateAs(bob);
      const cCarol = authenticateAs(carol);

      const dm = await rpc<{ groupId: string }>(cAlice, "get_or_create_dm", {
        p_user_id: bob.id,
      });
      await rpc(cBob, "accept_invitation", { p_group_id: dm.groupId });

      const created = await createExpense(alice, {
        groupId: dm.groupId,
        title: "DM Guest Lunch",
        totalCents: 4000,
        payload: {
          items: [],
          participants: [
            { kind: "user", userId: alice.id },
            { kind: "guest", guestId: null, displayName: "Guest in DM" },
          ],
          shares: [2000, 2000],
          payers: [{ participantIndex: 0, amountCents: 4000 }],
          itemAssignments: null,
        },
      });

      const detail = await getExpenseDetail(cAlice, created.expenseId);
      const guest = detail.current.payload.participants[1];
      if (guest.kind !== "guest" || !guest.guestId) {
        throw new Error("Fixture failure: guest was not materialized");
      }

      const issued = await rpc<IssuedToken>(cAlice, "create_guest_claim_token", {
        p_guest_id: guest.guestId,
      });

      const carolErr = await expectRpcError(
        cCarol.rpc("claim_guest", { p_token: issued.token }),
      );
      expect(carolErr).toBe("invalid_operation");

      const claimAck = await rpc<ClaimAck>(cBob, "claim_guest", {
        p_token: issued.token,
      });
      expect(claimAck.groupId).toBe(dm.groupId);
    });
  },
);

describe.skipIf(!isIntegrationTestReady)("P9 immutable guest claim facts", () => {
  it("enforces guests_claim_tuple_valid check constraint on public.guests", async () => {
    const [alice] = await createTestUsers(1);
    const cAlice = authenticateAs(alice);
    const { groupId } = await createGroup(alice, "Tuple Test Group");
    const created = await createExpense(alice, {
      groupId,
      title: "Tuple Expense",
      totalCents: 2000,
      payload: {
        items: [],
        participants: [
          { kind: "user", userId: alice.id },
          { kind: "guest", guestId: null, displayName: "Guest Tuple" },
        ],
        shares: [1000, 1000],
        payers: [{ participantIndex: 0, amountCents: 2000 }],
        itemAssignments: null,
      },
    });

    const detail = await getExpenseDetail(cAlice, created.expenseId);
    const guestId = detail.current.payload.participants[1].guestId!;

    await withPg(async (pg) => {
      // 1. Partial: claimed_by set, others null -> reject
      await expect(
        pg.query(
          "UPDATE public.guests SET claimed_by = $1, claimed_at = NULL, claimed_version_no = NULL WHERE id = $2::uuid",
          [alice.id, guestId],
        ),
      ).rejects.toThrow(/guests_claim_tuple_valid/);

      // 2. Partial: claimed_by + claimed_at set, claimed_version_no null -> reject
      await expect(
        pg.query(
          "UPDATE public.guests SET claimed_by = $1, claimed_at = now(), claimed_version_no = NULL WHERE id = $2::uuid",
          [alice.id, guestId],
        ),
      ).rejects.toThrow(/guests_claim_tuple_valid/);

      // 3. Partial: claimed_version_no set, others null -> reject
      await expect(
        pg.query(
          "UPDATE public.guests SET claimed_by = NULL, claimed_at = NULL, claimed_version_no = 1 WHERE id = $1::uuid",
          [guestId],
        ),
      ).rejects.toThrow(/guests_claim_tuple_valid/);

      // 4. All set -> valid
      await pg.query(
        "UPDATE public.guests SET claimed_by = $1, claimed_at = now(), claimed_version_no = 1 WHERE id = $2::uuid",
        [alice.id, guestId],
      );

      // 5. All cleared -> valid
      await pg.query(
        "UPDATE public.guests SET claimed_by = NULL, claimed_at = NULL, claimed_version_no = NULL WHERE id = $1::uuid",
        [guestId],
      );
    });
  });

  it("claim preserves raw payload bytes in expense_versions and does not bump version", async () => {
    const [alice, bob] = await createTestUsers(2);
    const cAlice = authenticateAs(alice);
    const cBob = authenticateAs(bob);
    const { groupId } = await createGroup(alice, "Immutability Group");

    const created = await createExpense(alice, {
      groupId,
      title: "Raw Immutability Test",
      totalCents: 3000,
      payload: {
        items: [],
        participants: [
          { kind: "user", userId: alice.id },
          { kind: "guest", guestId: null, displayName: "Guest Bob" },
        ],
        shares: [1500, 1500],
        payers: [{ participantIndex: 0, amountCents: 3000 }],
        itemAssignments: null,
      },
    });

    const detailBefore = await getExpenseDetail(cAlice, created.expenseId);
    const guestId = detailBefore.current.payload.participants[1].guestId!;

    // Query raw stored payload from expense_versions directly
    const rawPayloadBefore = await withPg(async (pg) => {
      const res = await pg.query<{ payload: unknown }>(
        "SELECT payload FROM public.expense_versions WHERE expense_id = $1 AND version_no = 1",
        [created.expenseId],
      );
      return res.rows[0].payload;
    });

    // Issue claim token and claim guest
    const issued = await rpc<IssuedToken>(cAlice, "create_guest_claim_token", {
      p_guest_id: guestId,
    });
    const claimAck = await rpc<ClaimAck>(cBob, "claim_guest", {
      p_token: issued.token,
    });
    expect(claimAck.expenseId).toBe(created.expenseId);

    // Verify raw stored payload is byte-for-byte / object identical
    const rawPayloadAfter = await withPg(async (pg) => {
      const res = await pg.query<{ payload: unknown }>(
        "SELECT payload FROM public.expense_versions WHERE expense_id = $1 AND version_no = 1",
        [created.expenseId],
      );
      return res.rows[0].payload;
    });
    expect(rawPayloadAfter).toEqual(rawPayloadBefore);

    // Verify current_version_no on expense is still 1 (not bumped)
    const expenseRow = await withPg(async (pg) => {
      const res = await pg.query<{ current_version_no: number }>(
        "SELECT current_version_no FROM public.expenses WHERE id = $1::uuid",
        [created.expenseId],
      );
      return res.rows[0];
    });
    expect(expenseRow.current_version_no).toBe(1);

    // Verify guest row has claimed_version_no = 1
    const guestRow = await withPg(async (pg) => {
      const res = await pg.query<{ claimed_by: string; claimed_version_no: number }>(
        "SELECT claimed_by, claimed_version_no FROM public.guests WHERE id = $1::uuid",
        [guestId],
      );
      return res.rows[0];
    });
    expect(guestRow.claimed_by).toBe(bob.id);
    expect(guestRow.claimed_version_no).toBe(1);

    // Verify same expected version (1) is still accepted on edit
    const editAck = await rpc<EditAck>(cAlice, "edit_expense", {
      p_expense_id: created.expenseId,
      p_expected_version_no: 1,
      p_occurred_on: "2026-09-01",
      p_title: "Edited After Claim",
      p_merchant_name: null,
      p_expense_type: "single_amount",
      p_total_cents: 3000,
      p_service_fee_bps: 0,
      p_fixed_fee_cents: 0,
      p_payload: {
        items: [],
        participants: [
          { kind: "user", userId: alice.id },
          { kind: "user", userId: bob.id },
        ],
        shares: [1500, 1500],
        payers: [{ participantIndex: 0, amountCents: 3000 }],
        itemAssignments: null,
      },
    });
    expect(editAck.versionNo).toBe(2);
  });

  it("claim on v2 leaves v1 guest-shaped; v3 persists resolved participants; v4 removal revokes rights", async () => {
    const [alice, bob] = await createTestUsers(2);
    const cAlice = authenticateAs(alice);
    const cBob = authenticateAs(bob);
    const { groupId } = await createGroup(alice, "Version Identity Group");

    // v1: created with guest
    const created = await createExpense(alice, {
      groupId,
      title: "Versioned Claim Test",
      totalCents: 2000,
      payload: {
        items: [],
        participants: [
          { kind: "user", userId: alice.id },
          { kind: "guest", guestId: null, displayName: "Guest v1" },
        ],
        shares: [1000, 1000],
        payers: [{ participantIndex: 0, amountCents: 2000 }],
        itemAssignments: null,
      },
    });

    const detail1 = await getExpenseDetail(cAlice, created.expenseId);
    const guestId = detail1.current.payload.participants[1].guestId!;

    // v2: edit title, keeping the exact guest participant
    await rpc<EditAck>(cAlice, "edit_expense", {
      p_expense_id: created.expenseId,
      p_expected_version_no: 1,
      p_occurred_on: "2026-09-01",
      p_title: "Versioned Claim Test v2",
      p_merchant_name: null,
      p_expense_type: "single_amount",
      p_total_cents: 2000,
      p_service_fee_bps: 0,
      p_fixed_fee_cents: 0,
      p_payload: {
        items: [],
        participants: [
          { kind: "user", userId: alice.id },
          { kind: "guest", guestId, displayName: "Guest v1" },
        ],
        shares: [1000, 1000],
        payers: [{ participantIndex: 0, amountCents: 2000 }],
        itemAssignments: null,
      },
    });

    // Bob claims guest while current version is v2 -> claimed_version_no = 2
    const issued = await rpc<IssuedToken>(cAlice, "create_guest_claim_token", {
      p_guest_id: guestId,
    });
    await rpc<ClaimAck>(cBob, "claim_guest", { p_token: issued.token });

    // Effective identity check via get_expense RPC:
    // v1 is still guest-shaped!
    // v2 is user-shaped (Bob)!
    const detailAfterClaim = await getExpenseDetail(cAlice, created.expenseId);
    const v1 = detailAfterClaim.versions.find((v) => v.versionNo === 1)!;
    const v2 = detailAfterClaim.versions.find((v) => v.versionNo === 2)!;
    expect(v1).toBeDefined();
    expect(v2).toBeDefined();
    expect(v1.payload.participants[1].kind).toBe("guest");
    expect(v1.payload.participants[1].guestId).toBe(guestId);

    expect(v2.payload.participants[1].kind).toBe("user");
    expect(v2.payload.participants[1].userId).toBe(bob.id);

    // v3 edit by Bob: allowed because Bob is current participant on v2!
    // This edit creates v3 where Bob is explicitly persisted as user in the payload.
    const edit3 = await rpc<EditAck>(cBob, "edit_expense", {
      p_expense_id: created.expenseId,
      p_expected_version_no: 2,
      p_occurred_on: "2026-09-01",
      p_title: "Edited By Claimant v3",
      p_merchant_name: null,
      p_expense_type: "single_amount",
      p_total_cents: 2000,
      p_service_fee_bps: 0,
      p_fixed_fee_cents: 0,
      p_payload: {
        items: [],
        participants: [
          { kind: "user", userId: alice.id },
          { kind: "user", userId: bob.id },
        ],
        shares: [1000, 1000],
        payers: [{ participantIndex: 0, amountCents: 2000 }],
        itemAssignments: null,
      },
    });
    expect(edit3.versionNo).toBe(3);

    // v4 edit by Alice: removes Bob from participants
    const edit4 = await rpc<EditAck>(cAlice, "edit_expense", {
      p_expense_id: created.expenseId,
      p_expected_version_no: 3,
      p_occurred_on: "2026-09-01",
      p_title: "Removed Claimant v4",
      p_merchant_name: null,
      p_expense_type: "single_amount",
      p_total_cents: 2000,
      p_service_fee_bps: 0,
      p_fixed_fee_cents: 0,
      p_payload: {
        items: [],
        participants: [
          { kind: "user", userId: alice.id },
        ],
        shares: [2000],
        payers: [{ participantIndex: 0, amountCents: 2000 }],
        itemAssignments: null,
      },
    });
    expect(edit4.versionNo).toBe(4);

    // Now Bob is no longer in v4 participants -> edit/delete fail with not_expense_party
    const bobEditErr = await expectRpcError(
      cBob.rpc("edit_expense", {
        p_expense_id: created.expenseId,
        p_expected_version_no: 4,
        p_occurred_on: "2026-09-01",
        p_title: "Unauthorized Edit v5",
        p_merchant_name: "",
        p_expense_type: "single_amount",
        p_total_cents: 2000,
        p_service_fee_bps: 0,
        p_fixed_fee_cents: 0,
        p_payload: {
          items: [],
          participants: [{ kind: "user", userId: alice.id }],
          shares: [2000],
          payers: [{ participantIndex: 0, amountCents: 2000 }],
          itemAssignments: null,
        },
      }),
    );
    expect(bobEditErr).toBe("not_expense_party");

    const bobDeleteErr = await expectRpcError(
      cBob.rpc("delete_expense", { p_expense_id: created.expenseId }),
    );
    expect(bobDeleteErr).toBe("not_expense_party");
  });
});

const claimPreview: GuestClaimPreview = { v: 1, displayName: "Convidada", expenseTitle: "Almoço", shareCents: 800 };

async function resolveLedgerClaim(token: string) {
  return actorRpcValue(await anonymousVisitor().rpc("resolve_ledger_guest_claim", { p_token: token }), decodeLedgerClaimCapability);
}

async function ledgerTokenRow(guestId: string) {
  const { rows } = await withPg((pg) => pg.query<{ token_digest: Buffer; generation: number; expires_at: Date }>(
    "SELECT token_digest, generation, expires_at FROM guest_credentials.ledger_claim_tokens WHERE guest_id = $1", [guestId],
  ));
  return rows;
}

async function guestOnBill(owner: E2eeActor, groupId: string, userIds: readonly string[]) {
  const guestId = crypto.randomUUID();
  const expense = lunchExpenseWithGuest({ groupId, payerId: owner.userId, guestId });
  const totalCents = 800 * (userIds.length + 1);
  const users = equalSplitPayload([...userIds], totalCents - 800);
  expense.header.totalCents = totalCents;
  expense.payload = {
    ...users, participants: [...users.participants, { kind: "guest", guestId, displayName: "Convidada" }],
    shares: [...users.shares, 800], payers: [{ participantIndex: 0, amountCents: totalCents }],
  };
  await owner.createExpense(expense);
  return { guestId, expense, issue: { groupId, guestId, versionNo: 1, epoch: 1, preview: claimPreview } };
}

describe.skipIf(!isIntegrationTestReady)("encrypted ledger guest links", () => {
  it("issues a week-long capability from any accepted member for the guest id the signed bill carries", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [owner, member] = await Promise.all([ana, bruno].map(createE2eeActor));
    const { guestId, issue } = await guestOnBill(owner, groupId, [ana.id]);
    expect((await expectActorsAgree([owner, member], groupId)).balances).toEqual([
      { kind: "user", participantId: ana.id, netCents: 800 }, { kind: "guest", participantId: guestId, netCents: -800 },
    ]);

    const issued = await (await prepareActorClaim(member, issue)).send();
    expect(issued.token).toMatch(/^gst1_[A-Za-z0-9_-]{43}$/);
    const ttl = Date.parse(issued.expiresAt) - Date.now();
    expect(ttl).toBeGreaterThan(6 * 24 * 60 * 60 * 1000);
    expect(ttl).toBeLessThanOrEqual(7 * 24 * 60 * 60 * 1000);
    expect((await member.client.rpc("revoke_ledger_guest_claim", { p_guest_id: guestId })).error).toBeNull();
    const reissued = await (await prepareActorClaim(member, issue)).send();
    expect(await resolveLedgerClaim(reissued.token)).toMatchObject({ status: "ready", guestId });
    expect((await ledgerTokenRow(guestId)).map(({ generation }) => generation)).toEqual([2]);
  });

  it("treats an empty or blank token as unknown", async () => {
    const [ana] = await createTestUsers(1);
    const claimant = await createE2eeActor(ana);
    for (const token of ["", "   "]) {
      expect(await resolveLedgerClaim(token)).toEqual({ status: "not_found" });
      expect(await expectRpcError(claimant.client.rpc("redeem_ledger_guest_claim", { p_token: token }))).toBe("invalid_token");
    }
  });

  it("keeps the signed bytes and version while the claim lands, and the claimer bootstraps into the group", async () => {
    const [ana, bob] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const [owner, claimant] = await Promise.all([ana, bob].map(createE2eeActor));
    const { guestId, expense, issue } = await guestOnBill(owner, groupId, [ana.id]);
    const stored = () => withPg(async (pg) => (await pg.query(
      `SELECT v.money_ct, v.content_ct, v.signature, v.version_hash, v.participant_user_ids, v.guest_ids, e.current_version_no
       FROM public.ledger_expense_versions v JOIN public.ledger_expenses e ON e.id = v.expense_id WHERE v.expense_id = $1`,
      [expense.expenseId],
    )).rows);
    const before = await stored();

    const ack = await claimant.claimGuest(await (await prepareActorClaim(owner, issue)).send());
    expect(await stored()).toEqual(before);
    const { rows: [claim] } = await withPg((pg) => pg.query<{ claimed_by: string; claimed_seq: string }>(
      "SELECT claimed_by, claimed_seq::text FROM public.ledger_guests WHERE id = $1", [guestId],
    ));
    expect(claim).toEqual({ claimed_by: bob.id, claimed_seq: String(ack.ledgerVersion) });
    const bootstrap = actorRpcValue(await claimant.client.rpc("bootstrap_ledger"), decodeLedgerBootstrap);
    expect(bootstrap.groups.map(({ group }) => group.id)).toContain(groupId);
    expect((await owner.editExpense({ ...expense, expectedVersionNo: 1 })).versionNo).toBe(2);
  });

  it.each([false, true])("leaves the signed bill and the guest's claim to the fold when an invitee declines (claimed first: %s)", async (claimedFirst) => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [], invited: [bruno] });
    const [owner, claimant] = await Promise.all([ana, carla].map(createE2eeActor));
    const { guestId, expense, issue } = await guestOnBill(owner, groupId, [ana.id, bruno.id]);
    const before = await owner.history(expense.expenseId);
    const early = await (await prepareActorClaim(owner, issue)).send();
    if (claimedFirst) await claimant.claimGuest(early);
    expect((await authenticateAs(bruno).rpc("decline_invitation", { p_group_id: groupId })).error).toBeNull();
    if (!claimedFirst) {
      expect(await expectRpcError(claimant.client.rpc("redeem_ledger_guest_claim", { p_token: early.token }))).toBe("invalid_token");
      await owner.rotate(groupId);
      await claimant.claimGuest(await (await prepareActorClaim(owner, { ...issue, epoch: 2 })).send());
    }

    expect(await owner.history(expense.expenseId)).toEqual(before);
    const projection = await expectActorsAgree([owner, claimant], groupId);
    expect(projection.balances).toEqual(expect.arrayContaining([
      { kind: "user", participantId: ana.id, netCents: 1_600 },
      { kind: "user", participantId: bruno.id, netCents: -800 },
      { kind: "user", participantId: carla.id, netCents: -800 },
    ]));
    expect((await claimant.sync(groupId)).guestClaims.get(guestId)).toBe(carla.id);
  });

  it("refuses an excluded claimant without touching the capability, then admits another account", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [owner, excluded, claimant] = await Promise.all([ana, bruno, carla].map(createE2eeActor));
    expect((await owner.client.rpc("remove_member", { p_group_id: groupId, p_user_id: bruno.id })).error).toBeNull();
    const epoch = await owner.rotate(groupId);
    const { guestId, issue } = await guestOnBill(owner, groupId, [ana.id]);
    const { token } = await (await prepareActorClaim(owner, { ...issue, epoch })).send();
    const credential = await ledgerTokenRow(guestId);

    expect(await expectRpcError(excluded.client.rpc("redeem_ledger_guest_claim", { p_token: token }))).toBe("member_excluded");
    expect(await ledgerTokenRow(guestId)).toEqual(credential);
    const { rows } = await withPg((pg) => pg.query(
      `SELECT (SELECT claimed_by FROM public.ledger_guests WHERE id = $1) AS claimed_by,
        EXISTS (SELECT 1 FROM public.group_members WHERE group_id = $2 AND user_id = $3) AS member`,
      [guestId, groupId, bruno.id],
    ));
    expect(rows).toEqual([{ claimed_by: null, member: false }]);
    const ack = actorRpcValue(await claimant.client.rpc("redeem_ledger_guest_claim", { p_token: token }), decodeMutationAck);
    expect(ack.groupId).toBe(groupId);
  });

  it("lets the other DM partner claim a DM guest", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const [owner, partner] = await Promise.all([ana, bruno].map(createE2eeActor));
    const { groupId } = actorRpcValue(await owner.client.rpc("get_or_create_dm", await dmArgs(ana, bruno.id)), decodeMutationAck);
    const { guestId, issue } = await guestOnBill(owner, groupId, [ana.id]);
    await partner.claimGuest(await (await prepareActorClaim(owner, issue)).send());
    expect((await partner.sync(groupId)).guestClaims.get(guestId)).toBe(bruno.id);
  });

  it("keeps each ledger guest's claim tuple whole", async () => {
    const [ana] = await createTestUsers(1);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const { guestId } = await guestOnBill(await createE2eeActor(ana), groupId, [ana.id]);
    const update = (set: string, params: unknown[]) => withPg((pg) => pg.query(
      `UPDATE public.ledger_guests SET ${set} WHERE id = $1`, [guestId, ...params],
    ));
    await expect(update("claimed_by = $2, claimed_at = NULL, claimed_seq = NULL", [ana.id])).rejects.toThrow(/ledger_guests_claim_(seq_)?state/);
    await expect(update("claimed_by = $2, claimed_at = now(), claimed_seq = NULL", [ana.id])).rejects.toThrow(/ledger_guests_claim_seq_state/);
    await expect(update("claimed_by = NULL, claimed_at = NULL, claimed_seq = 1", [])).rejects.toThrow(/ledger_guests_claim_(seq_)?state/);
    await update("claimed_by = $2, claimed_at = now(), claimed_seq = 1000000", [ana.id]);
    await update("claimed_by = NULL, claimed_at = NULL, claimed_seq = NULL", []);
  });
});
