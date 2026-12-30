import {
  ACKS,
  account,
  baseState,
  CLIENT,
  confirmedLedger,
  epochKey,
  EXPENSE,
  fakeLedger,
  GROUP,
  HEADER,
  lastCallArgs,
  ME,
  newExpense,
  OTHER,
  PAYLOAD,
  respondWith,
  resetLedgerWriteTest,
  SORTED_IDS,
  state,
} from "@/test/ledger-write-test-support";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { equalBytes, fromPgBytea, toPgBytea, utf8 } from "@/shared/kernel/bytes";
import { hmacSha256 } from "@/keys/infrastructure/hash";
import {
  expenseVersionHash,
  openExpenseContent,
  openExpenseMoney,
  verifyExpenseChain,
} from "@/ledger/infrastructure/fact-envelope";
import { rpc } from "@/shared/backend/rpc";
import { showPendingFacts } from "@/groups/application/read-group";
import { RequestError } from "@/shared/kernel/request-error";
import { currentEpochKey } from "@/keys/application/load-group-keys";
import { optimisticLedgerState } from "@/ledger/application/pending-facts";
import { loadLedger, loadLedgerThrough } from "@/ledger/application/load-ledger";
import { useKeyStore } from "@/keys/application/keys-store";
import { expenseEnvelopeFromArgs, seedExpenseAtVersion1 } from "@/test/ledger-expense-write-test-support";
import { appendNewExpense } from "./append-expense";
import { appendExpenseDeletion } from "./change-expense";
import { newDeleteIntent } from "@/ledger/application/write-intent";
import { currentSession, startNewSession } from "@/shared/backend/session";

describe("ledger-write", () => {
  beforeEach(resetLedgerWriteTest);

  it("seals version 1 so it opens back to the same money and verifies with the account key", async () => {
    const ack = await appendNewExpense({
      ...newExpense(),
      header: HEADER,
      payload: PAYLOAD,
      assignmentRoomId: null,
      receiptAccessKey: null,
    });

    expect(ack).toEqual({ expenseId: EXPENSE, versionNo: 1, ledgerVersion: 7, eventId: 41 });
    expect(vi.mocked(loadLedgerThrough).mock.calls).toEqual([[GROUP, 7]]);

    const args = lastCallArgs();
    expect(args.p_client_id).toBe(CLIENT);
    expect(args.p_version_no).toBe(1);
    expect(args.p_expected_version_no).toBeUndefined();
    expect(args.p_epoch).toBe(1);
    expect(args.p_author_generation).toBe(1);
    expect(args.p_schema_version).toBe(1);
    expect(args.p_lifecycle).toBe("active");
    expect(args.p_participant_user_ids).toEqual(SORTED_IDS);
    expect(args.p_guest_ids).toEqual([]);
    expect(args.p_prev_hash).toBe(toPgBytea(new Uint8Array(32)));
    expect(args.p_receipt_digest).toBeUndefined();

    const envelope = await expenseEnvelopeFromArgs(args, {
      versionNo: 1,
      lifecycle: "active",
      participantUserIds: SORTED_IDS,
    });
    const opened = await openExpenseMoney(envelope, epochKey, account.identityPublicRaw);
    expect(opened.signatureValid).toBe(true);
    expect(opened.money).toEqual({
      v: 1,
      expenseType: "single_amount",
      totalCents: 1000,
      participants: [
        { kind: "user", userId: ME },
        { kind: "user", userId: OTHER },
      ],
      shares: [500, 500],
      payers: [{ participantIndex: 0, amountCents: 1000 }],
      assignmentRoomId: null,
    });
    const content = await openExpenseContent(envelope, envelope.contentCt, epochKey);
    expect(content.title).toBe("Almoço");
    expect(await expenseVersionHash(envelope)).toEqual(fromPgBytea(args.p_version_hash as string));
    expect(await verifyExpenseChain([envelope])).toBe(true);
  });

  it("mints guest ids into the money and reports them in p_guest_ids", async () => {
    await appendNewExpense({
      ...newExpense(),
      header: HEADER,
      payload: {
        ...PAYLOAD,
        participants: [
          { kind: "user", userId: ME },
          { kind: "user", userId: OTHER },
          { kind: "guest", guestId: null, displayName: "Bia" },
        ],
        shares: [400, 400, 200],
      },
      assignmentRoomId: null,
      receiptAccessKey: null,
    });

    const args = lastCallArgs();
    const guestIds = args.p_guest_ids as string[];
    expect(guestIds).toHaveLength(1);

    const envelope = await expenseEnvelopeFromArgs(args, {
      versionNo: 1,
      lifecycle: "active",
      participantUserIds: SORTED_IDS,
    });
    const opened = await openExpenseMoney(envelope, epochKey, account.identityPublicRaw);
    expect(opened.signatureValid).toBe(true);
    expect(opened.money?.participants[2]).toEqual({
      kind: "guest",
      guestId: guestIds[0],
      displayName: "Bia",
    });
  });

  it("sends an HMAC receipt digest for v1 with a receipt key and none without", async () => {
    const chave = "3".repeat(44);
    await appendNewExpense({
      ...newExpense(),
      header: HEADER,
      payload: PAYLOAD,
      assignmentRoomId: null,
      receiptAccessKey: chave,
    });
    let args = lastCallArgs();
    const digest = fromPgBytea(args.p_receipt_digest as string);
    expect(digest).toEqual(await hmacSha256(account.receiptDigestKey, utf8(chave)));
    expect(equalBytes(digest, utf8(chave))).toBe(false);

    await appendNewExpense({
      ...newExpense(),
      header: HEADER,
      payload: PAYLOAD,
      assignmentRoomId: null,
      receiptAccessKey: null,
    });
    args = lastCallArgs();
    expect(args.p_receipt_digest).toBeUndefined();
  });

  it("syncs before validating and waits for its own fact after the ack", async () => {
    await appendNewExpense({
      ...newExpense(),
      header: HEADER,
      payload: PAYLOAD,
      assignmentRoomId: null,
      receiptAccessKey: null,
    });

    expect(vi.mocked(loadLedger).mock.calls).toEqual([[GROUP]]);
    expect(vi.mocked(loadLedger).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(rpc).mock.invocationCallOrder[0]);
    expect(vi.mocked(loadLedgerThrough).mock.calls).toEqual([[GROUP, 7]]);
  });

  it("refuses to write into a group whose fold is blocked", async () => {
    vi.mocked(loadLedger).mockResolvedValue(fakeLedger(state, 3));
    await expect(
      appendNewExpense({
        ...newExpense(),
        header: HEADER,
        payload: PAYLOAD,
        assignmentRoomId: null,
        receiptAccessKey: null,
      }),
    ).rejects.toMatchObject({ code: "group_locked" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
  });

  it("rejects a malformed receipt key before any I/O", async () => {
    await expect(
      appendNewExpense({
        ...newExpense(),
        header: HEADER,
        payload: PAYLOAD,
        assignmentRoomId: null,
        receiptAccessKey: "1234 5678",
      }),
    ).rejects.toMatchObject({ code: "invalid_argument" });
    expect(vi.mocked(loadLedger).mock.calls).toHaveLength(0);
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
  });

  it("reports fact_rejected when its own fact folds invalid", async () => {
    const folded = baseState();
    folded.lastSeq = 7;
    folded.expenses.set(EXPENSE, {
      creatorId: null,
      createdAt: null,
      v1AssignmentRoomId: null,
      lastVersionNo: 1,
      versions: [
        { seq: 7, versionNo: 1, valid: false, reason: "bad_signature", lifecycle: "active", authorId: ME, money: null },
      ],
      current: null,
      invalidLatest: true,
      unsupported: false,
    });
    vi.mocked(loadLedgerThrough).mockResolvedValue(fakeLedger(folded));
    await expect(
      appendNewExpense({
        ...newExpense(),
        header: HEADER,
        payload: PAYLOAD,
        assignmentRoomId: null,
        receiptAccessKey: null,
      }),
    ).rejects.toMatchObject({ code: "fact_rejected", cause: "bad_signature" });
  });

  it("does not confirm another author's version even when its identity and seq match the ack", async () => {
    vi.mocked(loadLedgerThrough).mockImplementation(async (groupId, seq) => {
      const ledger = await confirmedLedger(groupId, seq);
      const version = ledger.state.expenses.get(EXPENSE)?.versions[0];
      if (version === undefined) throw new Error("Missing expense slot");
      version.authorId = OTHER;
      return ledger;
    });
    await expect(
      appendNewExpense({
        ...newExpense(),
        header: HEADER,
        payload: PAYLOAD,
        assignmentRoomId: null,
        receiptAccessKey: null,
      }),
    ).rejects.toMatchObject({ code: "write_unconfirmed" });
  });

  it.each([["network"], ["keys_rate_limited"], ["group_locked"], ["invalid_wire"]] as const)(
    "reports %s while confirming after the expense ack as write_unconfirmed",
    async (code) => {
      vi.mocked(loadLedgerThrough).mockRejectedValueOnce(new RequestError(code));
      await expect(
        appendNewExpense({
          ...newExpense(),
          header: HEADER,
          payload: PAYLOAD,
          assignmentRoomId: null,
          receiptAccessKey: null,
        }),
      ).rejects.toMatchObject({ code: "write_unconfirmed" });
      expect(vi.mocked(rpc).mock.calls).toHaveLength(1);
    },
  );

  it("resends the same expense under the same ids after a benign confirmation outage", async () => {
    vi.mocked(loadLedgerThrough).mockRejectedValueOnce(new RequestError("network"));
    const send = () =>
      appendNewExpense({
        ...newExpense(),
        header: HEADER,
        payload: PAYLOAD,
        assignmentRoomId: null,
        receiptAccessKey: null,
      });
    await expect(send()).rejects.toMatchObject({ code: "write_unconfirmed" });
    const first = lastCallArgs();

    await expect(send()).resolves.toEqual({ expenseId: EXPENSE, versionNo: 1, ledgerVersion: 7, eventId: 41 });
    const second = lastCallArgs();
    expect(second.p_client_id).toBe(first.p_client_id);
    expect(second.p_expense_id).toBe(first.p_expense_id);
    expect(second.p_version_no).toBe(first.p_version_no);
    expect(vi.mocked(rpc).mock.calls).toHaveLength(2);
    const moneys = await Promise.all(
      [first, second].map(async (args) => {
        const envelope = await expenseEnvelopeFromArgs(args, {
          versionNo: args.p_version_no as number,
          lifecycle: "active",
          participantUserIds: SORTED_IDS,
        });
        return (await openExpenseMoney(envelope, epochKey, account.identityPublicRaw)).money;
      }),
    );
    expect(moneys[1]).toEqual(moneys[0]);
  });

  it("reports unauthenticated instead of write_unconfirmed when the session ends before the confirmation", async () => {
    respondWith({
      append_expense_version: () => {
        startNewSession();
        return ACKS.append_expense_version();
      },
    });
    await expect(
      appendNewExpense({
        ...newExpense(),
        header: HEADER,
        payload: PAYLOAD,
        assignmentRoomId: null,
        receiptAccessKey: null,
      }),
    ).rejects.toMatchObject({ code: "unauthenticated" });
    expect(vi.mocked(loadLedgerThrough).mock.calls).toHaveLength(0);
  });

  it("reports unauthenticated instead of write_unconfirmed when the session ends during the confirmation", async () => {
    vi.mocked(loadLedgerThrough).mockImplementationOnce(async () => {
      startNewSession();
      throw new RequestError("network");
    });
    await expect(
      appendNewExpense({
        ...newExpense(),
        header: HEADER,
        payload: PAYLOAD,
        assignmentRoomId: null,
        receiptAccessKey: null,
      }),
    ).rejects.toMatchObject({ code: "unauthenticated" });
  });

  it("throws unauthenticated without an account and group_locked without the epoch key", async () => {
    useKeyStore.getState().setAccount(null);
    await expect(
      appendNewExpense({
        ...newExpense(),
        header: HEADER,
        payload: PAYLOAD,
        assignmentRoomId: null,
        receiptAccessKey: null,
      }),
    ).rejects.toMatchObject({ code: "unauthenticated" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);

    useKeyStore.getState().setAccount(account);
    vi.mocked(currentEpochKey).mockRejectedValue(new RequestError("group_locked"));
    await expect(
      appendNewExpense({
        ...newExpense(),
        header: HEADER,
        payload: PAYLOAD,
        assignmentRoomId: null,
        receiptAccessKey: null,
      }),
    ).rejects.toMatchObject({ code: "group_locked" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
  });

  it("sends a retry of its own created expense and refuses another author's id before any request", async () => {
    await seedExpenseAtVersion1();
    respondWith({
      append_expense_version: () => ({ expenseId: EXPENSE, versionNo: 1, ledgerVersion: 1, eventId: null }),
    });
    vi.mocked(loadLedgerThrough).mockResolvedValue(fakeLedger(state));
    const retry = { ...newExpense(), header: HEADER, payload: PAYLOAD, assignmentRoomId: null, receiptAccessKey: null };

    await expect(appendNewExpense(retry)).resolves.toEqual({
      expenseId: EXPENSE,
      versionNo: 1,
      ledgerVersion: 1,
      eventId: null,
    });
    expect(lastCallArgs().p_client_id).toBe(CLIENT);

    const entry = state.expenses.get(EXPENSE);
    if (!entry) throw new Error("seed missing");
    entry.versions = entry.versions.map((version) => ({ ...version, authorId: OTHER }));
    vi.mocked(rpc).mockClear();
    await expect(appendNewExpense(retry)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
  });

  it("shows a sealed version over the confirmed fold until the server confirms it", async () => {
    let shown: number | undefined;
    respondWith({
      append_expense_version: () => {
        shown = optimisticLedgerState(state).expenses.get(EXPENSE)?.current?.money.totalCents;
        return ACKS.append_expense_version();
      },
    });

    await appendNewExpense({
      ...newExpense(),
      header: HEADER,
      payload: PAYLOAD,
      assignmentRoomId: null,
      receiptAccessKey: null,
    });

    expect(shown).toBe(1000);
    expect(optimisticLedgerState(state).expenses.has(EXPENSE)).toBe(false);
    expect(vi.mocked(showPendingFacts).mock.calls).toEqual([[GROUP, currentSession()]]);
  });

  it("drops a refused version from the overlay and republishes the confirmed fold", async () => {
    await seedExpenseAtVersion1();
    vi.mocked(showPendingFacts).mockClear();
    let shown: string | undefined;
    respondWith({
      append_expense_version: () => {
        shown = optimisticLedgerState(state).expenses.get(EXPENSE)?.current?.lifecycle;
        throw new RequestError("stale_version");
      },
    });

    await expect(appendExpenseDeletion(newDeleteIntent({ groupId: GROUP, expenseId: EXPENSE }))).rejects.toMatchObject({
      code: "stale_version",
    });

    expect(shown).toBe("deleted");
    expect(optimisticLedgerState(state).expenses.get(EXPENSE)?.current?.lifecycle).toBe("active");
    expect(vi.mocked(showPendingFacts).mock.calls).toEqual([
      [GROUP, currentSession()],
      [GROUP, currentSession()],
    ]);
  });
});
