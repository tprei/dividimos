import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "@/stores/app-store";
import type { Settlement } from "@/types/ledger";
import { getAuthGeneration } from "./client";
import { refreshLedgerProjection, refreshLedgerSettlement } from "./encrypted-ledger-refresh";
import { recordSettlement, voidSettlement } from "./encrypted-settlement-mutations";
import { LedgerError } from "./errors";
import { appendSettlement, appendSettlementVoid } from "./ledger-write";

vi.mock("./client", () => ({ rpc: vi.fn(), getAuthGeneration: vi.fn(() => 1) }));
vi.mock("./encrypted-ledger-refresh", () => ({
  refreshLedgerProjection: vi.fn(async () => undefined),
  refreshLedgerSettlement: vi.fn(async () => undefined),
}));
vi.mock("./ledger-write", () => ({ appendSettlement: vi.fn(), appendSettlementVoid: vi.fn() }));

const GROUP = "20000000-0000-4000-8000-000000000001";
const PAYMENT = "40000000-0000-4000-8000-000000000001";
const ME = "00000000-0000-4000-8000-000000000001";
const PEER = "00000000-0000-4000-8000-000000000002";

const notified: unknown[] = [];

function detail(): Settlement {
  return {
    id: PAYMENT, operationId: PAYMENT, groupId: GROUP, fromUserId: PEER, toUserId: ME, amountCents: 1500, status: "confirmed",
    createdBy: PEER, createdAt: "2026-11-26T10:00:00.000Z", confirmedAt: "2026-11-26T10:00:00.000Z", voidedAt: null,
    voidedBy: null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getAuthGeneration).mockReturnValue(1);
  vi.mocked(refreshLedgerProjection).mockResolvedValue();
  vi.mocked(refreshLedgerSettlement).mockResolvedValue();
  useAppStore.getState().reset();
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: string }) => {
    notified.push(JSON.parse(init.body));
    return new Response(null, { status: 204 });
  }));
});

afterEach(() => {
  notified.splice(0);
  vi.unstubAllGlobals();
});

describe("encrypted settlement mutations", () => {
  it("records a user payment under the operation id and notifies only a newly stored event", async () => {
    vi.mocked(appendSettlement).mockResolvedValue({ settlementId: PAYMENT, ledgerVersion: 7, eventId: 41 });

    const ack = await recordSettlement({ groupId: GROUP, operationId: PAYMENT, fromUserId: ME, toUserId: PEER, amountCents: 1500 });

    expect(appendSettlement).toHaveBeenCalledWith({
      groupId: GROUP, settlementId: PAYMENT, operationId: PAYMENT, fromKind: "user", fromId: ME, toUserId: PEER,
      amountCents: 1500, allowOverpay: false,
    });
    expect(ack).toEqual({ groupId: GROUP, ledgerVersion: 7, eventId: 41, settlementId: PAYMENT });
    expect(refreshLedgerProjection).toHaveBeenCalledWith(GROUP);
    expect(refreshLedgerSettlement).not.toHaveBeenCalled();
    expect(notified).toEqual([{ eventId: 41 }]);

    vi.mocked(appendSettlement).mockResolvedValue({ settlementId: PAYMENT, ledgerVersion: 7, eventId: null });
    await recordSettlement({
      groupId: GROUP, operationId: PAYMENT, fromUserId: ME, toUserId: PEER, amountCents: 1500, allowOverpay: true,
    });
    expect(vi.mocked(appendSettlement).mock.lastCall?.[0].allowOverpay).toBe(true);
    expect(notified).toEqual([{ eventId: 41 }]);
  });

  it("voids in the given group and rereads a payment detail the store holds", async () => {
    vi.mocked(appendSettlementVoid).mockResolvedValue({ ledgerVersion: 9, eventId: 50 });

    await expect(voidSettlement(GROUP, PAYMENT)).resolves.toEqual({
      groupId: GROUP, ledgerVersion: 9, eventId: 50, settlementId: PAYMENT,
    });
    expect(appendSettlementVoid).toHaveBeenCalledWith({ groupId: GROUP, settlementId: PAYMENT });
    expect(refreshLedgerProjection).toHaveBeenCalledWith(GROUP);
    expect(refreshLedgerSettlement).not.toHaveBeenCalled();

    useAppStore.getState().applySettlementDetail(detail());
    await voidSettlement(GROUP, PAYMENT);
    expect(refreshLedgerSettlement).toHaveBeenCalledWith(PAYMENT, GROUP);
    expect(notified).toEqual([{ eventId: 50 }, { eventId: 50 }]);
  });

  it("reconciles the group after a refused write and reports the refusal", async () => {
    vi.mocked(appendSettlementVoid).mockRejectedValue(new LedgerError("settlement_voided"));

    await expect(voidSettlement(GROUP, PAYMENT)).rejects.toMatchObject({ code: "settlement_voided" });
    expect(refreshLedgerProjection).toHaveBeenCalledWith(GROUP);
    expect(notified).toEqual([]);

    vi.mocked(refreshLedgerProjection).mockClear();
    vi.mocked(appendSettlement).mockImplementation(async () => {
      vi.mocked(getAuthGeneration).mockReturnValue(2);
      throw new LedgerError("unauthenticated");
    });
    await expect(recordSettlement({ groupId: GROUP, operationId: PAYMENT, fromUserId: ME, toUserId: PEER, amountCents: 1 }))
      .rejects.toMatchObject({ code: "unauthenticated" });
    expect(refreshLedgerProjection).not.toHaveBeenCalled();
  });

  it("reconciles a cached payment detail after a refused void", async () => {
    useAppStore.getState().applySettlementDetail(detail());
    vi.mocked(appendSettlementVoid).mockRejectedValue(new LedgerError("settlement_voided"));

    await expect(voidSettlement(GROUP, PAYMENT)).rejects.toMatchObject({ code: "settlement_voided" });
    expect(refreshLedgerProjection).toHaveBeenCalledWith(GROUP);
    expect(refreshLedgerSettlement).toHaveBeenCalledWith(PAYMENT, GROUP);
    expect(notified).toEqual([]);
  });

  it("keeps a confirmed write when the reads after it fail", async () => {
    useAppStore.getState().applySettlementDetail(detail());
    vi.mocked(refreshLedgerProjection).mockRejectedValue(new LedgerError("network"));
    vi.mocked(refreshLedgerSettlement).mockRejectedValue(new LedgerError("network"));
    vi.mocked(appendSettlementVoid).mockResolvedValue({ ledgerVersion: 11, eventId: 52 });

    await expect(voidSettlement(GROUP, PAYMENT)).resolves.toMatchObject({ ledgerVersion: 11, eventId: 52 });
    expect(notified).toEqual([{ eventId: 52 }]);
  });

  it("skips post-commit refresh and push if the session changes as the write settles", async () => {
    useAppStore.getState().applySettlementDetail(detail());
    vi.mocked(appendSettlementVoid).mockImplementation(async () => {
      vi.mocked(getAuthGeneration).mockReturnValue(2);
      return { ledgerVersion: 12, eventId: 53 };
    });

    await expect(voidSettlement(GROUP, PAYMENT)).resolves.toMatchObject({ ledgerVersion: 12, eventId: 53 });
    expect(refreshLedgerProjection).not.toHaveBeenCalled();
    expect(refreshLedgerSettlement).not.toHaveBeenCalled();
    expect(notified).toEqual([]);
  });

  it("replays under the same operation id after a refused first attempt", async () => {
    vi.mocked(appendSettlement)
      .mockRejectedValueOnce(new LedgerError("group_locked"))
      .mockResolvedValueOnce({ settlementId: PAYMENT, ledgerVersion: 8, eventId: 42 });
    const input = { groupId: GROUP, operationId: PAYMENT, fromUserId: ME, toUserId: PEER, amountCents: 1500 };

    await expect(recordSettlement(input)).rejects.toMatchObject({ code: "group_locked" });
    await expect(recordSettlement(input)).resolves.toEqual({
      groupId: GROUP, ledgerVersion: 8, eventId: 42, settlementId: PAYMENT,
    });
    expect(appendSettlement).toHaveBeenNthCalledWith(1, expect.objectContaining({ settlementId: PAYMENT, operationId: PAYMENT }));
    expect(appendSettlement).toHaveBeenNthCalledWith(2, expect.objectContaining({ settlementId: PAYMENT, operationId: PAYMENT }));
    expect(notified).toEqual([{ eventId: 42 }]);
  });
});
