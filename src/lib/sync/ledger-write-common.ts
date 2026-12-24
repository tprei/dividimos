import type { ContentV1, DecryptedFact } from "@/lib/ledger/facts/types";
import type { FactInvalidReason, FactValidation } from "@/lib/ledger/facts/validate";
import { getAuthGeneration } from "@/shared/backend/session";
import { publishLedgerOverlay } from "@/lib/sync/encrypted-ledger-refresh";
import { LedgerError, type LedgerErrorCode } from "@/lib/sync/errors";
import { withCurrentEpoch } from "@/lib/sync/keyring-rotation";
import type { CachedGroupLedger } from "@/lib/sync/ledger-cache";
import { stageLedgerFact } from "@/lib/sync/ledger-optimistic";
import { syncGroupLedger } from "@/lib/sync/ledger-read";
import { useKeyStore } from "@/stores/key-store";

export async function freshState(groupId: string): Promise<CachedGroupLedger> {
  const ledger = await syncGroupLedger(groupId);
  if (ledger.blockedAtSeq !== null) throw new LedgerError("group_locked");
  return ledger;
}

export function assertConfirmed(reason: FactInvalidReason | null | undefined): void {
  if (reason === undefined) throw new LedgerError("invalid_wire", { cause: "Acknowledged fact is missing from the verified fold" });
  if (reason !== null) throw new LedgerError("fact_rejected", { cause: reason });
}

function showOverlay(groupId: string, auth: number): void {
  // The overlay only previews; the read after every write publishes what the server kept.
  publishLedgerOverlay(groupId, auth).catch(() => undefined);
}

/**
 * Shows the sealed fact over the confirmed fold while it is appended and
 * confirmed. A refused or unconfirmed fact leaves the store at once; a
 * confirmed one stays shown until the next read publishes the real fold.
 */
export async function appendStaged<T>(input: {
  auth: number;
  groupId: string;
  fact: DecryptedFact;
  content?: ContentV1;
  append: () => Promise<T>;
}): Promise<T> {
  const unstage = stageLedgerFact(input.groupId, input.fact, input.content);
  showOverlay(input.groupId, input.auth);
  try {
    const confirmed = await input.append();
    unstage();
    return confirmed;
  } catch (error) {
    unstage();
    showOverlay(input.groupId, input.auth);
    throw error;
  }
}

export function assertWriteSession(auth: number): void {
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
}

export async function confirmAcknowledgedWrite<T>(auth: number, confirm: () => Promise<T>): Promise<T> {
  assertWriteSession(auth);
  try {
    const result = await confirm();
    assertWriteSession(auth);
    return result;
  } catch (error) {
    assertWriteSession(auth);
    if (error instanceof LedgerError && (error.code === "fact_rejected" || error.code === "write_unconfirmed")) throw error;
    throw new LedgerError("write_unconfirmed", { cause: error });
  }
}

export function withLedgerWrite<T>(groupId: string, write: (auth: number) => Promise<T>): Promise<T> {
  const auth = getAuthGeneration();
  return withCurrentEpoch(groupId, async () => {
    assertWriteSession(auth);
    try {
      const ack = await write(auth);
      assertWriteSession(auth);
      return ack;
    } catch (error) {
      assertWriteSession(auth);
      throw error;
    }
  });
}

export function accountOrThrow() {
  const account = useKeyStore.getState().account;
  if (account === null) throw new LedgerError("unauthenticated");
  return account;
}

const PREFLIGHT_CODES: Partial<Record<FactInvalidReason, LedgerErrorCode>> = {
  duplicate_version: "stale_version",
  departed_member_net_change: "former_member_balance",
  settlement_overpay: "amount_exceeds_debt",
  author_not_participant: "creator_not_participant",
  editor_not_allowed: "not_expense_party",
  assignment_room_editor: "not_expense_party",
  settlement_author_not_party: "not_party",
  guest_settlement_author: "not_party",
  void_author_not_party: "not_party",
  author_not_accepted: "not_a_member",
  void_author_not_accepted: "not_a_member",
  participant_not_member: "participant_not_member",
  restore_participant_not_accepted: "participant_not_member",
  settlement_participant_not_member: "counterparty_not_member",
  expense_deleted: "expense_deleted",
  settlement_already_voided: "settlement_voided",
  settlement_unknown: "settlement_not_found",
  settlement_guest_claimed: "guest_claimed",
  settlement_guest_former: "guest_not_receivable",
};

export function assertValid(verdict: FactValidation): void {
  if (!verdict.ok) throw new LedgerError(PREFLIGHT_CODES[verdict.reason] ?? "invalid_payload", { cause: verdict.reason });
}

export function joinFlight<T>(flights: Map<string, Promise<T>>, intentId: string, run: () => Promise<T>): Promise<T> {
  const inFlight = flights.get(intentId);
  if (inFlight !== undefined) return inFlight;
  const flight = run().finally(() => {
    flights.delete(intentId);
  });
  flights.set(intentId, flight);
  return flight;
}
