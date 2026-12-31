import { readGroup } from "@/groups/application/read-group";
import { confirmAcknowledgedWrite, freshState, withLedgerWrite } from "@/ledger/application/append-fact";
import { loadLedgerThrough } from "@/ledger/application/load-ledger";
import { MAX_CORRECTION_TRIES, prepareCorrections } from "@/ledger/application/prepare-corrections";
import type { AgreedCorrections } from "@/ledger/domain/settlement-record";
import { decodeSettlementVoidAck } from "@/ledger/infrastructure/append-wire";
import { notify } from "@/notifications/application/announce-event";
import { rollbackAndReconcile } from "@/shared/backend/rollback";
import { rpc } from "@/shared/backend/rpc";
import { currentSession, type Session } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";

async function correctOnce(groupId: string, agreed: AgreedCorrections, session: Session) {
  const { state } = await freshState(groupId);
  session.assertCurrent();
  const { args } = await prepareCorrections(state, agreed);
  session.assertCurrent();
  const ack = await rpc("correct_payments", { p_group_id: groupId, ...args }, decodeSettlementVoidAck);
  return confirmAcknowledgedWrite(session, async () => {
    await loadLedgerThrough(groupId, ack.ledgerVersion);
    return ack;
  });
}

async function correctOnLatest(groupId: string, agreed: AgreedCorrections) {
  for (let tries = 1; ; tries += 1) {
    try {
      return await withLedgerWrite(groupId, (session) => correctOnce(groupId, agreed, session));
    } catch (error) {
      const moved = error instanceof RequestError && error.code === "stale_version";
      if (!moved || tries === MAX_CORRECTION_TRIES) throw error;
    }
  }
}

/**
 * Corrects payments this person received without changing a bill, all of them or none. A bill that also needs another
 * receiver to give money back waits for them. Resolves once the store shows the corrected payments.
 */
export async function correctPayments(groupId: string, agreed: AgreedCorrections): Promise<void> {
  const session = currentSession();
  try {
    const { eventId } = await correctOnLatest(groupId, agreed);
    if (eventId !== null) notify(eventId, { groupId, kind: "settlement_recorded" });
  } catch (error) {
    rollbackAndReconcile([], groupId, error, readGroup, session);
  }
  await readGroup(groupId).catch(() => undefined);
}
