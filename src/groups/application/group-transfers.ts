import type { BalanceRow, Transfer } from "@/ledger/domain/balances";
import { transfersFromBalances } from "@/ledger/domain/transfers";
import type { AppState } from "@/store/app-store";

interface TransfersCacheEntry {
  ledgerVersion: number;
  balances: BalanceRow[];
  transfers: Transfer[];
}

const transfersCache = new Map<string, TransfersCacheEntry>();

export function selectTransfers(state: AppState, groupId: string): Transfer[] {
  const snapshot = state.groups[groupId];
  if (!snapshot) return [];
  const cached = transfersCache.get(groupId);
  if (
    cached &&
    cached.ledgerVersion === snapshot.group.ledgerVersion &&
    cached.balances === snapshot.balances
  ) {
    return cached.transfers;
  }
  const transfers = transfersFromBalances(snapshot.balances);
  transfersCache.set(groupId, {
    ledgerVersion: snapshot.group.ledgerVersion,
    balances: snapshot.balances,
    transfers,
  });
  return transfers;
}
