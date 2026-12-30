import {
  account,
  baseState,
  callArgs,
  confirmedSettlement,
  CREATED_AT,
  type DecodeFn,
  EXPENSE,
  epochKey,
  fakeLedger,
  GROUP,
  GUEST,
  lastCallArgs,
  ME,
  OPERATION,
  OTHER,
  respondWith,
  resetLedgerWriteTest,
  SETTLEMENT,
  state,
} from "@/test/ledger-write-test-support";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fromPgBytea } from "@/shared/kernel/bytes";
import { MAX_EXPENSE_CENTS } from "@/shared/kernel/cents";
import {
  openSettlement,
  sealSettlementVoid,
  verifySettlementVoid,
  type SettlementVoidEnvelope,
  type StoredSettlementEnvelope,
} from "@/ledger/infrastructure/fact-envelope";
import { openSettlementBill } from "@/ledger/infrastructure/settlement-bill";
import { rpc } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { type CachedFact, readCachedFactsAt } from "@/ledger/infrastructure/ledger-cache";
import { optimisticLedgerState } from "@/ledger/application/pending-facts";
import { loadLedger, loadLedgerThrough } from "@/ledger/application/load-ledger";
import { appendSettlement, appendSettlementVoid } from "./append-payment";
import { newVoidIntent } from "@/ledger/application/write-intent";

function settlementEnvelopeFromArgs(args: Record<string, unknown>): StoredSettlementEnvelope {
  return {
    kind: "settlement",
    seq: 1,
    groupId: args.p_group_id as string,
    settlementId: args.p_settlement_id as string,
    operationId: args.p_operation_id as string,
    fromKind: args.p_from_kind as "user" | "guest",
    fromId: args.p_from_id as string,
    toUserId: args.p_to_user_id as string,
    authorId: account.userId,
    authorGeneration: account.generation,
    epoch: 1,
    schemaVersion: 1,
    allowOverpay: args.p_allow_overpay === true,
    bill: null,
    moneyCt: fromPgBytea(args.p_money_ct as string),
    signature: fromPgBytea(args.p_signature as string),
    createdAt: new Date().toISOString(),
  };
}

function cachedVoid(seq: number, authorId: string, authorGeneration: number, signature: Uint8Array): CachedFact {
  return {
    kind: "settlement_void",
    envelope: {
      kind: "settlement_void",
      seq,
      groupId: GROUP,
      settlementId: SETTLEMENT,
      authorId,
      authorGeneration,
      createdAt: CREATED_AT,
      signature,
    },
  };
}

describe("ledger-write", () => {
  beforeEach(resetLedgerWriteTest);

  it("refuses a settlement overpay without the flag and passes a covered one", async () => {
    state.rawNets.set(`user:${ME}`, -500);
    state.rawNets.set(`user:${OTHER}`, 500);

    await expect(
      appendSettlement({
        groupId: GROUP,
        settlementId: SETTLEMENT,
        operationId: OPERATION,
        fromKind: "user",
        fromId: ME,
        toUserId: OTHER,
        amountCents: 600,
        allowOverpay: false,
      }),
    ).rejects.toMatchObject({ code: "amount_exceeds_debt", cause: "settlement_overpay" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);

    const ack = await appendSettlement({
      groupId: GROUP,
      settlementId: SETTLEMENT,
      operationId: OPERATION,
      fromKind: "user",
      fromId: ME,
      toUserId: OTHER,
      amountCents: 500,
      allowOverpay: false,
    });
    expect(ack).toEqual({ settlementId: SETTLEMENT, ledgerVersion: 8, eventId: 42 });

    const args = lastCallArgs();
    expect(args.p_from_kind).toBe("user");
    expect(args.p_operation_id).toBe(OPERATION);
    expect(args.p_allow_overpay).toBe(false);
    const envelope = settlementEnvelopeFromArgs(args);
    const opened = await openSettlement(envelope, epochKey, account.identityPublicRaw);
    expect(opened.signatureValid).toBe(true);
    expect(opened.money).toEqual({ v: 1, amountCents: 500, allowOverpay: false });
  });

  it("sends the sealed bill link beside unchanged money, and nothing extra without a bill", async () => {
    state.rawNets.set(`user:${ME}`, -500);
    state.rawNets.set(`user:${OTHER}`, 500);
    const payment = {
      groupId: GROUP,
      settlementId: SETTLEMENT,
      operationId: OPERATION,
      fromKind: "user" as const,
      fromId: ME,
      toUserId: OTHER,
      amountCents: 500,
      allowOverpay: false,
    };

    await appendSettlement({ ...payment, billExpenseId: EXPENSE });

    const args = lastCallArgs();
    expect(Object.keys(args)).toHaveLength(14);
    const envelope = settlementEnvelopeFromArgs(args);
    await expect(
      openSettlementBill({
        scope: envelope,
        sealed: { ct: fromPgBytea(args.p_bill_ct as string), signature: fromPgBytea(args.p_bill_signature as string) },
        epochKey,
        identityPublicRaw: account.identityPublicRaw,
      }),
    ).resolves.toBe(EXPENSE);
    const opened = await openSettlement({ ...envelope, bill: null }, epochKey, account.identityPublicRaw);
    expect(opened.money).toEqual({ v: 1, amountCents: 500, allowOverpay: false });

    await appendSettlement(payment);

    expect(Object.keys(lastCallArgs())).toHaveLength(12);
    expect(lastCallArgs()).not.toHaveProperty("p_bill_ct");
  });

  it("acks a retry carrying a bill when the first try landed without one", async () => {
    state.settlements.set(SETTLEMENT, confirmedSettlement());
    respondWith({ append_settlement: () => ({ settlementId: SETTLEMENT, ledgerVersion: 8, eventId: null }) });

    await expect(
      appendSettlement({
        groupId: GROUP,
        settlementId: SETTLEMENT,
        operationId: OPERATION,
        fromKind: "user",
        fromId: ME,
        toUserId: OTHER,
        amountCents: 500,
        allowOverpay: false,
        billExpenseId: EXPENSE,
      }),
    ).resolves.toEqual({ settlementId: SETTLEMENT, ledgerVersion: 8, eventId: null });
  });

  it("refuses a former guest's receipt before any write, even with overpay", async () => {
    state.guestOwners.set(GUEST, EXPENSE);

    await expect(
      appendSettlement({
        groupId: GROUP,
        settlementId: SETTLEMENT,
        operationId: OPERATION,
        fromKind: "guest",
        fromId: GUEST,
        toUserId: ME,
        amountCents: 600,
        allowOverpay: true,
      }),
    ).rejects.toMatchObject({ code: "guest_not_receivable", cause: "settlement_guest_former" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
  });

  it("signs a settlement void for an unvoided settlement", async () => {
    state.settlements.set(SETTLEMENT, confirmedSettlement());

    const ack = await appendSettlementVoid(newVoidIntent({ groupId: GROUP, settlementId: SETTLEMENT }));
    expect(ack).toEqual({ ledgerVersion: 9, eventId: 43 });

    const args = lastCallArgs();
    expect(Object.keys(args).sort()).toEqual(["p_author_generation", "p_settlement_id", "p_signature"]);
    const envelope: SettlementVoidEnvelope = {
      kind: "settlement_void",
      seq: 1,
      groupId: GROUP,
      settlementId: SETTLEMENT,
      authorId: account.userId,
      authorGeneration: account.generation,
      createdAt: new Date().toISOString(),
      signature: fromPgBytea(args.p_signature as string),
    };
    expect(await verifySettlementVoid(envelope, account.identityPublicRaw)).toBe(true);
  });

  it("rejects a void at its ack seq even after a later void folds successfully", async () => {
    state.settlements.set(SETTLEMENT, confirmedSettlement());
    const folded = baseState();
    folded.lastSeq = 11;
    folded.voidVerdicts.set(9, { ok: false, reason: "departed_member_net_change" });
    folded.voidVerdicts.set(11, { ok: true });
    folded.settlements.set(SETTLEMENT, { ...confirmedSettlement(), voided: true, voidSeq: 11 });
    vi.mocked(loadLedgerThrough).mockResolvedValue(fakeLedger(folded));
    await expect(
      appendSettlementVoid(newVoidIntent({ groupId: GROUP, settlementId: SETTLEMENT })),
    ).rejects.toMatchObject({ code: "fact_rejected", cause: "departed_member_net_change" });
  });

  it("replays the frozen void bytes after an unknown outcome without signing again", async () => {
    state.settlements.set(SETTLEMENT, confirmedSettlement());
    vi.mocked(rpc).mockRejectedValueOnce(new RequestError("network"));
    const intent = newVoidIntent({ groupId: GROUP, settlementId: SETTLEMENT });

    await expect(appendSettlementVoid(intent)).rejects.toMatchObject({ code: "network" });
    await expect(appendSettlementVoid(intent)).resolves.toEqual({ ledgerVersion: 9, eventId: 43 });

    expect(vi.mocked(rpc).mock.calls).toHaveLength(2);
    expect(callArgs(1)).toEqual(callArgs(0));
    expect(vi.mocked(sealSettlementVoid)).toHaveBeenCalledTimes(1);
  });

  it("recognizes its own accepted void when the server stamped another time", async () => {
    state.settlements.set(SETTLEMENT, confirmedSettlement());
    vi.mocked(rpc)
      .mockRejectedValueOnce(new RequestError("network"))
      .mockRejectedValueOnce(new RequestError("settlement_voided"));
    const intent = newVoidIntent({ groupId: GROUP, settlementId: SETTLEMENT });
    await expect(appendSettlementVoid(intent)).rejects.toMatchObject({ code: "network" });

    state.settlements.set(SETTLEMENT, { ...confirmedSettlement(), voided: true, voidSeq: 9, voidedBy: ME });
    vi.mocked(readCachedFactsAt).mockResolvedValueOnce([
      {
        kind: "settlement_void",
        envelope: {
          kind: "settlement_void",
          seq: 9,
          groupId: GROUP,
          settlementId: SETTLEMENT,
          authorId: ME,
          authorGeneration: account.generation,
          createdAt: "2030-01-01T00:00:00.000Z",
          signature: fromPgBytea(callArgs(0).p_signature as string),
        },
      },
    ]);

    await expect(appendSettlementVoid(intent)).resolves.toEqual({ ledgerVersion: 9, eventId: null });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(2);
  });

  it("recognizes its own accepted void when the signature bytes differ", async () => {
    state.settlements.set(SETTLEMENT, confirmedSettlement());
    vi.mocked(rpc).mockImplementationOnce(async () => {
      state.settlements.set(SETTLEMENT, { ...confirmedSettlement(), voided: true, voidSeq: 9, voidedBy: ME });
      throw new RequestError("settlement_voided");
    });
    vi.mocked(readCachedFactsAt).mockResolvedValueOnce([cachedVoid(9, ME, account.generation, new Uint8Array(64))]);

    await expect(appendSettlementVoid(newVoidIntent({ groupId: GROUP, settlementId: SETTLEMENT }))).resolves.toEqual({
      ledgerVersion: 9,
      eventId: null,
    });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(1);
  });

  it.each([
    ["another author", OTHER, 1],
    ["another generation of the same author", ME, 2],
  ])("reports settlement_voided when %s voided the settlement first", async (_label, authorId, authorGeneration) => {
    state.settlements.set(SETTLEMENT, confirmedSettlement());
    vi.mocked(rpc).mockImplementationOnce(async () => {
      state.settlements.set(SETTLEMENT, { ...confirmedSettlement(), voided: true, voidSeq: 9, voidedBy: authorId });
      throw new RequestError("settlement_voided");
    });
    vi.mocked(readCachedFactsAt).mockResolvedValueOnce([cachedVoid(9, authorId, authorGeneration, new Uint8Array(64))]);

    await expect(
      appendSettlementVoid(newVoidIntent({ groupId: GROUP, settlementId: SETTLEMENT })),
    ).rejects.toMatchObject({
      code: "settlement_voided",
    });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(1);
  });

  it("reports settlement_voided for its own failed void when the signature bytes differ", async () => {
    state.settlements.set(SETTLEMENT, confirmedSettlement());
    vi.mocked(rpc).mockImplementationOnce(async () => {
      state.voidVerdicts.set(9, { ok: false, reason: "departed_member_net_change" });
      throw new RequestError("settlement_voided");
    });
    vi.mocked(readCachedFactsAt).mockResolvedValueOnce([cachedVoid(9, ME, account.generation, new Uint8Array(64))]);

    await expect(
      appendSettlementVoid(newVoidIntent({ groupId: GROUP, settlementId: SETTLEMENT })),
    ).rejects.toMatchObject({
      code: "settlement_voided",
    });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(1);
  });

  it("reconciles its own failed void by its signature bytes and reports the verdict", async () => {
    state.settlements.set(SETTLEMENT, confirmedSettlement());
    vi.mocked(rpc)
      .mockRejectedValueOnce(new RequestError("network"))
      .mockImplementationOnce(async () => {
        state.voidVerdicts.set(9, { ok: false, reason: "departed_member_net_change" });
        throw new RequestError("settlement_voided");
      });
    const intent = newVoidIntent({ groupId: GROUP, settlementId: SETTLEMENT });
    await expect(appendSettlementVoid(intent)).rejects.toMatchObject({ code: "network" });

    vi.mocked(readCachedFactsAt).mockResolvedValueOnce([
      cachedVoid(9, ME, account.generation, fromPgBytea(callArgs(0).p_signature as string)),
    ]);
    const rejected = baseState();
    rejected.lastSeq = 9;
    rejected.voidVerdicts.set(9, { ok: false, reason: "departed_member_net_change" });
    vi.mocked(loadLedgerThrough).mockResolvedValueOnce(fakeLedger(rejected));

    await expect(appendSettlementVoid(intent)).rejects.toMatchObject({
      code: "fact_rejected",
      cause: "departed_member_net_change",
    });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(2);
  });

  it("reports write_unconfirmed when settlement_voided has no verified void and keeps the frozen void", async () => {
    state.settlements.set(SETTLEMENT, confirmedSettlement());
    vi.mocked(rpc).mockRejectedValueOnce(new RequestError("settlement_voided"));
    const intent = newVoidIntent({ groupId: GROUP, settlementId: SETTLEMENT });

    await expect(appendSettlementVoid(intent)).rejects.toMatchObject({ code: "write_unconfirmed" });
    await expect(appendSettlementVoid(intent)).resolves.toEqual({ ledgerVersion: 9, eventId: 43 });

    expect(vi.mocked(rpc).mock.calls).toHaveLength(2);
    expect(callArgs(1)).toEqual(callArgs(0));
  });

  it("resends the same payment under the same operation after a confirmation outage", async () => {
    state.rawNets.set(`user:${ME}`, -500);
    state.rawNets.set(`user:${OTHER}`, 500);
    vi.mocked(loadLedgerThrough).mockRejectedValueOnce(new RequestError("group_locked"));
    const payment = {
      groupId: GROUP,
      settlementId: SETTLEMENT,
      operationId: OPERATION,
      fromKind: "user" as const,
      fromId: ME,
      toUserId: OTHER,
      amountCents: 500,
      allowOverpay: false,
    };
    await expect(appendSettlement(payment)).rejects.toMatchObject({ code: "write_unconfirmed" });
    expect(lastCallArgs().p_operation_id).toBe(OPERATION);

    await expect(appendSettlement(payment)).resolves.toEqual({
      settlementId: SETTLEMENT,
      ledgerVersion: 8,
      eventId: 42,
    });
    expect(lastCallArgs().p_operation_id).toBe(OPERATION);
    expect(vi.mocked(rpc).mock.calls).toHaveLength(2);
  });

  it("confirms a stored void ack after its confirmation failed without sending the void again", async () => {
    state.settlements.set(SETTLEMENT, confirmedSettlement());
    vi.mocked(loadLedgerThrough).mockRejectedValueOnce(new RequestError("network"));
    const intent = newVoidIntent({ groupId: GROUP, settlementId: SETTLEMENT });
    await expect(appendSettlementVoid(intent)).rejects.toMatchObject({ code: "write_unconfirmed" });
    await expect(appendSettlementVoid(intent)).resolves.toEqual({ ledgerVersion: 9, eventId: 43 });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(1);
  });

  it("sends a retry of its own recorded payment and refuses another author's operation before any request", async () => {
    state.settlements.set(SETTLEMENT, confirmedSettlement());
    respondWith({ append_settlement: () => ({ settlementId: SETTLEMENT, ledgerVersion: 8, eventId: null }) });
    const retry = {
      groupId: GROUP,
      settlementId: SETTLEMENT,
      operationId: OPERATION,
      fromKind: "user" as const,
      fromId: ME,
      toUserId: OTHER,
      amountCents: 500,
      allowOverpay: false,
    };

    await expect(appendSettlement(retry)).resolves.toEqual({
      settlementId: SETTLEMENT,
      ledgerVersion: 8,
      eventId: null,
    });
    expect(lastCallArgs().p_operation_id).toBe(OPERATION);

    state.settlements.set(SETTLEMENT, { ...confirmedSettlement(), authorId: OTHER });
    vi.mocked(rpc).mockClear();
    await expect(appendSettlement(retry)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
  });

  it("refuses a payment amount outside whole positive centavos before any work and keeps the operation id reusable", async () => {
    state.rawNets.set(`user:${ME}`, -500);
    state.rawNets.set(`user:${OTHER}`, 500);
    for (const amountCents of [0, 12.5, -300, MAX_EXPENSE_CENTS + 1]) {
      await expect(
        appendSettlement({
          groupId: GROUP,
          settlementId: SETTLEMENT,
          operationId: OPERATION,
          fromKind: "user",
          fromId: ME,
          toUserId: OTHER,
          amountCents,
          allowOverpay: false,
        }),
      ).rejects.toMatchObject({ code: "invalid_argument" });
    }
    expect(vi.mocked(loadLedger).mock.calls).toHaveLength(0);
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);

    await expect(
      appendSettlement({
        groupId: GROUP,
        settlementId: SETTLEMENT,
        operationId: OPERATION,
        fromKind: "user",
        fromId: ME,
        toUserId: OTHER,
        amountCents: 500,
        allowOverpay: false,
      }),
    ).resolves.toEqual({ settlementId: SETTLEMENT, ledgerVersion: 8, eventId: 42 });
  });

  it("refuses a retry that changes the recorded amount before any request", async () => {
    state.settlements.set(SETTLEMENT, { ...confirmedSettlement(), amountCents: 1500 });
    await expect(
      appendSettlement({
        groupId: GROUP,
        settlementId: SETTLEMENT,
        operationId: OPERATION,
        fromKind: "user",
        fromId: ME,
        toUserId: OTHER,
        amountCents: 1200,
        allowOverpay: false,
      }),
    ).rejects.toMatchObject({ code: "invalid_argument" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
  });

  it("says a repeated payment was undone, whatever amount the retry carries", async () => {
    state.settlements.set(SETTLEMENT, {
      ...confirmedSettlement(),
      amountCents: 1500,
      voided: true,
      voidSeq: 9,
      voidedBy: OTHER,
    });
    for (const amountCents of [1500, 1200]) {
      await expect(
        appendSettlement({
          groupId: GROUP,
          settlementId: SETTLEMENT,
          operationId: OPERATION,
          fromKind: "user",
          fromId: ME,
          toUserId: OTHER,
          amountCents,
          allowOverpay: false,
        }),
      ).rejects.toMatchObject({ code: "settlement_voided" });
    }
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
  });

  it("reports a stored amount that differs after the ack as unconfirmed and refuses the resend before any request", async () => {
    state.rawNets.set(`user:${ME}`, -1500);
    state.rawNets.set(`user:${OTHER}`, 1500);
    respondWith({ append_settlement: () => ({ settlementId: SETTLEMENT, ledgerVersion: 8, eventId: null }) });
    const replay = {
      groupId: GROUP,
      settlementId: SETTLEMENT,
      operationId: OPERATION,
      fromKind: "user" as const,
      fromId: ME,
      toUserId: OTHER,
      amountCents: 1200,
      allowOverpay: false,
    };
    await expect(appendSettlement(replay)).rejects.toMatchObject({ code: "write_unconfirmed" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(1);
    expect(optimisticLedgerState(state).settlements.size).toBe(0);

    const folded = baseState();
    folded.lastSeq = 8;
    folded.settlements.set(SETTLEMENT, confirmedSettlement());
    vi.mocked(loadLedger).mockResolvedValue(fakeLedger(folded));
    await expect(appendSettlement(replay)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(1);
  });

  it("refuses the concurrent twin that changes the amount while the first payment is in flight", async () => {
    state.rawNets.set(`user:${ME}`, -2000);
    state.rawNets.set(`user:${OTHER}`, 2000);
    const folded = baseState();
    folded.lastSeq = 8;
    folded.settlements.set(SETTLEMENT, { ...confirmedSettlement(), amountCents: 1500 });
    vi.mocked(loadLedgerThrough).mockResolvedValue(fakeLedger(folded));
    respondWith({ append_settlement: () => ({ settlementId: SETTLEMENT, ledgerVersion: 8, eventId: null }) });

    const first = appendSettlement({
      groupId: GROUP,
      settlementId: SETTLEMENT,
      operationId: OPERATION,
      fromKind: "user",
      fromId: ME,
      toUserId: OTHER,
      amountCents: 1500,
      allowOverpay: false,
    });
    const twin = appendSettlement({
      groupId: GROUP,
      settlementId: SETTLEMENT,
      operationId: OPERATION,
      fromKind: "user",
      fromId: ME,
      toUserId: OTHER,
      amountCents: 1200,
      allowOverpay: false,
    });
    const twinRefusal = twin.then(
      () => {
        throw new Error("the twin should have been refused");
      },
      (error: unknown) => error,
    );
    await expect(first).resolves.toEqual({ settlementId: SETTLEMENT, ledgerVersion: 8, eventId: null });
    await expect(twinRefusal).resolves.toMatchObject({ code: "write_unconfirmed" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(2);
  });

  it("does not preview a replay the server stored under another settlement id as a second payment", async () => {
    state.rawNets.set(`user:${ME}`, -800);
    state.rawNets.set(`user:${OTHER}`, 800);
    state.settlements.set(SETTLEMENT, confirmedSettlement());
    const reached = Promise.withResolvers<void>();
    const held = Promise.withResolvers<void>();
    vi.mocked(rpc).mockImplementation(async (name: string, _args: unknown, decode: DecodeFn) => {
      expect(name).toBe("append_settlement");
      reached.resolve();
      await held.promise;
      const decoded = decode({ settlementId: SETTLEMENT, ledgerVersion: 8, eventId: null });
      if (!decoded.ok) throw new RequestError("invalid_wire");
      return decoded.value;
    });

    const replay = appendSettlement({
      groupId: GROUP,
      settlementId: OPERATION,
      operationId: OPERATION,
      fromKind: "user",
      fromId: ME,
      toUserId: OTHER,
      amountCents: 500,
      allowOverpay: false,
    });
    await reached.promise;

    const overlay = optimisticLedgerState(state);
    expect(overlay.settlements.size).toBe(1);
    expect(overlay.rawNets.get(`user:${ME}`)).toBe(-800);
    expect(overlay.rawNets.get(`user:${OTHER}`)).toBe(800);

    held.resolve();
    await expect(replay).resolves.toEqual({ settlementId: SETTLEMENT, ledgerVersion: 8, eventId: null });
  });
});
