import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAcceptedGroupBySql } from "@/test/e2ee-actor-fixtures";
import { hex, rpcErrorCode, rpcOk } from "@/test/e2ee-rpc-test-support";
import { authenticateAs, withPg, type TestUser } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { anonymousClient, setupLedgerFactUsers } from "@/test/rpc-ledger-facts-test-support";
import {
  settlementArgs,
  type SettlementResult,
} from "@/test/rpc-ledger-settlement-test-support";

type Fact = { kind: string; settlementId?: string; bill?: { ct: string; signature: string } | null };
type LedgerPage = { facts: Fact[] };
type Portfolio = { groups: { groupId: string; ledger: LedgerPage }[] };

const BASE_SETTLEMENT_KEYS = [
  "allowOverpay",
  "authorGeneration",
  "authorId",
  "createdAt",
  "epoch",
  "fromId",
  "fromKind",
  "groupId",
  "kind",
  "moneyCt",
  "operationId",
  "schemaVersion",
  "seq",
  "settlementId",
  "signature",
  "toUserId",
];

function ledgerArgs(groupId: string): Record<string, unknown> {
  return { p_group_id: groupId, p_after_seq: 0, p_limit: 100 };
}

function portfolioArgs(groupId: string): Record<string, unknown> {
  return {
    p_known: [{ groupId, afterSeq: 0, digest: null }],
    p_fact_limit: 100,
    p_chat_version: 1,
  };
}

function settlementsOf(page: LedgerPage): Fact[] {
  return page.facts.filter((fact) => fact.kind === "settlement");
}

async function storedLink(settlementId: string) {
  return withPg(async (db) =>
    (
      await db.query<{ bill_ct: string | null; bill_signature: string | null }>(
        "select bill_ct::text, bill_signature::text from public.ledger_settlements where id = $1",
        [settlementId],
      )
    ).rows[0],
  );
}

describe.skipIf(!isIntegrationTestReady)("settlement bill link", () => {
  let alice: TestUser;
  let bruno: TestUser;
  let dora: TestUser;
  let aliceClient: SupabaseClient;
  let brunoClient: SupabaseClient;

  beforeAll(async () => {
    ({ alice, bruno, dora, aliceClient, brunoClient } = await setupLedgerFactUsers());
  });

  const newGroup = () => createAcceptedGroupBySql(alice, [bruno]);

  const unlinkedArgs = (groupId: string) =>
    settlementArgs(groupId, { fromId: bruno.id, toUserId: alice.id });

  const linkedArgs = (groupId: string) => ({
    ...unlinkedArgs(groupId),
    p_bill_ct: hex(86),
    p_bill_signature: hex(64),
  });

  async function setupPayments() {
    const groupId = await newGroup();
    const unlinked = unlinkedArgs(groupId);
    const linked = linkedArgs(groupId);
    await rpcOk<SettlementResult>(brunoClient, "append_settlement", unlinked);
    await rpcOk<SettlementResult>(brunoClient, "append_settlement", linked);
    return { groupId, unlinked, linked };
  }

  it("picks the append signature by the link arguments and stores what was sent", async () => {
    const groupId = await newGroup();
    const unlinked = unlinkedArgs(groupId);
    const linked = linkedArgs(groupId);

    const first = await rpcOk<SettlementResult>(brunoClient, "append_settlement", unlinked);
    const second = await rpcOk<SettlementResult>(brunoClient, "append_settlement", linked);

    expect(first).toEqual({
      settlementId: unlinked.p_settlement_id,
      ledgerVersion: expect.any(Number),
      eventId: expect.any(Number),
    });
    expect(second).toEqual({
      settlementId: linked.p_settlement_id,
      ledgerVersion: expect.any(Number),
      eventId: expect.any(Number),
    });
    expect(await storedLink(unlinked.p_settlement_id)).toEqual({ bill_ct: null, bill_signature: null });
    expect(await storedLink(linked.p_settlement_id)).toEqual({
      bill_ct: linked.p_bill_ct,
      bill_signature: linked.p_bill_signature,
    });
  });

  it("keeps the settlement shape for the old read and for fact version 1", async () => {
    const { groupId } = await setupPayments();

    const old = await rpcOk<LedgerPage>(aliceClient, "get_ledger_since", ledgerArgs(groupId));
    const versioned = await rpcOk<LedgerPage>(aliceClient, "get_ledger_since", {
      ...ledgerArgs(groupId),
      p_fact_version: 1,
    });

    for (const page of [old, versioned]) {
      expect(settlementsOf(page).map((fact) => Object.keys(fact).sort())).toEqual([
        BASE_SETTLEMENT_KEYS,
        BASE_SETTLEMENT_KEYS,
      ]);
    }
  });

  it("adds the sealed link to every settlement for fact version 2", async () => {
    const { groupId, unlinked, linked } = await setupPayments();

    const page = await rpcOk<LedgerPage>(aliceClient, "get_ledger_since", {
      ...ledgerArgs(groupId),
      p_fact_version: 2,
    });

    expect(settlementsOf(page)).toEqual([
      expect.objectContaining({ settlementId: unlinked.p_settlement_id, bill: null }),
      expect.objectContaining({
        settlementId: linked.p_settlement_id,
        bill: { ct: linked.p_bill_ct, signature: linked.p_bill_signature },
      }),
    ]);
  });

  it("adds the link to the portfolio read only when fact version 2 is asked", async () => {
    const { groupId, linked } = await setupPayments();
    const old = await rpcOk<Portfolio>(aliceClient, "get_ledger_portfolio_since", portfolioArgs(groupId));
    const versioned = await rpcOk<Portfolio>(aliceClient, "get_ledger_portfolio_since", {
      ...portfolioArgs(groupId),
      p_fact_version: 2,
    });

    const [oldFacts, versionedFacts] = [old, versioned].map((portfolio) =>
      portfolio.groups
        .filter((group) => group.groupId === groupId)
        .flatMap((group) => settlementsOf(group.ledger)),
    );
    expect(oldFacts.map((fact) => "bill" in fact)).toEqual([false, false]);
    expect(versionedFacts.map((fact) => fact.bill)).toEqual([
      null,
      { ct: linked.p_bill_ct, signature: linked.p_bill_signature },
    ]);
  });

  it("refuses half a link and wrong sizes", async () => {
    const groupId = await newGroup();
    const refused = [
      { p_bill_ct: null },
      { p_bill_signature: null },
      { p_bill_ct: hex(257) },
      { p_bill_signature: hex(63) },
    ];

    for (const override of refused) {
      expect(
        await rpcErrorCode(brunoClient, "append_settlement", { ...linkedArgs(groupId), ...override }),
      ).toBe("invalid_argument");
    }
  });

  it("accepts a link of 256 bytes", async () => {
    const groupId = await newGroup();
    const args = { ...linkedArgs(groupId), p_bill_ct: hex(256) };

    await rpcOk<SettlementResult>(brunoClient, "append_settlement", args);

    expect((await storedLink(args.p_settlement_id)).bill_ct).toBe(args.p_bill_ct);
  });

  it("denies an outsider the linked append and the versioned read", async () => {
    const groupId = await newGroup();
    const outsider = authenticateAs(dora);

    expect(await rpcErrorCode(outsider, "append_settlement", linkedArgs(groupId))).toBe("not_a_member");
    expect(
      await rpcErrorCode(outsider, "get_ledger_since", { ...ledgerArgs(groupId), p_fact_version: 2 }),
    ).toBe("not_a_member");
  });

  it.each(["with another link", "without a link"])(
    "replays an operation %s and keeps the stored link",
    async (retry) => {
      const groupId = await newGroup();
      const original = linkedArgs(groupId);
      const first = await rpcOk<SettlementResult>(brunoClient, "append_settlement", original);
      const identity = {
        ...unlinkedArgs(groupId),
        p_operation_id: original.p_operation_id,
      };
      const again =
        retry === "with another link"
          ? { ...identity, p_bill_ct: hex(86), p_bill_signature: hex(64) }
          : identity;

      const replay = await rpcOk<SettlementResult>(brunoClient, "append_settlement", again);

      expect(replay).toEqual({
        settlementId: original.p_settlement_id,
        ledgerVersion: first.ledgerVersion,
        eventId: null,
      });
      expect(await storedLink(original.p_settlement_id)).toEqual({
        bill_ct: original.p_bill_ct,
        bill_signature: original.p_bill_signature,
      });
    },
  );

  it.each([3, null])("refuses fact version %s on both reads", async (version) => {
    const groupId = await newGroup();

    expect(
      await rpcErrorCode(aliceClient, "get_ledger_since", {
        ...ledgerArgs(groupId),
        p_fact_version: version,
      }),
    ).toBe("invalid_argument");
    expect(
      await rpcErrorCode(aliceClient, "get_ledger_portfolio_since", {
        ...portfolioArgs(groupId),
        p_fact_version: version,
      }),
    ).toBe("invalid_argument");
  });

  it("denies anonymous callers the new signatures", async () => {
    const groupId = await newGroup();
    const anonymous = anonymousClient();
    const calls = [
      anonymous.rpc("append_settlement", linkedArgs(groupId)),
      anonymous.rpc("get_ledger_since", { ...ledgerArgs(groupId), p_fact_version: 2 }),
      anonymous.rpc("get_ledger_portfolio_since", { ...portfolioArgs(groupId), p_fact_version: 2 }),
    ];

    for (const { error } of await Promise.all(calls)) {
      expect(error?.message).toMatch(/permission denied/i);
    }
  });
});
