import {
  confirmExpenseVersion,
  sendExpenseDispatch,
  prepareExpenseDispatch,
  expenseVersionMetadata,
  expenseVersionCandidate,
  type ExpenseDispatch,
} from "@/expenses/application/append-expense";
import { prepareRefund, type PreparedRefund } from "@/expenses/application/prepare-refund";
import { savedEditIn } from "@/expenses/application/saved-edit";
import { loadExpenseHistory } from "@/ledger/application/load-ledger";
import {
  type EditIntent,
  type DeleteIntent,
  type RestoreIntent,
  keepsFrozenWrite,
  isEpochRefusal,
  assertIntentScope,
} from "@/ledger/application/write-intent";
import { decodeMoneyV1, encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import type { MoneyV1, ExpenseContent, DecryptedExpenseVersion } from "@/ledger/domain/facts";
import type { GroupLedgerState, ExpenseCurrentVersion } from "@/ledger/domain/fold";
import { sealExpenseVersion, type SealedExpenseVersion } from "@/ledger/infrastructure/fact-envelope";
import { expenseVersionArgs, type ExpenseAppendAck } from "@/ledger/infrastructure/append-wire";
import { readCachedContents, readCachedEnvelopes } from "@/ledger/infrastructure/ledger-cache";
import { currentSession, onSessionChange } from "@/shared/backend/session";
import { equalBytes } from "@/shared/kernel/bytes";
import { RequestError } from "@/shared/kernel/request-error";
import { showPendingFacts } from "@/groups/application/read-group";
import { currentEpochKey } from "@/keys/application/load-group-keys";
import { withCurrentEpoch } from "@/keys/application/rotate-group-key";
import {
  joinFlight,
  freshState,
  appendStaged,
  assertConfirmed,
  accountOrThrow,
  assertValid,
  MAX_LEDGER_TRIES,
} from "@/ledger/application/append-fact";
import { buildFactPayloads } from "@/ledger/domain/build-facts";
import { guestIdsOf } from "@/ledger/domain/fact-rules";
import { paymentsOf } from "@/ledger/domain/ledger-views";
import { checkNewExpenseVersion } from "@/ledger/domain/new-fact-rules";
import type { AgreedCorrections } from "@/ledger/domain/settlement-record";

function currentEntry(
  state: GroupLedgerState,
  expenseId: string,
): { current: ExpenseCurrentVersion; lastVersionNo: number } {
  const entry = state.expenses.get(expenseId);
  if (entry === undefined) throw new RequestError("expense_not_found");
  if (entry.current === null) {
    throw new RequestError("invalid_payload", { cause: "expense_not_created" });
  }
  return { current: entry.current, lastVersionNo: entry.lastVersionNo };
}

function carryOverMoney(current: ExpenseCurrentVersion): MoneyV1 {
  const decoded = decodeMoneyV1(current.moneyJson);
  if (!decoded.ok) throw new RequestError("invalid_payload", { cause: decoded.issue });
  if (encodeMoneyV1(decoded.value) !== current.moneyJson) {
    throw new RequestError("invalid_payload", { cause: "lifecycle_money_mismatch" });
  }
  return decoded.value;
}

async function carriedContent(input: {
  groupId: string;
  expenseId: string;
  versionNo: number;
}): Promise<ExpenseContent> {
  const { groupId, expenseId, versionNo } = input;
  const session = currentSession();
  const content = (await readCachedContents([expenseId])).get(expenseId)?.get(versionNo);
  if (content !== undefined) return content;
  const cachedEnvelope = (await readCachedEnvelopes(expenseId)).find((envelope) => envelope.versionNo === versionNo);
  session.assertCurrent();
  const history = await loadExpenseHistory(expenseId);
  session.assertCurrent();
  const version = history.versions.find((candidate) => candidate.versionNo === versionNo);
  const fromHistory = history.contents.get(versionNo);
  const historyHash = history.contentHashes.get(versionNo);
  if (
    cachedEnvelope === undefined ||
    version === undefined ||
    version.expenseId !== expenseId ||
    version.groupId !== groupId ||
    fromHistory === undefined ||
    historyHash === undefined ||
    !equalBytes(historyHash, cachedEnvelope.contentHash)
  ) {
    throw new RequestError("invalid_wire", {
      cause: "expense history does not match the cached version",
    });
  }
  return fromHistory;
}

async function lastStoredVersionHash(expenseId: string, lastVersionNo: number): Promise<Uint8Array> {
  const envelopes = await readCachedEnvelopes(expenseId);
  const last = envelopes[envelopes.length - 1];
  if (last === undefined || last.versionNo !== lastVersionNo) {
    throw new RequestError("stale_version", {
      cause: "cached envelopes do not reach the last stored version",
    });
  }
  return last.versionHash;
}

export type ExpenseIntent = EditIntent | DeleteIntent | RestoreIntent;

export type ExpenseBase = {
  groupId: string;
  expenseId: string;
  versionNo: number;
  expectedVersionNo: number;
  lifecycle: "active" | "deleted";
  money: MoneyV1;
  moneyJson: string;
  content: ExpenseContent;
  prevHash: Uint8Array;
};

export type FrozenExpense = {
  base: ExpenseBase;
  candidate: DecryptedExpenseVersion;
  sealed: SealedExpenseVersion;
  refund: PreparedRefund | null;
  dispatch: ExpenseDispatch;
  epochRefused: boolean;
  ack: ExpenseAppendAck | null;
};

const expenseFrozen = new Map<string, FrozenExpense>();
const expenseFlights = new Map<string, Promise<ExpenseAppendAck>>();
onSessionChange(() => {
  expenseFrozen.clear();
});

/** Runs with the hash of a version right before the request that carries it leaves. */
export type BeforeSend = (versionHash: Uint8Array) => void;

export function appendExpenseEdit(intent: EditIntent, beforeSend?: BeforeSend): Promise<ExpenseAppendAck> {
  return joinFlight(expenseFlights, intent.intentId, async () => {
    const sentBefore = [...expenseFrozen.values()];
    try {
      return await sendExpenseIntent(intent, (state) => editBase(intent, state), beforeSend);
    } catch (error) {
      if (!(error instanceof RequestError && error.code === "stale_version")) throw error;
      const { state } = await freshState(intent.groupId);
      assertIntentScope(intent);
      const { lastVersionNo } = currentEntry(state, intent.targetId);
      const onlyOwnSaves = holdsOnlySavesOf(sentBefore, intent, state);
      if (!onlyOwnSaves && lastVersionNo !== intent.snapshot.expectedVersionNo + 1) throw error;
      const snapshot = { ...intent.snapshot, expectedVersionNo: lastVersionNo };
      const landed = await landedEdit(intent, state, snapshot);
      if (landed !== null) return landed;
      if (!onlyOwnSaves) throw error;
      return sendExpenseIntent(intent, (latest) => editBase(intent, latest, snapshot), beforeSend);
    }
  });
}

export function appendExpenseDeletion(intent: DeleteIntent): Promise<ExpenseAppendAck> {
  return joinFlight(expenseFlights, intent.intentId, () =>
    sendExpenseIntent(intent, (state) => lifecycleBase(intent, "deleted", state)),
  );
}

export function appendExpenseRestore(intent: RestoreIntent): Promise<ExpenseAppendAck> {
  return joinFlight(expenseFlights, intent.intentId, () =>
    sendExpenseIntent(intent, (state) => lifecycleBase(intent, "active", state)),
  );
}

async function sendExpenseIntent(
  intent: ExpenseIntent,
  buildBase: (state: GroupLedgerState) => Promise<ExpenseBase>,
  beforeSend?: BeforeSend,
): Promise<ExpenseAppendAck> {
  let refusedOn: number | undefined;
  // A retry is for other facts. On another version of the bill it would change what nobody was shown.
  const onSameVersion = (state: GroupLedgerState) => {
    if (refusedOn !== undefined && currentEntry(state, intent.targetId).lastVersionNo !== refusedOn)
      throw new RequestError("stale_version");
    return buildBase(state);
  };
  for (let tries = 1; ; tries += 1) {
    try {
      return await sendExpense(intent, onSameVersion, beforeSend);
    } catch (error) {
      const refused = expenseFrozen.get(intent.intentId);
      if (!keepsFrozenWrite(error)) expenseFrozen.delete(intent.intentId);
      // Corrections go against one exact ledger, so any fact that landed meanwhile refuses them. They are sealed again
      // on the new one, which fails before anything is sent when the bill or what goes back to a guest changed.
      const ledgerMoved = error instanceof RequestError && error.code === "stale_version" && refused?.refund;
      if (!ledgerMoved) throw error;
      refusedOn = refused.base.expectedVersionNo;
      // A `stale_version` here would wait for a newer version of the bill, and there may be none.
      if (tries === MAX_LEDGER_TRIES) throw new RequestError("refund_changed", { cause: error });
    }
  }
}

const NO_CORRECTIONS: AgreedCorrections = { changes: [], handedBack: [], shown: "", holdOn: () => true };

/** A payment that lands before the save could leave a guest with money to receive, so the bill goes on one exact ledger. */
function listsOpenGuest(state: GroupLedgerState, moneys: readonly (MoneyV1 | undefined)[]): boolean {
  return moneys.some((money) => money !== undefined && guestIdsOf(money).some((id) => !state.guestClaims.has(id)));
}

function correctionsOf(
  intent: ExpenseIntent,
  base: ExpenseBase,
  state: GroupLedgerState,
): Promise<PreparedRefund> | null {
  if (intent.kind === "restore_expense") return null;
  if (intent.kind === "delete_expense") {
    // A deleted bill takes no payment with it, so each has to be undone first. The write goes on this exact ledger,
    // and one that lands meanwhile has it prepared and checked again.
    if (paymentsOf(state).some(({ expenseId }) => expenseId === intent.targetId))
      throw new RequestError("refund_changed");
    return prepareRefund(state, intent.corrections ?? NO_CORRECTIONS);
  }
  if (intent.corrections !== null) return prepareRefund(state, intent.corrections);
  const before = state.expenses.get(intent.targetId)?.current?.money;
  return listsOpenGuest(state, [before, base.money]) ? prepareRefund(state, NO_CORRECTIONS) : null;
}

async function sendExpense(
  intent: ExpenseIntent,
  buildBase: (state: GroupLedgerState) => Promise<ExpenseBase>,
  beforeSend: BeforeSend | undefined,
): Promise<ExpenseAppendAck> {
  assertIntentScope(intent);
  const { state } = await freshState(intent.groupId);
  assertIntentScope(intent);
  let held = expenseFrozen.get(intent.intentId);
  if (held !== undefined && intent.kind !== "edit_expense" && slotTakenByAnother(held, state)) held = undefined;
  if (held !== undefined) {
    const landed = landedExpense(held, state);
    if (landed !== null) {
      expenseFrozen.delete(intent.intentId);
      if (!lifecycleUndoneSince(intent, held.base, state)) return landed;
      held = undefined;
    } else if (held.refund !== null) {
      if (held.refund.corrections.p_expected_last_seq !== state.lastSeq) held = undefined;
    } else {
      assertValid(checkNewExpenseVersion(state, held.candidate));
    }
  }
  const frozen = held ?? (await freezeExpense(intent, await buildBase(state), state));
  expenseFrozen.set(intent.intentId, frozen);
  const ack = await appendStaged({
    show: showPendingFacts,
    session: intent.session,
    groupId: intent.groupId,
    before: frozen.refund?.before,
    fact: frozen.candidate,
    content: frozen.base.content,
    append: async () => {
      const sent = frozen.ack ?? (await dispatchExpense(intent, frozen, beforeSend));
      frozen.ack = sent;
      assertIntentScope(intent);
      return confirmExpenseVersion(frozen.sealed, sent);
    },
  });
  expenseFrozen.delete(intent.intentId);
  return ack;
}

function dispatchExpense(
  intent: ExpenseIntent,
  frozen: FrozenExpense,
  beforeSend: BeforeSend | undefined,
): Promise<ExpenseAppendAck> {
  // Only a definite epoch refusal reseals; any other outcome resends the frozen bytes.
  return withCurrentEpoch(intent.groupId, async () => {
    assertIntentScope(intent);
    if (frozen.epochRefused) {
      const { state } = await freshState(intent.groupId);
      assertIntentScope(intent);
      const landed = landedExpense(frozen, state);
      if (landed !== null) return landed;
      await resealExpense(intent, frozen, state);
    }
    beforeSend?.(frozen.sealed.versionHash);
    try {
      return await sendExpenseDispatch(frozen.dispatch);
    } catch (error) {
      frozen.epochRefused = isEpochRefusal(error);
      throw error;
    }
  });
}

async function resealExpense(intent: ExpenseIntent, frozen: FrozenExpense, state: GroupLedgerState): Promise<void> {
  const refund = await correctionsOf(intent, frozen.base, state);
  const { candidate, sealed } = await sealExpense(intent, frozen.base, refund?.state ?? state);
  const args = expenseVersionArgs(sealed, { expectedVersionNo: frozen.base.expectedVersionNo });
  frozen.candidate = candidate;
  frozen.sealed = sealed;
  frozen.refund = refund;
  frozen.dispatch = {
    room: frozen.dispatch.room,
    args,
    corrections: refund?.corrections ?? null,
    refundBill: refund?.refundBill ?? null,
  };
  frozen.epochRefused = false;
}

/** The send never landed and the bill moved on, so a delete or restore starts again from what is stored now. */
function slotTakenByAnother({ base, sealed }: FrozenExpense, state: GroupLedgerState): boolean {
  const occupant = state.expenses.get(base.expenseId)?.versions.find((version) => version.versionNo === base.versionNo);
  return (
    occupant !== undefined &&
    (occupant.versionHash === undefined || !equalBytes(occupant.versionHash, sealed.versionHash))
  );
}

function landedExpense(frozen: FrozenExpense, state: GroupLedgerState): ExpenseAppendAck | null {
  const { base, candidate, sealed } = frozen;
  const occupant = state.expenses.get(base.expenseId)?.versions.find((version) => version.versionNo === base.versionNo);
  if (occupant === undefined) return null;
  if (
    occupant.authorId !== candidate.authorId ||
    occupant.versionHash === undefined ||
    !equalBytes(occupant.versionHash, sealed.versionHash)
  ) {
    throw new RequestError("stale_version");
  }
  assertConfirmed(occupant.reason);
  return (
    frozen.ack ?? { expenseId: base.expenseId, versionNo: base.versionNo, ledgerVersion: occupant.seq, eventId: null }
  );
}

function lifecycleUndoneSince(intent: ExpenseIntent, base: ExpenseBase, state: GroupLedgerState): boolean {
  if (intent.kind === "edit_expense") return false;
  return currentEntry(state, base.expenseId).current.lifecycle !== base.lifecycle;
}

function holdsOnlySavesOf(
  sentBefore: readonly FrozenExpense[],
  { targetId, snapshot }: EditIntent,
  state: GroupLedgerState,
): boolean {
  const storedSince = (state.expenses.get(targetId)?.versions ?? []).filter(
    ({ versionNo }) => versionNo > snapshot.expectedVersionNo,
  );
  return (
    storedSince.length > 0 &&
    storedSince.every(
      ({ versionHash }) =>
        versionHash !== undefined && sentBefore.some(({ sealed }) => equalBytes(sealed.versionHash, versionHash)),
    )
  );
}

/**
 * The same bill saved some other way, by this person on another phone or under an earlier attempt. An edit that gives
 * money back is never recognized like that: the same bill may have been saved with other corrections, or with none.
 */
async function landedEdit(
  intent: EditIntent,
  state: GroupLedgerState,
  snapshot: EditIntent["snapshot"],
): Promise<ExpenseAppendAck | null> {
  if (intent.corrections !== null) return null;
  return savedEditIn(state, intent.targetId, snapshot);
}

async function freezeExpense(
  intent: ExpenseIntent,
  base: ExpenseBase,
  state: GroupLedgerState,
): Promise<FrozenExpense> {
  const refund = await correctionsOf(intent, base, state);
  const { candidate, sealed } = await sealExpense(intent, base, refund?.state ?? state);
  const args = expenseVersionArgs(sealed, { expectedVersionNo: base.expectedVersionNo });
  const dispatch = await prepareExpenseDispatch({
    session: intent.session,
    state,
    candidate,
    content: base.content,
    args,
    corrections: refund?.corrections,
    refundBill: refund?.refundBill,
  });
  return { base, candidate, sealed, refund, dispatch, epochRefused: false, ack: null };
}

async function sealExpense(
  intent: ExpenseIntent,
  base: ExpenseBase,
  state: GroupLedgerState,
): Promise<{ candidate: DecryptedExpenseVersion; sealed: SealedExpenseVersion }> {
  const { epoch, key } = await currentEpochKey(base.groupId);
  assertIntentScope(intent);
  const account = accountOrThrow();
  const candidate = expenseVersionCandidate({
    state,
    groupId: base.groupId,
    expenseId: base.expenseId,
    versionNo: base.versionNo,
    authorId: account.userId,
    authorGeneration: account.generation,
    epoch,
    lifecycle: base.lifecycle,
    money: base.money,
    moneyJson: base.moneyJson,
  });
  assertValid(checkNewExpenseVersion(state, candidate));
  const sealed = await sealExpenseVersion({
    metadata: expenseVersionMetadata(candidate),
    money: base.money,
    content: base.content,
    epochKey: key,
    signingKey: account.signingKey,
    prevHash: base.prevHash,
  });
  return { candidate, sealed };
}

export async function editBase(
  intent: EditIntent,
  state: GroupLedgerState,
  { expectedVersionNo, header, payload }: EditIntent["snapshot"] = intent.snapshot,
): Promise<ExpenseBase> {
  const { current, lastVersionNo } = currentEntry(state, intent.targetId);
  if (current.lifecycle === "deleted") throw new RequestError("expense_deleted");
  if (lastVersionNo !== expectedVersionNo) throw new RequestError("stale_version");
  const built = buildFactPayloads({
    header,
    payload,
    assignmentRoomId: current.money.assignmentRoomId,
    mintGuestId: () => crypto.randomUUID(),
  });
  if (!built.ok) throw new RequestError("invalid_payload", { cause: built.issue });
  return {
    groupId: intent.groupId,
    expenseId: intent.targetId,
    versionNo: lastVersionNo + 1,
    expectedVersionNo: lastVersionNo,
    lifecycle: "active",
    money: built.value.money,
    moneyJson: encodeMoneyV1(built.value.money),
    content: built.value.content,
    prevHash: await lastStoredVersionHash(intent.targetId, lastVersionNo),
  };
}

export async function lifecycleBase(
  intent: DeleteIntent | RestoreIntent,
  lifecycle: "active" | "deleted",
  state: GroupLedgerState,
): Promise<ExpenseBase> {
  const { current, lastVersionNo } = currentEntry(state, intent.targetId);
  if (lifecycle === "active" && current.lifecycle !== "deleted") throw new RequestError("expense_not_deleted");
  const money = carryOverMoney(current);
  const content = await carriedContent({
    groupId: intent.groupId,
    expenseId: intent.targetId,
    versionNo: current.versionNo,
  });
  return {
    groupId: intent.groupId,
    expenseId: intent.targetId,
    versionNo: lastVersionNo + 1,
    expectedVersionNo: lastVersionNo,
    lifecycle,
    money,
    moneyJson: current.moneyJson,
    content,
    prevHash: await lastStoredVersionHash(intent.targetId, lastVersionNo),
  };
}
