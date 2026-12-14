// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GroupPaymentResult } from "@/components/chat/group-register-payment-sheet";
import { emptyGroupLedgerState, type GroupLedgerState } from "@/lib/ledger/facts/fold";
import { LedgerError } from "@/lib/sync/errors";
import { discardFrozenEntry, frozenAttemptScope, settleFrozenAttempts } from "@/lib/sync/frozen-attempts";
import { confirmGroupPayment, groupPaymentAttempts } from "./group-payment-attempts";

const mutations = vi.hoisted(() => ({ recordSettlement: vi.fn() }));
vi.mock("@/lib/sync/mutations", () => mutations);

const meId = "user-me";
const groupId = "group-1";
const scope = frozenAttemptScope(meId, groupId);
const payment: GroupPaymentResult = {
  counterpartyId: "user-carol",
  payerIsSelf: true,
  amountCents: 3000,
  allowOverpay: false,
};

async function loadGroupPaymentAttempts() {
  // Fresh module instance: re-hydrates the persisted store like an app reload. A static import would reuse the live one.
  vi.resetModules();
  return import("./group-payment-attempts");
}

function ledgerSettling(settlementId: string): GroupLedgerState {
  const ledger = emptyGroupLedgerState(groupId);
  ledger.settlements.set(settlementId, {
    seq: 1, settlementId, operationId: settlementId, fromKind: "user", fromId: meId,
    toUserId: "user-carol", authorId: meId, amountCents: 3000, allowOverpay: false,
    createdAt: "2026-01-10T00:00:00.000Z", valid: true, reason: null,
    voided: false, voidSeq: null, voidedAt: null, voidedBy: null,
  });
  return ledger;
}

describe("confirmGroupPayment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    groupPaymentAttempts.setState({ entries: {} });
  });

  it("resends an unknown payment after a reload with the same operation id and payload", async () => {
    mutations.recordSettlement.mockRejectedValueOnce(new LedgerError("write_unconfirmed"));
    await confirmGroupPayment({ meId, groupId, result: payment });

    const reloaded = await loadGroupPaymentAttempts();
    expect(reloaded.groupPaymentAttempts.getState().entries[scope]).toMatchObject({ state: "unknown" });
    mutations.recordSettlement.mockResolvedValueOnce({});
    await reloaded.confirmGroupPayment({ meId, groupId, result: payment });

    const [[first], [retry]] = mutations.recordSettlement.mock.calls;
    expect(retry).toEqual(first);
    expect(reloaded.groupPaymentAttempts.getState().entries[scope]).toEqual({ state: "saved" });
  });

  it("mints a new operation id when the amount changes after an unknown outcome", async () => {
    mutations.recordSettlement
      .mockRejectedValueOnce(new LedgerError("write_unconfirmed"))
      .mockResolvedValueOnce({});
    await confirmGroupPayment({ meId, groupId, result: payment });
    await confirmGroupPayment({ meId, groupId, result: { ...payment, amountCents: 1200 } });

    const [[first], [second]] = mutations.recordSettlement.mock.calls;
    expect(second.operationId).not.toBe(first.operationId);
    expect(second.amountCents).toBe(1200);
  });

  it("reuses the operation id after a discard for the same payment and mints a new one for a different amount", async () => {
    mutations.recordSettlement
      .mockRejectedValueOnce(new LedgerError("write_unconfirmed"))
      .mockRejectedValueOnce(new LedgerError("write_unconfirmed"))
      .mockResolvedValueOnce({});
    await confirmGroupPayment({ meId, groupId, result: payment });
    discardFrozenEntry(groupPaymentAttempts, scope);
    await confirmGroupPayment({ meId, groupId, result: payment });
    discardFrozenEntry(groupPaymentAttempts, scope);
    await confirmGroupPayment({ meId, groupId, result: { ...payment, amountCents: 1200 } });

    const [[first], [same], [different]] = mutations.recordSettlement.mock.calls;
    expect(same).toEqual(first);
    expect(different.operationId).not.toBe(first.operationId);
    expect(different.amountCents).toBe(1200);
  });

  it("keeps a discarded unknown payment hidden across a reload and reuses its operation id", async () => {
    mutations.recordSettlement.mockRejectedValueOnce(new LedgerError("write_unconfirmed"));
    await confirmGroupPayment({ meId, groupId, result: payment });
    discardFrozenEntry(groupPaymentAttempts, scope);

    const reloaded = await loadGroupPaymentAttempts();
    expect(reloaded.groupPaymentAttempts.getState().entries[scope]).toMatchObject({ state: "unknown", hidden: true });
    mutations.recordSettlement.mockResolvedValueOnce({});
    await reloaded.confirmGroupPayment({ meId, groupId, result: payment });

    const [[first], [retry]] = mutations.recordSettlement.mock.calls;
    expect(retry).toEqual(first);
  });

  it("sends a payment once when it is confirmed again while the first send is in flight", async () => {
    const reply = Promise.withResolvers<object>();
    mutations.recordSettlement.mockReturnValueOnce(reply.promise);
    const first = confirmGroupPayment({ meId, groupId, result: payment });
    await confirmGroupPayment({ meId, groupId, result: payment });
    reply.resolve({});
    await first;

    expect(mutations.recordSettlement).toHaveBeenCalledTimes(1);
  });

  it("settles an unknown payment without resending once the verified ledger holds it", async () => {
    mutations.recordSettlement.mockRejectedValueOnce(new LedgerError("network"));
    await confirmGroupPayment({ meId, groupId, result: payment });
    const [[sent]] = mutations.recordSettlement.mock.calls;

    settleFrozenAttempts(groupId, ledgerSettling(sent.operationId));

    expect(groupPaymentAttempts.getState().entries[scope]).toEqual({ state: "saved" });
    expect(mutations.recordSettlement).toHaveBeenCalledTimes(1);
  });
});
