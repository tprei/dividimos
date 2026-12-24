import { equalBytes, utf8 } from "@/shared/kernel/bytes";
import { hmacSha256 } from "@/keys/infrastructure/hash";
import { buildFactPayloads } from "@/ledger/domain/build-facts";
import { decodeMoneyV1, encodeContentV1, encodeMoneyV1 } from "@/ledger/infrastructure/fact-codec";
import { sealExpenseVersion, type SealedExpenseVersion } from "@/ledger/infrastructure/fact-envelope";
import type { ExpenseCurrentVersion, GroupLedgerState } from "@/ledger/domain/fold";
import type { ContentV1, DecryptedExpenseVersion, MoneyV1 } from "@/ledger/domain/facts";
import { validateExpenseVersion } from "@/ledger/domain/fact-rules";
import { rpc } from "@/shared/backend/rpc";
import { showPendingFacts } from "@/groups/application/read-group";
import { getAuthGeneration, onAuthGenerationChange } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";
import { currentEpochKey } from "@/keys/application/load-group-keys";
import { withCurrentEpoch } from "@/keys/application/rotate-group-key";
import {
  decodeExpenseAppendAck,
  expenseVersionArgs,
  type ExpenseAppendAck,
  type ExpenseVersionArgs,
} from "@/ledger/infrastructure/append-wire";
import { readCachedContents, readCachedEnvelopes } from "@/ledger/infrastructure/ledger-cache";
import { loadExpenseHistory, loadLedgerThrough } from "@/ledger/application/load-ledger";
import {
  accountOrThrow,
  appendStaged,
  assertConfirmed,
  assertValid,
  assertWriteSession,
  confirmAcknowledgedWrite,
  freshState,
  joinFlight,
  withLedgerWrite,
} from "@/ledger/application/append-fact";
import type { AppendNewExpenseInput } from "@/ledger/application/write-inputs";
import {
  assertIntentScope,
  isEpochRefusal,
  keepsFrozenWrite,
  type DeleteIntent,
  type EditIntent,
  type RestoreIntent,
} from "@/ledger/application/write-intent";
import {
  dispatchRoomExpenseVersion,
  sealRoomExpenseVersion,
  type RoomExpenseDispatch,
} from "@/expenses/application/room-expense-version";

export const RECEIPT_ACCESS_KEY = /^[0-9]{44}$/;

export function confirmExpenseVersion(sealed: SealedExpenseVersion, ack: ExpenseAppendAck): Promise<ExpenseAppendAck> {
  return confirmAcknowledgedWrite(getAuthGeneration(), async () => {
    if (ack.expenseId !== sealed.expenseId || ack.versionNo !== sealed.versionNo) throw new RequestError("invalid_wire");
    const { state } = await loadLedgerThrough(sealed.groupId, ack.ledgerVersion);
    const record = state.expenses.get(ack.expenseId)?.versions.find(
      (version) => version.versionNo === ack.versionNo && version.seq === ack.ledgerVersion && version.authorId === sealed.authorId,
    );
    if (ack.versionNo !== 1 && (record?.versionHash === undefined || !equalBytes(record.versionHash, sealed.versionHash))) {
      throw new RequestError("invalid_wire");
    }
    assertConfirmed(record?.reason);
    return ack;
  });
}

function appendExpenseVersion(input: {
  auth: number;
  candidate: DecryptedExpenseVersion;
  content: ContentV1;
  sealed: SealedExpenseVersion;
  args: ExpenseVersionArgs;
}): Promise<ExpenseAppendAck> {
  assertWriteSession(input.auth);
  return appendStaged({
    show: showPendingFacts,
    auth: input.auth,
    groupId: input.sealed.groupId,
    fact: input.candidate,
    content: input.content,
    append: async () => {
      const ack = await sendExpenseDispatch(await prepareExpenseDispatch(input));
      assertWriteSession(input.auth);
      return confirmExpenseVersion(input.sealed, ack);
    },
  });
}

/**
 * An expense id this author already created is a retry the server acks with
 * the original append, so the fold as it stands now must not refuse it.
 */
function assertNewOrRetried(state: GroupLedgerState, candidate: DecryptedExpenseVersion): void {
  const prior = state.expenses.get(candidate.expenseId);
  if (prior === undefined) {
    assertValid(validateExpenseVersion(state, candidate));
    return;
  }
  const original = prior.versions.find(({ versionNo }) => versionNo === 1);
  if (original?.authorId !== candidate.authorId) throw new RequestError("invalid_argument");
}

function userIdsOf(money: MoneyV1): string[] {
  const ids: string[] = [];
  for (const participant of money.participants) {
    if (participant.kind === "user") ids.push(participant.userId);
  }
  return ids.sort();
}

function guestIdsOf(money: MoneyV1): string[] {
  const ids: string[] = [];
  for (const participant of money.participants) {
    if (participant.kind === "guest") ids.push(participant.guestId);
  }
  return ids;
}

function currentEntry(state: GroupLedgerState, expenseId: string): { current: ExpenseCurrentVersion; lastVersionNo: number } {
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

async function carriedContent(input: { groupId: string; expenseId: string; versionNo: number }): Promise<ContentV1> {
  const { groupId, expenseId, versionNo } = input;
  const auth = getAuthGeneration();
  const content = (await readCachedContents([expenseId])).get(expenseId)?.get(versionNo);
  if (content !== undefined) return content;
  const cachedEnvelope = (await readCachedEnvelopes(expenseId)).find((envelope) => envelope.versionNo === versionNo);
  assertWriteSession(auth);
  const history = await loadExpenseHistory(expenseId);
  assertWriteSession(auth);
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

function expenseVersionCandidate(input: {
  state: GroupLedgerState;
  groupId: string;
  expenseId: string;
  versionNo: number;
  authorId: string;
  authorGeneration: number;
  epoch: number;
  lifecycle: "active" | "deleted";
  money: MoneyV1;
  moneyJson: string;
}): DecryptedExpenseVersion {
  // The candidate seq is the local fold position used for validation only;
  // the server assigns the real seq at append time.
  return {
    kind: "expense_version",
    seq: input.state.lastSeq + 1,
    groupId: input.groupId,
    expenseId: input.expenseId,
    versionNo: input.versionNo,
    authorId: input.authorId,
    authorGeneration: input.authorGeneration,
    epoch: input.epoch,
    schemaVersion: 1,
    lifecycle: input.lifecycle,
    participantUserIds: userIdsOf(input.money),
    guestIds: guestIdsOf(input.money).sort(),
    money: input.money,
    moneyJson: input.moneyJson,
    signatureValid: true,
    createdAt: new Date().toISOString(),
  };
}

function expenseVersionMetadata(candidate: DecryptedExpenseVersion) {
  return {
    kind: candidate.kind,
    seq: candidate.seq,
    groupId: candidate.groupId,
    expenseId: candidate.expenseId,
    versionNo: candidate.versionNo,
    authorId: candidate.authorId,
    authorGeneration: candidate.authorGeneration,
    epoch: candidate.epoch,
    schemaVersion: candidate.schemaVersion,
    lifecycle: candidate.lifecycle,
    participantUserIds: candidate.participantUserIds,
    guestIds: candidate.guestIds,
    createdAt: candidate.createdAt,
  };
}

export function appendNewExpense(input: AppendNewExpenseInput): Promise<ExpenseAppendAck> {
  return withLedgerWrite(input.groupId, (auth) => appendNewExpenseOnce(input, auth));
}

async function appendNewExpenseOnce(input: AppendNewExpenseInput, auth: number): Promise<ExpenseAppendAck> {
  const account = accountOrThrow();
  if (input.receiptAccessKey !== null && !RECEIPT_ACCESS_KEY.test(input.receiptAccessKey)) {
    throw new RequestError("invalid_argument");
  }
  const ledger = await freshState(input.groupId);
  const built = buildFactPayloads({
    header: input.header,
    payload: input.payload,
    assignmentRoomId: input.assignmentRoomId,
    mintGuestId: () => crypto.randomUUID(),
  });
  assertWriteSession(auth);
  if (!built.ok) throw new RequestError("invalid_payload", { cause: built.issue });
  const { epoch, key } = await currentEpochKey(input.groupId);

  const candidate = expenseVersionCandidate({
    state: ledger.state,
    groupId: input.groupId,
    expenseId: input.expenseId,
    versionNo: 1,
    authorId: account.userId,
    authorGeneration: account.generation,
    epoch,
    lifecycle: "active",
    money: built.value.money,
    moneyJson: encodeMoneyV1(built.value.money),
  });
  assertNewOrRetried(ledger.state, candidate);

  const sealed = await sealExpenseVersion({
    metadata: expenseVersionMetadata(candidate),
    money: built.value.money,
    content: built.value.content,
    epochKey: key,
    signingKey: account.signingKey,
    prevHash: new Uint8Array(32),
  });

  const receiptDigest =
    input.receiptAccessKey === null
      ? undefined
      : await hmacSha256(account.receiptDigestKey, utf8(input.receiptAccessKey));

  return appendExpenseVersion({
    auth,
    candidate,
    content: built.value.content,
    sealed,
    args: expenseVersionArgs(sealed, {
      clientId: input.clientId,
      receiptDigest,
    }),
  });
}

type ExpenseIntent = EditIntent | DeleteIntent | RestoreIntent;

type ExpenseBase = {
  groupId: string;
  expenseId: string;
  versionNo: number;
  expectedVersionNo: number;
  lifecycle: "active" | "deleted";
  money: MoneyV1;
  moneyJson: string;
  content: ContentV1;
  prevHash: Uint8Array;
};

type ExpenseDispatch =
  | { kind: "direct"; args: ExpenseVersionArgs }
  | { kind: "room"; outer: RoomExpenseDispatch };

type FrozenExpense = {
  base: ExpenseBase;
  candidate: DecryptedExpenseVersion;
  sealed: SealedExpenseVersion;
  dispatch: ExpenseDispatch;
  epochRefused: boolean;
  ack: ExpenseAppendAck | null;
};

const expenseFrozen = new Map<string, FrozenExpense>();
const expenseFlights = new Map<string, Promise<ExpenseAppendAck>>();

onAuthGenerationChange(() => {
  expenseFrozen.clear();
});

export function appendExpenseEdit(intent: EditIntent): Promise<ExpenseAppendAck> {
  return joinFlight(expenseFlights, intent.intentId, async () => {
    try {
      return await sendExpenseIntent(intent, (state) => editBase(intent, state));
    } catch (error) {
      if (!(error instanceof RequestError && error.code === "stale_version")) throw error;
      const { state } = await freshState(intent.groupId);
      assertIntentScope(intent);
      const landed = await landedEdit(intent, state);
      if (landed === null) throw error;
      return landed;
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
): Promise<ExpenseAppendAck> {
  try {
    return await sendExpense(intent, buildBase);
  } catch (error) {
    if (!keepsFrozenWrite(error)) expenseFrozen.delete(intent.intentId);
    throw error;
  }
}

async function sendExpense(
  intent: ExpenseIntent,
  buildBase: (state: GroupLedgerState) => Promise<ExpenseBase>,
): Promise<ExpenseAppendAck> {
  assertIntentScope(intent);
  const { state } = await freshState(intent.groupId);
  assertIntentScope(intent);
  const held = expenseFrozen.get(intent.intentId);
  if (held !== undefined) {
    const landed = landedExpense(held, state);
    if (landed !== null) {
      expenseFrozen.delete(intent.intentId);
      return landed;
    }
  }
  const frozen = held ?? (await freezeExpense(intent, await buildBase(state), state));
  expenseFrozen.set(intent.intentId, frozen);
  const ack = await appendStaged({
    show: showPendingFacts,
    auth: intent.authGeneration,
    groupId: intent.groupId,
    fact: frozen.candidate,
    content: frozen.base.content,
    append: async () => {
      const sent = frozen.ack ?? (await dispatchExpense(intent, frozen));
      frozen.ack = sent;
      assertIntentScope(intent);
      return confirmExpenseVersion(frozen.sealed, sent);
    },
  });
  expenseFrozen.delete(intent.intentId);
  return ack;
}

function dispatchExpense(intent: ExpenseIntent, frozen: FrozenExpense): Promise<ExpenseAppendAck> {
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
    try {
      return await sendExpenseDispatch(frozen.dispatch);
    } catch (error) {
      frozen.epochRefused = isEpochRefusal(error);
      throw error;
    }
  });
}

async function resealExpense(intent: ExpenseIntent, frozen: FrozenExpense, state: GroupLedgerState): Promise<void> {
  const { candidate, sealed } = await sealExpense(intent, frozen.base, state);
  const args = expenseVersionArgs(sealed, { expectedVersionNo: frozen.base.expectedVersionNo });
  frozen.candidate = candidate;
  frozen.sealed = sealed;
  frozen.dispatch = frozen.dispatch.kind === "room"
    ? { kind: "room", outer: { ...frozen.dispatch.outer, p_version: args } }
    : { kind: "direct", args };
  frozen.epochRefused = false;
}

function landedExpense(frozen: FrozenExpense, state: GroupLedgerState): ExpenseAppendAck | null {
  const { base, candidate, sealed } = frozen;
  const occupant = state.expenses.get(base.expenseId)?.versions.find((version) => version.versionNo === base.versionNo);
  if (occupant === undefined) return null;
  if (occupant.authorId !== candidate.authorId || occupant.versionHash === undefined || !equalBytes(occupant.versionHash, sealed.versionHash)) {
    throw new RequestError("stale_version");
  }
  assertConfirmed(occupant.reason);
  return frozen.ack ?? { expenseId: base.expenseId, versionNo: base.versionNo, ledgerVersion: occupant.seq, eventId: null };
}

async function landedEdit(intent: EditIntent, state: GroupLedgerState): Promise<ExpenseAppendAck | null> {
  const { current, lastVersionNo } = currentEntry(state, intent.targetId);
  if (lastVersionNo !== intent.snapshot.expectedVersionNo + 1) return null;
  if (current.lifecycle !== "active" || current.authorId !== accountOrThrow().userId) return null;
  const built = buildFactPayloads({
    header: intent.snapshot.header,
    payload: intent.snapshot.payload,
    assignmentRoomId: current.money.assignmentRoomId,
    mintGuestId: () => crypto.randomUUID(),
  });
  if (!built.ok || encodeMoneyV1(built.value.money) !== current.moneyJson) return null;
  const stored = (await readCachedContents([intent.targetId])).get(intent.targetId)?.get(lastVersionNo);
  if (stored === undefined || encodeContentV1(stored) !== encodeContentV1(built.value.content)) return null;
  const occupant = state.expenses.get(intent.targetId)?.versions.find((version) => version.versionNo === lastVersionNo);
  if (occupant === undefined) return null;
  return { expenseId: intent.targetId, versionNo: lastVersionNo, ledgerVersion: occupant.seq, eventId: null };
}

async function freezeExpense(intent: ExpenseIntent, base: ExpenseBase, state: GroupLedgerState): Promise<FrozenExpense> {
  const { candidate, sealed } = await sealExpense(intent, base, state);
  const args = expenseVersionArgs(sealed, { expectedVersionNo: base.expectedVersionNo });
  const dispatch = await prepareExpenseDispatch({ auth: intent.authGeneration, candidate, content: base.content, args });
  return { base, candidate, sealed, dispatch, epochRefused: false, ack: null };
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
  assertValid(validateExpenseVersion(state, candidate));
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

async function prepareExpenseDispatch(input: {
  auth: number;
  candidate: DecryptedExpenseVersion;
  content: ContentV1;
  args: ExpenseVersionArgs;
}): Promise<ExpenseDispatch> {
  const money = input.candidate.money;
  const roomId = money?.assignmentRoomId;
  if (roomId && money && input.candidate.versionNo > 1) {
    const outer = await sealRoomExpenseVersion.call({ roomId, args: input.args, money, content: input.content, auth: input.auth });
    return { kind: "room", outer };
  }
  return { kind: "direct", args: input.args };
}

function sendExpenseDispatch(dispatch: ExpenseDispatch): Promise<ExpenseAppendAck> {
  return dispatch.kind === "room"
    ? dispatchRoomExpenseVersion(dispatch.outer)
    : rpc("append_expense_version", dispatch.args, decodeExpenseAppendAck);
}

async function editBase(intent: EditIntent, state: GroupLedgerState): Promise<ExpenseBase> {
  const { current, lastVersionNo } = currentEntry(state, intent.targetId);
  if (current.lifecycle === "deleted") throw new RequestError("expense_deleted");
  if (lastVersionNo !== intent.snapshot.expectedVersionNo) throw new RequestError("stale_version");
  const built = buildFactPayloads({
    header: intent.snapshot.header,
    payload: intent.snapshot.payload,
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

async function lifecycleBase(
  intent: DeleteIntent | RestoreIntent,
  lifecycle: "active" | "deleted",
  state: GroupLedgerState,
): Promise<ExpenseBase> {
  const { current, lastVersionNo } = currentEntry(state, intent.targetId);
  if (lifecycle === "active" && current.lifecycle !== "deleted") throw new RequestError("expense_not_deleted");
  const money = carryOverMoney(current);
  const content = await carriedContent({ groupId: intent.groupId, expenseId: intent.targetId, versionNo: current.versionNo });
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
