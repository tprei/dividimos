import "fake-indexeddb/auto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ValidationResult } from "@/shared/kernel/result";
import type { ExpenseFact } from "@/test/ledger-model";
import { rememberContactKey } from "@/keys/application/trusted-keys";
import { notify } from "@/notifications/application/announce-event";
import type * as MutationOutcome from "@/notifications/application/announce-event";
import { createExpenseWithGroup, type FirstExpenseDraft } from "@/expenses/application/create-expense-with-group";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { lunchExpense } from "@/test/e2ee-actor-fixtures";
import { browserSession, enterBrowserAs } from "@/test/e2ee-browser";
import {
  acceptInvitation,
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { Database } from "@/shared/backend/database";
import type { ActiveAccountKey } from "@/people/domain/account-key";
import type { WireIssue } from "@/shared/kernel/wire";
import { currentSession, startNewSession } from "@/shared/backend/session";

type FunctionName = keyof Database["public"]["Functions"];

const browser = vi.hoisted(
  (): {
    client: SupabaseClient<Database> | null;
    lose: { name: string; afterServer: boolean } | null;
  } => ({ client: null, lose: null }),
);

vi.mock("@/shared/backend/rpc", async () => {
  // A mock factory runs before this file's own imports are bound.
  const { actorRpcValue: rpcValue, actorRpcVoid } = await import("@/test/e2ee-actor-rpc");
  const { RequestError } = await import("@/shared/kernel/request-error");
  const signedIn = (): SupabaseClient<Database> => {
    if (browser.client === null) throw new Error("the browser has no session");
    return browser.client;
  };
  const send = async (name: FunctionName, args: unknown) => {
    const lost = browser.lose?.name === name ? browser.lose : null;
    if (lost !== null) browser.lose = null;
    if (lost !== null && !lost.afterServer) throw new RequestError("network");
    const result = await signedIn().rpc(name, args as never);
    if (lost !== null) throw new RequestError("network");
    return result;
  };
  return {
    getSupabase: signedIn,
    rpc: async <T>(name: FunctionName, args: unknown, decode: (raw: unknown) => ValidationResult<T, WireIssue>) =>
      rpcValue(await send(name, args), decode),
    rpcVoid: async (name: FunctionName, args: unknown) => actorRpcVoid(await send(name, args)),
  };
});

vi.mock("@/notifications/application/announce-event", async (importOriginal) => ({
  ...(await importOriginal<typeof MutationOutcome>()),
  notify: vi.fn(),
}));

async function signIn(user: TestUser): Promise<void> {
  const actor = await createE2eeActor(user);
  startNewSession();
  browser.client = await browserSession(user);
  browser.lose = null;
  await enterBrowserAs(actor);
}

/** What the handle lookup route hands the browser for a new contact: their active public key. */
async function lookUp(user: TestUser): Promise<void> {
  const { rows } = await withPg((db) =>
    db.query<ActiveAccountKey>(
      `SELECT generation, '\\x' || encode(identity_public_key, 'hex') AS "identityPublicKey",
            '\\x' || encode(encryption_public_key, 'hex') AS "encryptionPublicKey",
            CASE WHEN endorsement IS NULL THEN NULL ELSE '\\x' || encode(endorsement, 'hex') END AS endorsement
       FROM public.account_keys WHERE user_id = $1 AND superseded_at IS NULL`,
      [user.id],
    ),
  );
  rememberContactKey(user.id, rows[0] ?? null, currentSession());
}

function draftFor(owner: TestUser, invitees: TestUser[]): FirstExpenseDraft {
  return {
    groupId: crypto.randomUUID(),
    clientId: crypto.randomUUID(),
    ownerId: owner.id,
    groupName: "Viagem",
    memberIds: invitees.map(({ id }) => id),
  };
}

function bill(draft: FirstExpenseDraft, userIds: string[]) {
  const { header, payload } = lunchExpense(draft.groupId, userIds);
  return { draft, header, payload };
}

async function stored(
  draft: FirstExpenseDraft,
): Promise<{ groups: number; epochs: number[]; versions: number[]; events: string[] }> {
  return withPg(async (db) => {
    const groups = await db.query<{ count: number }>("SELECT count(*)::int AS count FROM public.groups WHERE id = $1", [
      draft.groupId,
    ]);
    const epochs = await db.query<{ epoch: number }>(
      "SELECT epoch FROM public.group_epochs WHERE group_id = $1 ORDER BY epoch",
      [draft.groupId],
    );
    const versions = await db.query<{ version_no: number }>(
      "SELECT version_no FROM public.ledger_expense_versions WHERE expense_id = $1 ORDER BY version_no",
      [draft.clientId],
    );
    const events = await db.query<{ kind: string }>(
      "SELECT kind::text FROM public.group_events WHERE group_id = $1 ORDER BY id",
      [draft.groupId],
    );
    return {
      groups: groups.rows[0]?.count ?? 0,
      epochs: epochs.rows.map(({ epoch }) => epoch),
      versions: versions.rows.map(({ version_no }) => version_no),
      events: events.rows.map(({ kind }) => kind),
    };
  });
}

function lunchFact(draft: FirstExpenseDraft, owner: TestUser, invitee: TestUser): ExpenseFact {
  return {
    kind: "expense",
    expenseId: draft.clientId,
    clientId: draft.clientId,
    status: "active",
    versionNo: 1,
    rows: [
      { participantId: owner.id, paidCents: 1600, shareCents: 800 },
      { participantId: invitee.id, paidCents: 0, shareCents: 800 },
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe.skipIf(!isIntegrationTestReady)("first expense of a new group", () => {
  it("recovers lost answers into one keyed group, one epoch and one expense under the draft ids", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    await signIn(ana);
    await lookUp(bruno);
    const draft = draftFor(ana, [bruno]);
    const save = () => createExpenseWithGroup(bill(draft, [ana.id, bruno.id]));

    browser.lose = { name: "create_group", afterServer: false };
    await expect(save()).rejects.toMatchObject({ code: "network" });
    expect(await stored(draft)).toEqual({ groups: 0, epochs: [], versions: [], events: [] });
    browser.lose = { name: "create_group", afterServer: true };
    await expect(save()).rejects.toMatchObject({ code: "network" });
    browser.lose = { name: "append_expense_version", afterServer: true };
    await expect(save()).rejects.toMatchObject({ code: "group_created_expense_failed", cause: { code: "network" } });
    const saved = await save();

    expect(saved).toMatchObject({ groupId: draft.groupId, expenseId: draft.clientId, versionNo: 1, eventId: null });
    expect(await stored(draft)).toEqual({
      groups: 1,
      epochs: [1],
      versions: [1],
      events: ["member_invited", "expense_created"],
    });
    expect(
      vi
        .mocked(notify)
        .mock.calls.flat()
        .filter((eventId) => eventId !== null),
    ).toEqual([]);
    await acceptInvitation(bruno, draft.groupId);
    await expectActorsAgree([anaActor, brunoActor], draft.groupId, [lunchFact(draft, ana, bruno)]);
  });

  it("stores one group and expense for concurrent saves and keeps a group whose first expense failed", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    await signIn(ana);
    await lookUp(bruno);
    const twice = draftFor(ana, [bruno]);
    const [first, second] = await Promise.all(
      [0, 1].map(() => createExpenseWithGroup(bill(twice, [ana.id, bruno.id]))),
    );

    expect(first).toMatchObject({ expenseId: twice.clientId, ledgerVersion: second.ledgerVersion });
    expect([first.eventId, second.eventId].filter((eventId) => eventId !== null)).toHaveLength(1);
    expect(await stored(twice)).toEqual({
      groups: 1,
      epochs: [1],
      versions: [1],
      events: ["member_invited", "expense_created"],
    });

    const failed = draftFor(ana, [bruno]);
    browser.lose = { name: "append_expense_version", afterServer: false };
    await expect(createExpenseWithGroup(bill(failed, [ana.id, bruno.id]))).rejects.toMatchObject({
      code: "group_created_expense_failed",
    });
    expect(await stored(failed)).toEqual({ groups: 1, epochs: [1], versions: [], events: ["member_invited"] });
    vi.mocked(notify).mockClear();
    const retried = await createExpenseWithGroup(bill(failed, [ana.id, bruno.id]));

    expect(vi.mocked(notify).mock.calls).toEqual([
      [retried.eventId, { groupId: failed.groupId, kind: "expense_created" }],
    ]);
    expect(await stored(failed)).toEqual({
      groups: 1,
      epochs: [1],
      versions: [1],
      events: ["member_invited", "expense_created"],
    });
    await acceptInvitation(bruno, failed.groupId);
    await expectActorsAgree([anaActor, brunoActor], failed.groupId, [lunchFact(failed, ana, bruno)]);
  });

  it("rejects a short share sum and an oversized member list before leaving a group or expense", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const owner = await createE2eeActor(ana);
    await createE2eeActor(bruno);
    await signIn(ana);
    await lookUp(bruno);

    const badShares = bill(draftFor(ana, [bruno]), [ana.id, bruno.id]);
    badShares.payload.shares = [800, 799];
    await expect(createExpenseWithGroup(badShares)).rejects.toMatchObject({
      code: "invalid_payload",
      cause: { path: ["shares"] },
    });
    const tooMany = bill(draftFor(ana, [bruno]), [ana.id, bruno.id]);
    tooMany.draft.memberIds.push(...Array.from({ length: 50 }, () => crypto.randomUUID()));
    await expect(createExpenseWithGroup(tooMany)).rejects.toMatchObject({ code: "invalid_argument" });
    for (const { draft } of [badShares, tooMany]) {
      expect(await stored(draft)).toEqual({ groups: 0, epochs: [], versions: [], events: [] });
      await expect(owner.history(draft.clientId)).rejects.toMatchObject({ code: "not_a_member" });
    }
  });

  it("creates nothing for a refused draft, a blocked invitee or another account's draft", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    await Promise.all([createE2eeActor(bruno), createE2eeActor(carla)]);
    await signIn(ana);
    await Promise.all([lookUp(bruno), lookUp(carla)]);
    const outside = draftFor(ana, [bruno]);
    await expect(createExpenseWithGroup(bill(outside, [ana.id, carla.id]))).rejects.toMatchObject({
      code: "participant_not_member",
    });
    expect((await authenticateAs(carla).rpc("block_user", { p_user_id: ana.id })).error).toBeNull();
    const blocked = draftFor(ana, [carla]);
    await expect(createExpenseWithGroup(bill(blocked, [ana.id, carla.id]))).rejects.toMatchObject({
      code: "member_excluded",
    });
    for (const refused of [outside, blocked]) {
      expect(await stored(refused)).toEqual({ groups: 0, epochs: [], versions: [], events: [] });
    }

    const mine = draftFor(ana, [bruno]);
    await createExpenseWithGroup(bill(mine, [ana.id, bruno.id]));
    await signIn(bruno);
    await lookUp(ana);
    await expect(createExpenseWithGroup(bill(mine, [ana.id, bruno.id]))).rejects.toMatchObject({
      code: "invalid_argument",
    });
    const taken = { ...mine, ownerId: bruno.id, memberIds: [ana.id] };
    await expect(createExpenseWithGroup(bill(taken, [bruno.id, ana.id]))).rejects.toMatchObject({
      code: "invalid_argument",
    });
    expect(await stored(mine)).toEqual({
      groups: 1,
      epochs: [1],
      versions: [1],
      events: ["member_invited", "expense_created"],
    });
  });
});
