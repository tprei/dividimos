import { beforeAll, describe, expect, it } from "vitest";
import * as z from "zod/mini";
import { WireString } from "../src/shared/kernel/wire";
import type { E2eeActor } from "../src/test/e2ee-actor";
import { ensureTroupe, type Troupe } from "./bots";

const LedgerPage = z.object({ facts: z.array(z.looseObject({ kind: WireString })) });
const Portfolio = z.object({
  groups: z.array(z.object({ groupId: WireString, ledger: z.nullable(LedgerPage) })),
});

type Page = z.output<typeof LedgerPage>;

let troupe: Troupe;
let ana: E2eeActor;

function settlements(pages: readonly Page[]) {
  return pages.flatMap(({ facts }) => facts.filter(({ kind }) => kind === "settlement"));
}

beforeAll(async () => {
  troupe = await ensureTroupe();
  ana = await troupe.actorFor(troupe.bots[0].id);
});

describe("ledger reads of the app", () => {
  it("answers every group at once, with the bill of each payment", async () => {
    const { data, error } = await ana.client.rpc("get_ledger_portfolio_since", {
      p_known: [], p_fact_limit: 100, p_chat_version: 1, p_fact_version: 2,
    });
    expect(error).toBeNull();

    const { groups } = Portfolio.parse(data);
    expect(groups.map(({ groupId }) => groupId)).toContain(troupe.groupId);
    const payments = settlements(groups.flatMap(({ ledger }) => (ledger === null ? [] : [ledger])));
    expect(payments.length).toBeGreaterThan(0);
    expect(payments.filter((payment) => !("bill" in payment))).toEqual([]);
  });

  it("answers one group, with the bill of each payment", async () => {
    const { data, error } = await ana.client.rpc("get_ledger_since", {
      p_group_id: troupe.groupId, p_after_seq: 0, p_limit: 500, p_fact_version: 2,
    });
    expect(error).toBeNull();

    const payments = settlements([LedgerPage.parse(data)]);
    expect(payments.length).toBeGreaterThan(0);
    expect(payments.filter((payment) => !("bill" in payment))).toEqual([]);
  });
});
