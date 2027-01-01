import { currentEpochKey } from "@/keys/application/load-group-keys";
import { accountOrThrow, assertValid } from "@/ledger/application/append-fact";
import { debtCovers, validateSettlementVoid } from "@/ledger/domain/fact-rules";
import type {
  DecryptedFact,
  DecryptedSettlement,
  DecryptedSettlementVoid,
  SettlementMoneyV1,
} from "@/ledger/domain/facts";
import { applyFact, type GroupLedgerState } from "@/ledger/domain/fold";
import { payerOf } from "@/ledger/domain/group-balances";
import { checkNewSettlement } from "@/ledger/domain/new-fact-rules";
import type { AgreedCorrections } from "@/ledger/domain/settlement-record";
import {
  settlementArgs,
  settlementVoidArgs,
  type SettlementVersionArgs,
  type SettlementVoidArgs,
} from "@/ledger/infrastructure/append-wire";
import { sealSettlement, sealSettlementVoid } from "@/ledger/infrastructure/fact-envelope";
import { RequestError } from "@/shared/kernel/request-error";

/** How often the ledger may move between the check and the write before the person is told. */
export const MAX_CORRECTION_TRIES = 3;

export interface PreparedCorrections {
  /** The ledger with the payments corrected. A bill saved along with them is checked against this one. */
  state: GroupLedgerState;
  facts: DecryptedFact[];
  args: {
    p_corrections: (SettlementVoidArgs & { p_payment: SettlementVersionArgs | null })[];
    /** The last fact of the ledger everything was checked against. The server refuses it on any other. */
    p_expected_last_seq: number;
  };
}

interface Author {
  userId: string;
  generation: number;
  signingKey: CryptoKey;
}

async function sealUndo(state: GroupLedgerState, settlementId: string, author: Author) {
  const metadata = {
    kind: "settlement_void",
    seq: state.lastSeq + 1,
    groupId: state.groupId,
    settlementId,
    authorId: author.userId,
    authorGeneration: author.generation,
    createdAt: new Date().toISOString(),
  } satisfies Omit<DecryptedSettlementVoid, "signatureValid">;
  const fact: DecryptedSettlementVoid = { ...metadata, signatureValid: true };
  assertValid(validateSettlementVoid(state, fact));
  return { fact, args: settlementVoidArgs(await sealSettlementVoid({ metadata, signingKey: author.signingKey })) };
}

/** What stays of a payment comes from whoever it counts for now, so a guest who was claimed pays as an account. */
async function sealKept(
  state: GroupLedgerState,
  payer: ReturnType<typeof payerOf>,
  amountCents: number,
  author: Author,
  { epoch, key }: { epoch: number; key: CryptoKey },
) {
  const parties = { ...payer, toUserId: author.userId };
  const settlementId = crypto.randomUUID();
  const metadata = {
    kind: "settlement",
    seq: state.lastSeq + 1,
    groupId: state.groupId,
    settlementId,
    operationId: settlementId,
    ...parties,
    authorId: author.userId,
    authorGeneration: author.generation,
    epoch,
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
  } satisfies Omit<DecryptedSettlement, "signatureValid" | "allowOverpay" | "money">;
  const money: SettlementMoneyV1 = { v: 1, amountCents, allowOverpay: !debtCovers(state, parties, amountCents) };
  const fact: DecryptedSettlement = { ...metadata, money, allowOverpay: money.allowOverpay, signatureValid: true };
  assertValid(checkNewSettlement(state, fact));
  const sealed = await sealSettlement({ metadata, money, epochKey: key, signingKey: author.signingKey });
  return { fact, args: settlementArgs(sealed, money.allowOverpay) };
}

/**
 * Shrinks payments this person received, or undoes the ones with nothing left, on top of `state`. Each starts from the
 * ledger the one before left. Nothing is sent: the server takes them all in one transaction or none, and only on this
 * same ledger. So what the person agreed to is checked here, and again each time it is sealed.
 */
export async function prepareCorrections(
  state: GroupLedgerState,
  { changes, holdOn }: AgreedCorrections,
): Promise<PreparedCorrections> {
  if (!holdOn(state)) throw new RequestError("refund_changed");
  const author = accountOrThrow();
  const epochKey = await currentEpochKey(state.groupId);
  const prepared: PreparedCorrections = {
    state,
    facts: [],
    args: { p_corrections: [], p_expected_last_seq: state.lastSeq },
  };
  for (const { paymentId, keptCents } of changes) {
    const corrected = prepared.state.settlements.get(paymentId);
    if (corrected === undefined) throw new RequestError("settlement_not_found");
    const payer = payerOf(prepared.state, corrected);
    const undo = await sealUndo(prepared.state, paymentId, author);
    prepared.state = applyFact(prepared.state, undo.fact);
    prepared.facts.push(undo.fact);
    const kept = keptCents === 0 ? null : await sealKept(prepared.state, payer, keptCents, author, epochKey);
    if (kept !== null) {
      prepared.state = applyFact(prepared.state, kept.fact);
      prepared.facts.push(kept.fact);
    }
    prepared.args.p_corrections.push({ ...undo.args, p_payment: kept?.args ?? null });
  }
  return prepared;
}
