import type { ExpenseContent, DecryptedFact } from "@/ledger/domain/facts";
import type { FactInvalidReason, FactValidation } from "@/ledger/domain/fact-rules";
import { RequestError, type RequestErrorCode } from "@/shared/kernel/request-error";
import { withCurrentEpoch } from "@/keys/application/rotate-group-key";
import type { CachedGroupLedger } from "../domain/fold";
import { stageLedgerFact } from "@/ledger/application/pending-facts";
import { loadLedger } from "@/ledger/application/load-ledger";
import { useKeyStore } from "@/keys/application/keys-store";
import { currentSession, type Session } from "@/shared/backend/session";

export async function freshState(groupId: string): Promise<CachedGroupLedger> {
  const ledger = await loadLedger(groupId);
  if (ledger.blockedAtSeq !== null) throw new RequestError("group_locked");
  return ledger;
}

export function assertConfirmed(reason: FactInvalidReason | null | undefined): void {
  if (reason === undefined)
    throw new RequestError("invalid_wire", { cause: "Acknowledged fact is missing from the verified fold" });
  if (reason !== null) throw new RequestError("fact_rejected", { cause: reason });
}

export type StagedFact = { fact: DecryptedFact; content?: ExpenseContent };

/**
 * Shows the sealed fact over the confirmed fold while it is appended and
 * confirmed. A refused or unconfirmed fact leaves the store at once; a
 * confirmed one stays shown until the next read publishes the real fold.
 */
export async function appendStaged<T>(input: {
  show: (groupId: string, session: Session) => Promise<void>;
  session: Session;
  groupId: string;
  fact: DecryptedFact;
  content?: ExpenseContent;
  /** Facts written in the same request, right before this one. */
  before?: readonly StagedFact[];
  append: () => Promise<T>;
}): Promise<T> {
  const staged = (input.before ?? []).map(({ fact, content }) => stageLedgerFact(input.groupId, fact, content));
  staged.push(stageLedgerFact(input.groupId, input.fact, input.content));
  const unstage = () => staged.forEach((remove) => remove());
  // This only previews; the read after every write publishes what the server kept.
  const preview = () => void input.show(input.groupId, input.session).catch(() => undefined);
  preview();
  try {
    const confirmed = await input.append();
    unstage();
    return confirmed;
  } catch (error) {
    unstage();
    preview();
    throw error;
  }
}

export async function confirmAcknowledgedWrite<T>(session: Session, confirm: () => Promise<T>): Promise<T> {
  session.assertCurrent();
  try {
    const result = await confirm();
    session.assertCurrent();
    return result;
  } catch (error) {
    session.assertCurrent();
    if (error instanceof RequestError && (error.code === "fact_rejected" || error.code === "write_unconfirmed"))
      throw error;
    throw new RequestError("write_unconfirmed", { cause: error });
  }
}

export function withLedgerWrite<T>(groupId: string, write: (session: Session) => Promise<T>): Promise<T> {
  const session = currentSession();
  return withCurrentEpoch(groupId, async () => {
    session.assertCurrent();
    try {
      const ack = await write(session);
      session.assertCurrent();
      return ack;
    } catch (error) {
      session.assertCurrent();
      throw error;
    }
  });
}

/** How often the ledger may move between the check and the write before the person is told. */
export const MAX_LEDGER_TRIES = 3;

/** Checks and writes again on the latest ledger while other facts land first. */
export async function onLatestLedger<T>(write: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries += 1) {
    try {
      return await write();
    } catch (error) {
      if (!(error instanceof RequestError && error.code === "stale_version")) throw error;
      if (tries === MAX_LEDGER_TRIES) throw new RequestError("refund_changed", { cause: error });
    }
  }
}

export function accountOrThrow() {
  const account = useKeyStore.getState().account;
  if (account === null) throw new RequestError("unauthenticated");
  return account;
}

const PREFLIGHT_CODES: Partial<Record<FactInvalidReason, RequestErrorCode>> = {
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
  guest_already_claimed: "guest_claimed",
  person_listed_twice: "duplicate_participant",
  guest_would_be_owed: "guest_would_be_owed",
};

export function assertValid(verdict: FactValidation): void {
  if (!verdict.ok)
    throw new RequestError(PREFLIGHT_CODES[verdict.reason] ?? "invalid_payload", { cause: verdict.reason });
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
