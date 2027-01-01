import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Database } from "@/shared/backend/database";
import { createKeyedGroup, lunchExpense, splitExpense } from "@/test/e2ee-actor-fixtures";
import { createE2eeActor, createTestUsers, expectRpcError, withPg } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

type Person = "ana" | "bruno" | "caio" | "guest";
type Step =
  | { version: Person[]; by: "ana" | "bruno" | "caio" }
  | { claimedBy: "ana" | "caio" }
  | { caio: "departed" | "accepted" };

/**
 * Plays the steps on one bill of Ana's. The server of this release refuses some of these versions, so Ana records each
 * one, and the real authors, claims and departures are written at their place in the history afterwards.
 */
async function groupAfter(steps: Step[]) {
  const [ana, bruno, caio] = await createTestUsers(3);
  const people = { ana, bruno, caio };
  const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, caio] });
  const actor = await createE2eeActor(ana);
  const expenseId = crypto.randomUUID();
  const guestId = crypto.randomUUID();
  const nextSeq = async () => (await actor.createExpense(lunchExpense(groupId, [ana.id, bruno.id]))).ledgerVersion;
  const history: [string, unknown[]][] = [];
  let versionNo = 0;

  for (const step of steps) {
    if ("version" in step) {
      const listed = step.version.map((who) =>
        who === "guest" ? { guestId, displayName: "Convidada" } : people[who].id,
      );
      const shares = listed.map(() => 800);
      const bill = { ...splitExpense(groupId, listed, shares), expenseId };
      if (versionNo === 0) await actor.createExpense(bill);
      else await actor.editExpense({ ...bill, expectedVersionNo: versionNo });
      versionNo += 1;
      history.push([
        "UPDATE public.ledger_expense_versions SET author_id = $3 WHERE expense_id = $1 AND version_no = $2",
        [expenseId, versionNo, people[step.by].id],
      ]);
    } else if ("claimedBy" in step) {
      history.push([
        "UPDATE public.ledger_guests SET claimed_by = $2, claimed_at = now(), claimed_seq = $3 WHERE id = $1",
        [guestId, people[step.claimedBy].id, await nextSeq()],
      ]);
    } else {
      history.push([
        "INSERT INTO public.ledger_membership_facts (group_id, seq, user_id, change) VALUES ($1, $2, $3, $4)",
        [groupId, await nextSeq(), caio.id, step.caio],
      ]);
    }
  }
  await withPg(async (pg) => {
    for (const [statement, values] of history) expect((await pg.query(statement, values)).rowCount).toBe(1);
  });
  return { client: actor.client, groupId };
}

async function readAs(client: SupabaseClient<Database>, groupId: string, version: number) {
  const { data, error } = await client.rpc("get_ledger_portfolio_since", {
    p_known: [{ groupId, afterSeq: 0, digest: null }],
    p_fact_limit: 100,
    p_chat_version: 1,
    p_fact_version: version,
  });
  expect(error).toBeNull();
  const since = client.rpc("get_ledger_since", {
    p_group_id: groupId,
    p_after_seq: 0,
    p_limit: 500,
    p_fact_version: version,
  });
  return { since, listed: (data as { groups: { groupId: string }[] }).groups.map((group) => group.groupId) };
}

const first: Step = { version: ["ana", "bruno", "guest"], by: "ana" };
const claimed: Step = { claimedBy: "caio" };

describe.skipIf(!isIntegrationTestReady)("a group whose guest somebody claimed", () => {
  it.each<[string, Step[]]>([
    ["nobody changed the bill since", [first, claimed]],
    ["its creator changed the bill", [first, claimed, { version: ["ana", "guest"], by: "ana" }]],
    ["a member it lists changed the bill", [first, claimed, { version: ["bruno", "guest"], by: "bruno" }]],
    ["an edit lists them by account", [first, claimed, { version: ["ana", "caio"], by: "ana" }]],
    [
      "they changed a bill that listed them by account",
      [first, claimed, { version: ["ana", "caio"], by: "ana" }, { version: ["ana", "bruno", "caio"], by: "caio" }],
    ],
    [
      "they left and came back before an edit listed them",
      [first, claimed, { caio: "departed" }, { caio: "accepted" }, { version: ["ana", "caio"], by: "ana" }],
    ],
    [
      "they left after an edit listed them",
      [first, claimed, { version: ["ana", "caio"], by: "ana" }, { caio: "departed" }],
    ],
    ["a refused edit of theirs is older than the claim", [first, { version: ["ana", "guest"], by: "caio" }, claimed]],
    [
      "the creator claimed a guest of their own bill and changed it",
      [
        first,
        { version: ["bruno", "guest"], by: "ana" },
        { claimedBy: "ana" },
        { version: ["bruno", "ana"], by: "ana" },
      ],
    ],
  ])("stays open to every app when %s", async (_, steps) => {
    const { client, groupId } = await groupAfter(steps);
    for (const version of [1, 2, 3]) {
      const { since, listed } = await readAs(client, groupId, version);
      expect((await since).error).toBeNull();
      expect(listed).toEqual([groupId]);
    }
  });

  it.each<[string, Step[]]>([
    ["they changed the bill", [first, claimed, { version: ["ana", "guest"], by: "caio" }]],
    [
      "they changed the bill, and its creator did after them",
      [first, claimed, { version: ["ana", "guest"], by: "caio" }, { version: ["ana", "caio"], by: "ana" }],
    ],
    [
      "an edit lists them by account after they left",
      [first, claimed, { caio: "departed" }, { version: ["ana", "caio"], by: "ana" }],
    ],
  ])("is closed to older apps when %s", async (_, steps) => {
    const { client, groupId } = await groupAfter(steps);
    for (const version of [1, 2]) {
      const { since, listed } = await readAs(client, groupId, version);
      expect(await expectRpcError(since)).toBe("unsupported_schema");
      expect(listed).toEqual([]);
    }
    const { since, listed } = await readAs(client, groupId, 3);
    expect((await since).error).toBeNull();
    expect(listed).toEqual([groupId]);
  });
});
