import { expenseVersionCandidate, expenseVersionMetadata } from "@/expenses/application/append-expense";
import { currentEpochKey } from "@/keys/application/load-group-keys";
import { accountOrThrow, assertValid, type StagedFact } from "@/ledger/application/append-fact";
import { prepareCorrections, type PreparedCorrections } from "@/ledger/application/prepare-corrections";
import { buildFactPayloads } from "@/ledger/domain/build-facts";
import { encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import { applyFact, type GroupLedgerState } from "@/ledger/domain/fold";
import { checkNewExpenseVersion } from "@/ledger/domain/new-fact-rules";
import { refundBillId, refundBillOf } from "@/ledger/domain/refund-bill";
import type { AgreedCorrections } from "@/ledger/domain/settlement-record";
import { expenseVersionArgs, type ExpenseVersionArgs } from "@/ledger/infrastructure/append-wire";
import { sealExpenseVersion } from "@/ledger/infrastructure/fact-envelope";
import { todayIsoDate } from "@/shared/kernel/dates";
import { RequestError } from "@/shared/kernel/request-error";

export interface PreparedRefund {
  /** The ledger with the payments corrected and the refund bill recorded. The changed bill is checked against this one. */
  state: GroupLedgerState;
  before: StagedFact[];
  corrections: PreparedCorrections["args"];
  refundBill: ExpenseVersionArgs | null;
}

/**
 * Everything written before a changed bill so that no guest is left with money to receive: the viewer's payments
 * corrected and, for what somebody else received, a bill of the money the viewer gives back. Nothing is sent.
 */
export async function prepareRefund(state: GroupLedgerState, agreed: AgreedCorrections): Promise<PreparedRefund> {
  const corrected = await prepareCorrections(state, agreed);
  const before: StagedFact[] = corrected.facts.map((fact) => ({ fact }));
  if (agreed.handedBack.length === 0) {
    return { state: corrected.state, before, corrections: corrected.args, refundBill: null };
  }
  const account = accountOrThrow();
  const handedBack = agreed.handedBack.map((given) => {
    const displayName = corrected.state.guestLabels.get(given.guestId);
    if (displayName === undefined) throw new RequestError("invalid_payload", { cause: "guest_without_name" });
    return { ...given, displayName };
  });
  const built = buildFactPayloads({
    ...refundBillOf(account.userId, handedBack, todayIsoDate()),
    assignmentRoomId: null,
    mintGuestId: () => crypto.randomUUID(),
  });
  if (!built.ok) throw new RequestError("invalid_payload", { cause: built.issue });
  const { money, content } = built.value;
  const { epoch, key } = await currentEpochKey(state.groupId);
  const candidate = expenseVersionCandidate({
    state: corrected.state,
    groupId: state.groupId,
    expenseId: refundBillId(crypto.randomUUID()),
    versionNo: 1,
    authorId: account.userId,
    authorGeneration: account.generation,
    epoch,
    lifecycle: "active",
    money,
    moneyJson: encodeMoneyV1(money),
  });
  assertValid(checkNewExpenseVersion(corrected.state, candidate));
  const sealed = await sealExpenseVersion({
    metadata: expenseVersionMetadata(candidate),
    money,
    content,
    epochKey: key,
    signingKey: account.signingKey,
    prevHash: new Uint8Array(32),
  });
  return {
    state: applyFact(corrected.state, candidate),
    before: [...before, { fact: candidate, content }],
    corrections: corrected.args,
    refundBill: expenseVersionArgs(sealed, { clientId: sealed.expenseId }),
  };
}
