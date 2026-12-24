import { settlementsOf } from "@/lib/ledger/facts/projection";
import { settlementReadKey, useAppStore } from "@/stores/app-store";
import type { Settlement } from "@/ledger/domain/settlement-record";
import { getAuthGeneration, rpc } from "./client";
import { LedgerError } from "./errors";
import { completeLedger } from "./ledger-read-context";
import { decodeLedgerSettlementGroup } from "./ledger-wire";
import { beginRead, coalescedRead, trackedRead } from "./read-attempt";
import { evictDeniedSettlement } from "./read-publish";

async function readLedgerSettlement(settlementId: string, groupId: string | undefined): Promise<Settlement> {
  const scope = groupId
    ?? (await rpc("get_ledger_settlement_group", { p_settlement_id: settlementId }, decodeLedgerSettlementGroup)).groupId;
  const settlement = settlementsOf(await completeLedger(scope)).find(({ id }) => id === settlementId);
  if (settlement === undefined) throw new LedgerError("settlement_not_found");
  return settlement;
}

/** Reads a payment, voided or not, from its group's fold; the locator only runs without a known group. */
export function refreshLedgerSettlement(settlementId: string, groupId?: string): Promise<void> {
  const key = settlementReadKey(settlementId);
  return coalescedRead(key, async () => {
    const attempt = beginRead(key);
    try {
      await trackedRead(
        key,
        attempt,
        () => readLedgerSettlement(settlementId, groupId),
        (settlement) => useAppStore.getState().applySettlementDetail(settlement),
      );
    } catch (error) {
      if (getAuthGeneration() === attempt.authGeneration) evictDeniedSettlement(settlementId, error);
      throw error;
    }
  });
}
