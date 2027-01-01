import { equalBytes, utf8 } from "@/shared/kernel/bytes";
import { hmacSha256 } from "@/keys/infrastructure/hash";
import { buildFactPayloads } from "@/ledger/domain/build-facts";
import { encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import {
  sealExpenseVersion,
  sealSettlement,
  sealSettlementVoid,
  type ExpenseEnvelope,
} from "@/ledger/infrastructure/fact-envelope";
import { sealSettlementBill } from "@/ledger/infrastructure/settlement-bill";
import type { GroupLedgerState } from "@/ledger/domain/fold";
import { validateSettlementVoid, type FactValidation } from "@/ledger/domain/fact-rules";
import { checkNewExpenseVersion, checkNewSettlement } from "@/ledger/domain/new-fact-rules";
import type { ExpenseContent, MoneyV1, SettlementMoneyV1 } from "@/ledger/domain/facts";
import { RequestError, type RequestErrorCode } from "@/shared/kernel/request-error";
import {
  decodeExpenseAppendAck,
  decodeSettlementAppendAck,
  decodeSettlementVoidAck,
  expenseVersionArgs,
  billSettlementArgs,
  settlementArgs,
  settlementVoidArgs,
  type ExpenseAppendAck,
  type ExpenseVersionArgs,
} from "@/ledger/infrastructure/append-wire";
import type { ExpenseHistory } from "@/ledger/application/load-ledger";
import type {
  AppendNewExpenseInput,
  AppendExpenseEditInput,
  AppendExpenseDeletionInput,
  AppendExpenseRestoreInput,
  AppendSettlementInput,
  AppendSettlementVoidInput,
} from "@/ledger/application/write-inputs";
import type { ExpenseStatus } from "@/ledger/domain/expense-record";
import { actorRpcValue, type ActorAccount, type ActorSession } from "./e2ee-actor-rpc";

export type PendingActorWrite<T> = { send(): Promise<T> };

export type PreparedActorWrite<T, A> = PendingActorWrite<T> & { args: A };

type WriterLedger = {
  sync(groupId: string, throughSeq?: number): Promise<GroupLedgerState>;
  history(expenseId: string): Promise<ExpenseHistory>;
  envelope(groupId: string, expenseId: string): ReadonlyMap<number, ExpenseEnvelope> | undefined;
  current(groupId: string): { epoch: number; key: CryptoKey };
};

export type ExpenseWrite =
  | { kind: "create"; input: AppendNewExpenseInput }
  | { kind: "edit"; input: AppendExpenseEditInput }
  | { kind: "lifecycle"; input: AppendExpenseDeletionInput | AppendExpenseRestoreInput; lifecycle: ExpenseStatus };

type ExpenseAppend = (args: ExpenseVersionArgs) => Promise<ExpenseAppendAck>;

const preflightCodes: Partial<Record<string, RequestErrorCode>> = {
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
  guest_already_claimed: "guest_claimed",
  person_listed_twice: "duplicate_participant",
  guest_would_be_owed: "guest_would_be_owed",
};

function assertValid(verdict: FactValidation) {
  if (!verdict.ok)
    throw new RequestError(preflightCodes[verdict.reason] ?? "invalid_payload", { cause: verdict.reason });
}

function assertConfirmed(reason: string | null | undefined) {
  if (reason === undefined) throw new RequestError("invalid_wire");
  if (reason !== null) throw new RequestError("fact_rejected", { cause: reason });
}

export function createActorWriter({ client, userId }: ActorSession, account: ActorAccount, ledger: WriterLedger) {
  const { signingKey, generation } = account;
  const appendExpenseVersion: ExpenseAppend = async (args) =>
    actorRpcValue(await client.rpc("append_expense_version", args), decodeExpenseAppendAck);

  async function expense(write: ExpenseWrite, append = appendExpenseVersion) {
    const { groupId, expenseId } = write.input;
    const state = await ledger.sync(groupId);
    const { epoch, key } = ledger.current(groupId);
    const stored = ledger.envelope(groupId, expenseId);
    const entry = state.expenses.get(expenseId);
    const expectedVersionNo = write.kind === "create" ? undefined : entry?.lastVersionNo;
    const current = entry?.current;
    let prevHash: Uint8Array = new Uint8Array(32);
    if (write.kind !== "create") {
      if (expectedVersionNo === undefined) throw new RequestError("expense_not_found");
      if (write.kind === "edit" && write.input.expectedVersionNo !== expectedVersionNo)
        throw new RequestError("stale_version");
      const head = stored?.get(expectedVersionNo);
      if (head === undefined) throw new RequestError("stale_version");
      prevHash = head.versionHash;
    }

    let money: MoneyV1;
    let content: ExpenseContent;
    if (write.kind === "lifecycle") {
      if (!current) throw new RequestError("invalid_payload");
      if (write.lifecycle === "active" && current.lifecycle !== "deleted") {
        throw new RequestError("expense_not_deleted");
      }
      const envelope = stored?.get(current.versionNo);
      const history = await ledger.history(expenseId);
      const openedContent = history.contents.get(current.versionNo);
      const contentHash = history.contentHashes.get(current.versionNo);
      const matchingVersion = history.versions.find((version) => version.versionNo === current.versionNo);
      if (
        !envelope ||
        !openedContent ||
        !contentHash ||
        !equalBytes(contentHash, envelope.contentHash) ||
        matchingVersion?.groupId !== groupId ||
        matchingVersion.moneyJson !== current.moneyJson
      ) {
        throw new RequestError("invalid_wire");
      }
      money = current.money;
      content = openedContent;
    } else {
      const built = buildFactPayloads({
        header: write.input.header,
        payload: write.input.payload,
        assignmentRoomId:
          write.kind === "create" ? write.input.assignmentRoomId : (current?.money.assignmentRoomId ?? null),
        mintGuestId: () => crypto.randomUUID(),
      });
      if (!built.ok) throw new RequestError("invalid_payload", { cause: built.issue });
      ({ money, content } = built.value);
    }
    const moneyJson = encodeMoneyV1(money);
    if (write.kind === "lifecycle" && moneyJson !== current?.moneyJson) throw new RequestError("invalid_wire");
    const receipt = write.kind === "create" ? write.input.receiptAccessKey : null;
    if (receipt !== null && !/^[0-9]{44}$/.test(receipt)) throw new RequestError("invalid_argument");
    const metadata = {
      kind: "expense_version" as const,
      groupId,
      expenseId,
      seq: state.lastSeq + 1,
      versionNo: (expectedVersionNo ?? 0) + 1,
      authorId: userId,
      authorGeneration: generation,
      epoch,
      schemaVersion: 1,
      lifecycle: write.kind === "lifecycle" ? write.lifecycle : ("active" as const),
      participantUserIds: money.participants.flatMap((p) => (p.kind === "user" ? [p.userId] : [])).sort(),
      guestIds: money.participants.flatMap((p) => (p.kind === "guest" ? [p.guestId] : [])).sort(),
      createdAt: new Date().toISOString(),
    };
    const sealed = await sealExpenseVersion({ metadata, money, content, epochKey: key, signingKey, prevHash });
    const args = expenseVersionArgs(sealed, {
      expectedVersionNo,
      clientId: write.kind === "create" ? write.input.clientId : undefined,
      receiptDigest: receipt === null ? undefined : await hmacSha256(account.receiptDigestKey, utf8(receipt)),
    });
    const send = () => append(args);
    return {
      args,
      send,
      async confirm() {
        if (!(write.kind === "create" && entry)) {
          assertValid(checkNewExpenseVersion(state, { ...metadata, money, moneyJson, signatureValid: true }));
        }
        const ack = await send();
        if (ack.expenseId !== expenseId || ack.versionNo !== metadata.versionNo) throw new RequestError("invalid_wire");
        const confirmed = await ledger.sync(groupId, ack.ledgerVersion);
        const record = confirmed.expenses
          .get(expenseId)
          ?.versions.find((v) => v.seq === ack.ledgerVersion && v.versionNo === ack.versionNo && v.authorId === userId);
        if (ack.versionNo > 1 && (!record?.versionHash || !equalBytes(record.versionHash, sealed.versionHash))) {
          throw new RequestError("invalid_wire");
        }
        assertConfirmed(record?.reason);
        return ack;
      },
    };
  }

  async function settlement(input: AppendSettlementInput) {
    const { groupId, settlementId, operationId, fromKind, fromId, toUserId, amountCents, allowOverpay } = input;
    const { billExpenseId } = input;
    const state = await ledger.sync(groupId);
    const { epoch, key } = ledger.current(groupId);
    const metadata = {
      kind: "settlement" as const,
      groupId,
      settlementId,
      operationId,
      fromKind,
      fromId,
      toUserId,
      seq: state.lastSeq + 1,
      authorId: userId,
      authorGeneration: generation,
      epoch,
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
    };
    const money: SettlementMoneyV1 = { v: 1, amountCents, allowOverpay };
    const sealed = await sealSettlement({ metadata, money, epochKey: key, signingKey });
    const args =
      billExpenseId === undefined
        ? settlementArgs(sealed, money.allowOverpay)
        : billSettlementArgs(
            sealed,
            money.allowOverpay,
            await sealSettlementBill({
              scope: metadata,
              expenseId: billExpenseId,
              epochKey: key,
              signingKey,
            }),
          );
    const send = async () => actorRpcValue(await client.rpc("append_settlement", args), decodeSettlementAppendAck);
    return {
      args,
      send,
      async confirm() {
        if (![...state.settlements.values()].some((prior) => prior.operationId === operationId)) {
          assertValid(checkNewSettlement(state, { ...metadata, money, signatureValid: true, allowOverpay }));
        }
        const ack = await send();
        if (ack.eventId !== null && ack.settlementId !== settlementId) throw new RequestError("invalid_wire");
        const confirmed = await ledger.sync(groupId, ack.ledgerVersion);
        const record = confirmed.settlements.get(ack.settlementId);
        assertConfirmed(
          record?.seq === ack.ledgerVersion &&
            record.operationId === operationId &&
            record.authorId === userId &&
            record.fromKind === fromKind &&
            record.fromId === fromId &&
            record.toUserId === toUserId
            ? record.reason
            : undefined,
        );
        return ack;
      },
    };
  }

  async function voidWrite({ groupId, settlementId }: AppendSettlementVoidInput) {
    const state = await ledger.sync(groupId);
    const metadata = {
      kind: "settlement_void" as const,
      groupId,
      settlementId,
      seq: state.lastSeq + 1,
      authorId: userId,
      authorGeneration: generation,
      createdAt: new Date().toISOString(),
    };
    const args = settlementVoidArgs(await sealSettlementVoid({ metadata, signingKey }));
    const send = async () => actorRpcValue(await client.rpc("append_settlement_void", args), decodeSettlementVoidAck);
    return {
      args,
      send,
      async confirm() {
        assertValid(validateSettlementVoid(state, { ...metadata, signatureValid: true }));
        const ack = await send();
        const confirmed = await ledger.sync(groupId, ack.ledgerVersion);
        const verdict = confirmed.voidVerdicts.get(ack.ledgerVersion);
        if (verdict?.ok === false) assertConfirmed(verdict.reason);
        const record = confirmed.settlements.get(settlementId);
        assertConfirmed(
          verdict?.ok && record?.voidSeq === ack.ledgerVersion && record.voidedBy === userId ? null : undefined,
        );
        return ack;
      },
    };
  }

  return { expense, settlement, voidWrite };
}
