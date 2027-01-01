import { equalBytes } from "@/shared/kernel/bytes";
import { MAX_EXPENSE_CENTS } from "@/shared/kernel/cents";
import { sealSettlement, sealSettlementVoid, type SettlementVoidEnvelope } from "@/ledger/infrastructure/fact-envelope";
import type { GroupLedgerState, SettlementFoldEntry } from "@/ledger/domain/fold";
import type { DecryptedSettlement, DecryptedSettlementVoid, SettlementMoneyV1 } from "@/ledger/domain/facts";
import { validateSettlementVoid } from "@/ledger/domain/fact-rules";
import { checkNewSettlement } from "@/ledger/domain/new-fact-rules";
import { sealSettlementBill } from "@/ledger/infrastructure/settlement-bill";
import { rpc } from "@/shared/backend/rpc";
import { showPendingFacts } from "@/groups/application/read-group";
import { RequestError } from "@/shared/kernel/request-error";
import { currentEpochKey } from "@/keys/application/load-group-keys";
import { withCurrentEpoch } from "@/keys/application/rotate-group-key";
import {
  decodeSettlementAppendAck,
  decodeSettlementVoidAck,
  billSettlementArgs,
  settlementArgs,
  settlementVoidArgs,
  type SettlementAppendAck,
  type SettlementVoidAck,
  type SettlementVoidArgs,
} from "@/ledger/infrastructure/append-wire";
import { readCachedFactsAt } from "@/ledger/infrastructure/ledger-cache";
import { loadLedgerThrough } from "@/ledger/application/load-ledger";
import {
  accountOrThrow,
  appendStaged,
  assertConfirmed,
  assertValid,
  confirmAcknowledgedWrite,
  freshState,
  joinFlight,
  onLatestLedger,
  withLedgerWrite,
} from "@/ledger/application/append-fact";
import type { AppendSettlementInput } from "@/ledger/application/write-inputs";
import { assertIntentScope, keepsFrozenWrite, type VoidIntent } from "@/ledger/application/write-intent";
import { onSessionChange, type Session } from "@/shared/backend/session";

function samePayment(record: SettlementFoldEntry, candidate: DecryptedSettlement): boolean {
  return (
    record.operationId === candidate.operationId &&
    record.authorId === candidate.authorId &&
    record.fromKind === candidate.fromKind &&
    record.fromId === candidate.fromId &&
    record.toUserId === candidate.toUserId
  );
}

function assertPaymentAmount(record: SettlementFoldEntry, amountCents: number): void {
  if (record.valid && record.amountCents !== amountCents) throw new RequestError("invalid_argument");
}

/**
 * A payment this author already recorded under the same operation and
 * parties is a retry the server acks with the original append, unless it was
 * undone since.
 */
function assertNewOrRepeatedPayment(
  state: GroupLedgerState,
  candidate: DecryptedSettlement & { money: SettlementMoneyV1 },
): void {
  for (const prior of state.settlements.values()) {
    if (prior.operationId !== candidate.operationId) continue;
    if (!samePayment(prior, candidate)) throw new RequestError("invalid_argument");
    if (prior.voided) throw new RequestError("settlement_voided");
    assertPaymentAmount(prior, candidate.money.amountCents);
    return;
  }
  assertValid(checkNewSettlement(state, candidate));
}

type FrozenVoid = {
  candidate: DecryptedSettlementVoid;
  sealed: SettlementVoidEnvelope;
  args: SettlementVoidArgs;
  preSendSeq: number;
  ack: SettlementVoidAck | null;
};

const voidFrozen = new Map<string, FrozenVoid>();
const voidFlights = new Map<string, Promise<SettlementVoidAck>>();

onSessionChange(() => {
  voidFrozen.clear();
});

export async function appendSettlement(input: AppendSettlementInput): Promise<SettlementAppendAck> {
  if (!Number.isInteger(input.amountCents) || input.amountCents < 1 || input.amountCents > MAX_EXPENSE_CENTS) {
    throw new RequestError("invalid_argument");
  }
  return onLatestLedger(() => withLedgerWrite(input.groupId, (session) => appendSettlementOnce(input, session)));
}

async function appendSettlementOnce(input: AppendSettlementInput, session: Session): Promise<SettlementAppendAck> {
  const account = accountOrThrow();
  const ledger = await freshState(input.groupId);
  session.assertCurrent();
  const { epoch, key } = await currentEpochKey(input.groupId);
  const money: SettlementMoneyV1 = {
    v: 1,
    amountCents: input.amountCents,
    allowOverpay: input.allowOverpay,
  };
  const candidate = {
    kind: "settlement",
    seq: ledger.state.lastSeq + 1,
    groupId: input.groupId,
    settlementId: input.settlementId,
    operationId: input.operationId,
    fromKind: input.fromKind,
    fromId: input.fromId,
    toUserId: input.toUserId,
    authorId: account.userId,
    authorGeneration: account.generation,
    epoch,
    schemaVersion: 1,
    allowOverpay: money.allowOverpay,
    money,
    signatureValid: true,
    createdAt: new Date().toISOString(),
    billExpenseId: input.billExpenseId,
  } satisfies DecryptedSettlement;
  assertNewOrRepeatedPayment(ledger.state, candidate);

  const sealed = await sealSettlement({
    metadata: {
      kind: candidate.kind,
      seq: candidate.seq,
      groupId: candidate.groupId,
      settlementId: candidate.settlementId,
      operationId: candidate.operationId,
      fromKind: candidate.fromKind,
      fromId: candidate.fromId,
      toUserId: candidate.toUserId,
      authorId: candidate.authorId,
      authorGeneration: candidate.authorGeneration,
      epoch: candidate.epoch,
      schemaVersion: candidate.schemaVersion,
      createdAt: candidate.createdAt,
    },
    money,
    epochKey: key,
    signingKey: account.signingKey,
  });
  const bill =
    input.billExpenseId === undefined
      ? null
      : await sealSettlementBill({
          scope: candidate,
          expenseId: input.billExpenseId,
          epochKey: key,
          signingKey: account.signingKey,
        });
  const args =
    bill === null ? settlementArgs(sealed, money.allowOverpay) : billSettlementArgs(sealed, money.allowOverpay, bill);

  session.assertCurrent();
  return appendStaged({
    show: showPendingFacts,
    session,
    groupId: input.groupId,
    fact: candidate,
    append: async () => {
      const ack = await rpc(
        "append_settlement",
        { ...args, p_expected_last_seq: ledger.state.lastSeq },
        decodeSettlementAppendAck,
      );
      session.assertCurrent();
      return confirmAcknowledgedWrite(session, async () => {
        const { state } = await loadLedgerThrough(input.groupId, ack.ledgerVersion);
        const record = state.settlements.get(ack.settlementId);
        if (record === undefined || record.seq !== ack.ledgerVersion || !samePayment(record, candidate)) {
          throw new RequestError("invalid_wire");
        }
        assertConfirmed(record.reason);
        assertPaymentAmount(record, money.amountCents);
        return ack;
      });
    },
  });
}

export function appendSettlementVoid(intent: VoidIntent): Promise<SettlementVoidAck> {
  return joinFlight(voidFlights, intent.intentId, () => sendVoidIntent(intent));
}

async function sendVoidIntent(intent: VoidIntent): Promise<SettlementVoidAck> {
  try {
    return await sendVoid(intent);
  } catch (error) {
    if (!keepsFrozenWrite(error)) voidFrozen.delete(intent.intentId);
    throw error;
  }
}

async function sendVoid(intent: VoidIntent): Promise<SettlementVoidAck> {
  assertIntentScope(intent);
  const frozen = voidFrozen.get(intent.intentId) ?? (await freezeVoid(intent));
  voidFrozen.set(intent.intentId, frozen);
  const ack = await appendStaged({
    show: showPendingFacts,
    session: intent.session,
    groupId: intent.groupId,
    fact: frozen.candidate,
    append: async () => {
      const sent = frozen.ack ?? (await deliverVoid(intent, frozen));
      frozen.ack = sent;
      assertIntentScope(intent);
      return confirmAcknowledgedWrite(intent.session, async () => {
        const { state } = await loadLedgerThrough(intent.groupId, sent.ledgerVersion);
        assertVoidConfirmed(state, intent.targetId, sent.ledgerVersion, intent.accountId);
        return sent;
      });
    },
  });
  voidFrozen.delete(intent.intentId);
  return ack;
}

async function freezeVoid(intent: VoidIntent): Promise<FrozenVoid> {
  const { state } = await freshState(intent.groupId);
  assertIntentScope(intent);
  const account = accountOrThrow();
  const candidate: DecryptedSettlementVoid = {
    kind: "settlement_void",
    seq: state.lastSeq + 1,
    groupId: intent.groupId,
    settlementId: intent.targetId,
    authorId: account.userId,
    authorGeneration: account.generation,
    signatureValid: true,
    createdAt: new Date().toISOString(),
  };
  assertValid(validateSettlementVoid(state, candidate));
  const sealed = await sealSettlementVoid({
    metadata: {
      kind: candidate.kind,
      seq: candidate.seq,
      groupId: candidate.groupId,
      settlementId: candidate.settlementId,
      authorId: candidate.authorId,
      authorGeneration: candidate.authorGeneration,
      createdAt: candidate.createdAt,
    },
    signingKey: account.signingKey,
  });
  return { candidate, sealed, args: settlementVoidArgs(sealed), preSendSeq: state.lastSeq, ack: null };
}

async function deliverVoid(intent: VoidIntent, frozen: FrozenVoid): Promise<SettlementVoidAck> {
  try {
    return await withCurrentEpoch(intent.groupId, async () => {
      assertIntentScope(intent);
      return rpc("append_settlement_void", frozen.args, decodeSettlementVoidAck);
    });
  } catch (error) {
    if (!(error instanceof RequestError && error.code === "settlement_voided")) throw error;
    const landed = await reconcileVoid(intent, frozen);
    if (landed === null) {
      throw new RequestError("write_unconfirmed", { cause: "settlement void is not in the verified ledger" });
    }
    return landed;
  }
}

async function reconcileVoid(intent: VoidIntent, frozen: FrozenVoid): Promise<SettlementVoidAck | null> {
  const { state } = await freshState(intent.groupId);
  assertIntentScope(intent);
  const seqs = new Set<number>();
  const voidSeq = state.settlements.get(intent.targetId)?.voidSeq ?? null;
  if (voidSeq !== null) seqs.add(voidSeq);
  for (const [seq, verdict] of state.voidVerdicts) {
    if (seq > frozen.preSendSeq && !verdict.ok) seqs.add(seq);
  }
  const voids = (await readCachedFactsAt(intent.groupId, [...seqs])).flatMap((fact) =>
    fact.kind === "settlement_void" && fact.envelope.settlementId === intent.targetId ? [fact.envelope] : [],
  );
  assertIntentScope(intent);
  const own = voids.find((envelope) => isOwnVoid(envelope, frozen, voidSeq));
  if (own !== undefined) return { ledgerVersion: own.seq, eventId: null };
  if (voids.length > 0) throw new RequestError("settlement_voided");
  return null;
}

// createdAt is not compared: the server stamps the void time and the signature does not cover it.
// Apple's WebKit Ed25519 does not repeat a signature when the same fields are re-signed, so the
// accepted void (verified by the fold) is matched by author and generation; any other void must
// carry our exact signature bytes.
function isOwnVoid(envelope: SettlementVoidEnvelope, frozen: FrozenVoid, acceptedSeq: number | null): boolean {
  if (envelope.authorId !== frozen.candidate.authorId) return false;
  if (envelope.authorGeneration !== frozen.candidate.authorGeneration) return false;
  if (envelope.seq === acceptedSeq) return true;
  return equalBytes(envelope.signature, frozen.sealed.signature);
}

function assertVoidConfirmed(state: GroupLedgerState, settlementId: string, seq: number, accountId: string): void {
  const verdict = state.voidVerdicts.get(seq);
  if (verdict?.ok === false) assertConfirmed(verdict.reason);
  const record = state.settlements.get(settlementId);
  assertConfirmed(verdict?.ok && record?.voidSeq === seq && record.voidedBy === accountId ? null : undefined);
}
