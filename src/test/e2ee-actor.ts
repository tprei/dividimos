import type { EpochProof } from "@/lib/e2ee/epoch-proof";
import type { GroupLedgerState } from "@/lib/ledger/facts/fold";
import type { WrapInput } from "@/lib/sync/keys";
import type { ExpenseAppendAck, SettlementAppendAck, SettlementVoidAck } from "@/lib/sync/ledger-append-args";
import type { ExpenseHistory } from "@/lib/sync/ledger-read";
import type {
  AppendExpenseDeletionInput, AppendExpenseEditInput, AppendExpenseRestoreInput,
  AppendNewExpenseInput, AppendSettlementInput, AppendSettlementVoidInput,
} from "@/lib/sync/ledger-write";
import { createActorKeyring, type ActorPublicKey } from "./e2ee-actor-keyring";
import { actorProjection, type ActorProjection } from "./e2ee-actor-projection";
import { createActorReader } from "./e2ee-actor-read";
import { openActorAccount, type ActorAccountOpenings, type ActorSession } from "./e2ee-actor-rpc";
import { createActorWriter, type PendingActorWrite } from "./e2ee-actor-write";

export type { ActorSession } from "./e2ee-actor-rpc";
export type { ActorProjection } from "./e2ee-actor-projection";
export type { PendingActorWrite } from "./e2ee-actor-write";

export interface E2eeActor {
  readonly userId: string;
  readonly client: ActorSession["client"];
  publicKey(): ActorPublicKey;
  bundle(): { generation: number; bundle: string };
  syncKeyrings(): Promise<void>;
  sync(groupId: string, throughSeq?: number): Promise<GroupLedgerState>;
  projection(groupId: string): ActorProjection;
  history(expenseId: string): Promise<ExpenseHistory>;
  createExpense(input: AppendNewExpenseInput): Promise<ExpenseAppendAck>;
  editExpense(input: AppendExpenseEditInput): Promise<ExpenseAppendAck>;
  deleteExpense(input: AppendExpenseDeletionInput): Promise<ExpenseAppendAck>;
  restoreExpense(input: AppendExpenseRestoreInput): Promise<ExpenseAppendAck>;
  recordSettlement(input: AppendSettlementInput): Promise<SettlementAppendAck>;
  voidSettlement(input: AppendSettlementVoidInput): Promise<SettlementVoidAck>;
  prepareExpense(input: AppendNewExpenseInput): Promise<PendingActorWrite<ExpenseAppendAck>>;
  prepareEdit(input: AppendExpenseEditInput): Promise<PendingActorWrite<ExpenseAppendAck>>;
  prepareDeletion(input: AppendExpenseDeletionInput): Promise<PendingActorWrite<ExpenseAppendAck>>;
  prepareRestore(input: AppendExpenseRestoreInput): Promise<PendingActorWrite<ExpenseAppendAck>>;
  prepareSettlement(input: AppendSettlementInput): Promise<PendingActorWrite<SettlementAppendAck>>;
  prepareVoid(input: AppendSettlementVoidInput): Promise<PendingActorWrite<SettlementVoidAck>>;
  prepareKeyring(input: { groupId: string; epoch: number; recipients: readonly ActorPublicKey[] }): Promise<{
    proof: EpochProof; wraps: WrapInput[];
  }>;
}

export async function openE2eeActor(session: ActorSession, openings: ActorAccountOpenings = new Map()): Promise<E2eeActor> {
  const { userId, client } = session;
  const account = await openActorAccount(session, openings);
  const ring = createActorKeyring(session, account);
  const reader = createActorReader(session, ring);
  const writer = createActorWriter(session, account, { ...reader, current: ring.current });

  return {
    userId, client,
    publicKey: () => ({ userId, generation: account.generation, encryptionPublicRaw: account.encryptionPublicRaw.slice() }),
    bundle: () => ({ generation: account.generation, bundle: account.bundle }),
    syncKeyrings: ring.sync,
    sync: reader.sync,
    history: reader.history,
    projection: (groupId) => actorProjection(reader.state(groupId)),
    createExpense: async (input) => (await writer.expense({ kind: "create", input })).confirm(),
    editExpense: async (input) => (await writer.expense({ kind: "edit", input })).confirm(),
    deleteExpense: async (input) => (await writer.expense({ kind: "lifecycle", input, lifecycle: "deleted" })).confirm(),
    restoreExpense: async (input) => (await writer.expense({ kind: "lifecycle", input, lifecycle: "active" })).confirm(),
    recordSettlement: async (input) => (await writer.settlement(input)).confirm(),
    voidSettlement: async (input) => (await writer.voidWrite(input)).confirm(),
    prepareExpense: (input) => writer.expense({ kind: "create", input }),
    prepareEdit: (input) => writer.expense({ kind: "edit", input }),
    prepareDeletion: (input) => writer.expense({ kind: "lifecycle", input, lifecycle: "deleted" }),
    prepareRestore: (input) => writer.expense({ kind: "lifecycle", input, lifecycle: "active" }),
    prepareSettlement: writer.settlement,
    prepareVoid: writer.voidWrite,
    prepareKeyring: ring.mint,
  };
}
