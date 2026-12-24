import { settlementsOf } from "@/ledger/domain/ledger-views";
import { useAppStore } from "@/store/app-store";
import { settlementReadKey } from "@/store/read-keys";
import type { Settlement } from "@/ledger/domain/settlement-record";
import { rpc } from "@/shared/backend/rpc";
import { getAuthGeneration } from "@/shared/backend/session";
import { LedgerError } from "@/shared/kernel/request-error";
import { completeLedger } from "@/ledger/application/ready-ledger";
import type { PublishedGroupRead } from "@/groups/application/group-read-connections";
import { decodeLedgerSettlementGroup } from "@/ledger/infrastructure/ledger-wire";
import { beginRead, coalescedRead, trackedRead } from "@/store/read-status";

async function readLedgerSettlement(settlementId: string, groupId: string | undefined): Promise<Settlement> {
  const scope = groupId
    ?? (await rpc("get_ledger_settlement_group", { p_settlement_id: settlementId }, decodeLedgerSettlementGroup)).groupId;
  const settlement = settlementsOf(await completeLedger(scope)).find(({ id }) => id === settlementId);
  if (settlement === undefined) throw new LedgerError("settlement_not_found");
  return settlement;
}

/** Reads a payment, voided or not, from its group's fold; the locator only runs without a known group. */
export function refreshSettlement(settlementId: string, groupId?: string): Promise<void> {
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

/** Reads each open payment again when a published fold shows another status for it. */
export function refreshStaleSettlements({ groupId, state }: PublishedGroupRead): void {
  const open = Object.values(useAppStore.getState().settlementDetails).filter((detail) => detail.groupId === groupId);
  if (open.length === 0) return;
  const statuses = new Map(settlementsOf(state).map(({ id, status }) => [id, status]));
  for (const { id, status } of open) {
    if (statuses.get(id) !== status) void refreshSettlement(id, groupId).catch(() => undefined);
  }
}

/**
 * A denial is a verdict about the record itself, so the cached copy must not
 * outlive it; other failures keep the cache behind a retry.
 */
export function evictDeniedSettlement(settlementId: string, error: unknown): void {
  if (!(error instanceof LedgerError)) return;
  if (error.code !== "not_a_member" && error.code !== "settlement_not_found") return;
  useAppStore.getState().patch((state) => {
    if (!(settlementId in state.settlementDetails)) return {};
    const settlementDetails = { ...state.settlementDetails };
    delete settlementDetails[settlementId];
    return { settlementDetails };
  });
}
