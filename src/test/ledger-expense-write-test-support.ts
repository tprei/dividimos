import {
  account,
  baseState,
  CREATED_AT,
  EXPENSE,
  epochKey,
  fakeLedger,
  HEADER,
  lastCallArgs,
  ME,
  newExpense,
  PAYLOAD,
  SORTED_IDS,
  setLedgerWriteTestState,
} from "./ledger-write-test-support";
import { expect, vi } from "vitest";
import { fromPgBytea } from "@/lib/e2ee/bytes";
import { sha256 } from "@/lib/e2ee/hash";
import {
  openExpenseContent,
  openExpenseMoney,
  type SealedExpenseVersion,
} from "@/lib/ledger/facts/envelope";
import type { MoneyV1 } from "@/lib/ledger/facts/types";
import { loadContents, loadExpenseEnvelopes } from "@/lib/sync/ledger-cache";
import { syncGroupLedger } from "@/lib/sync/ledger-read";
import { appendNewExpense } from "@/lib/sync/ledger-write";

export async function expenseEnvelopeFromArgs(
  args: Record<string, unknown>,
  input: { versionNo: number; lifecycle: "active" | "deleted"; participantUserIds: string[] },
): Promise<SealedExpenseVersion> {
  const contentCt = fromPgBytea(args.p_content_ct as string);
  return {
    kind: "expense_version",
    seq: 1,
    groupId: args.p_group_id as string,
    expenseId: args.p_expense_id as string,
    versionNo: input.versionNo,
    authorId: account.userId,
    authorGeneration: account.generation,
    epoch: 1,
    schemaVersion: 1,
    lifecycle: input.lifecycle,
    participantUserIds: input.participantUserIds,
    guestIds: Array.isArray(args.p_guest_ids) ? args.p_guest_ids : [],
    createdAt: new Date().toISOString(),
    moneyCt: fromPgBytea(args.p_money_ct as string),
    contentCt,
    contentHash: await sha256(contentCt),
    prevHash: fromPgBytea(args.p_prev_hash as string),
    signature: fromPgBytea(args.p_signature as string),
    versionHash: fromPgBytea(args.p_version_hash as string),
  };
}

export async function seedExpenseAtVersion1() {
  await appendNewExpense({ ...newExpense(), header: HEADER, payload: PAYLOAD, assignmentRoomId: null, receiptAccessKey: null });
  const envelope = await expenseEnvelopeFromArgs(lastCallArgs(), {
    versionNo: 1,
    lifecycle: "active",
    participantUserIds: SORTED_IDS,
  });
  const opened = await openExpenseMoney(envelope, epochKey, account.identityPublicRaw);
  expect(opened.signatureValid).toBe(true);
  expect(opened.money).not.toBeNull();
  const content = await openExpenseContent(envelope, envelope.contentCt, epochKey);

  const state = baseState();
  setLedgerWriteTestState(state);
  state.lastSeq = 1;
  state.expenses.set(EXPENSE, {
    creatorId: ME,
    createdAt: CREATED_AT,
    v1AssignmentRoomId: null,
    lastVersionNo: 1,
    versions: [{ seq: 1, versionNo: 1, valid: true, reason: null, lifecycle: "active", authorId: ME }],
    current: {
      versionNo: 1,
      lifecycle: "active",
      authorId: ME,
      createdAt: CREATED_AT,
      money: opened.money as MoneyV1,
      moneyJson: opened.moneyJson as string,
      participantUserIds: SORTED_IDS,
    },
    invalidLatest: false,
    unsupported: false,
  });
  vi.mocked(syncGroupLedger).mockResolvedValue(fakeLedger(state));
  vi.mocked(loadExpenseEnvelopes).mockResolvedValue([envelope]);
  vi.mocked(loadContents).mockResolvedValue(new Map([[EXPENSE, new Map([[1, content]])]]));
  return { envelope, opened, content };
}
