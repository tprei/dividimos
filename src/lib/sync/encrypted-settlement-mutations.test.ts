import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateSymmetricKeyBytes, importAeadKey } from "@/lib/e2ee/aead";
import { generateEncryptionKeyPair, importDecryptionKey } from "@/lib/e2ee/hpke";
import { generateIdentityKeyPair, importSigningKey } from "@/lib/e2ee/identity";
import { useAppStore } from "@/stores/app-store";
import { useKeyStore } from "@/stores/key-store";
import type { Settlement } from "@/types/ledger";
import { getAuthGeneration } from "./client";
import { refreshLedgerProjection } from "./encrypted-ledger-refresh";
import { recordSettlement, voidSettlement } from "./encrypted-settlement-mutations";
import { LedgerError } from "./errors";
import { refreshLedgerSettlement } from "./ledger-settlement-read";
import { appendSettlement, appendSettlementVoid } from "./ledger-settlement-write";
import { newVoidIntent } from "./ledger-write-intent";

vi.mock("./client", () => ({ rpc: vi.fn(), getAuthGeneration: vi.fn(() => 1), onAuthGenerationChange: vi.fn() }));
vi.mock("./encrypted-ledger-refresh", () => ({
  refreshLedgerProjection: vi.fn(async () => undefined),
}));
vi.mock("./ledger-settlement-read", () => ({
  refreshLedgerSettlement: vi.fn(async () => undefined),
}));
vi.mock("./ledger-settlement-write", () => ({ appendSettlement: vi.fn(), appendSettlementVoid: vi.fn() }));

const GROUP = "20000000-0000-4000-8000-000000000001";
const PAYMENT = "40000000-0000-4000-8000-000000000001";
const ME = "00000000-0000-4000-8000-000000000001";
const PEER = "00000000-0000-4000-8000-000000000002";
const GUEST = "50000000-0000-4000-8000-000000000001";

const notified: unknown[] = [];

function detail(): Settlement {
  return {
    id: PAYMENT, operationId: PAYMENT, groupId: GROUP, fromKind: "user", fromId: PEER, toUserId: ME,
    amountCents: 1500, status: "confirmed",
    createdBy: PEER, createdAt: "2026-11-26T10:00:00.000Z", confirmedAt: "2026-11-26T10:00:00.000Z", voidedAt: null,
    voidedBy: null,
  };
}

beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(getAuthGeneration).mockReturnValue(1);
  vi.mocked(refreshLedgerProjection).mockResolvedValue();
  vi.mocked(refreshLedgerSettlement).mockResolvedValue();
  useAppStore.getState().reset();
  const identity = await generateIdentityKeyPair();
  const encryption = await generateEncryptionKeyPair();
  useKeyStore.getState().setAccount({
    userId: ME,
    generation: 1,
    identityPublicRaw: identity.publicRaw,
    encryptionPublicRaw: encryption.publicRaw,
    signingKey: await importSigningKey(identity.privatePkcs8),
    decryptionKey: await importDecryptionKey(encryption.privatePkcs8),
    selfDataKey: await importAeadKey(generateSymmetricKeyBytes()),
    receiptDigestKey: generateSymmetricKeyBytes(),
    vendorDataKey: await importAeadKey(generateSymmetricKeyBytes()),
  });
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

    const ack = await recordSettlement({
      groupId: GROUP, operationId: PAYMENT, from: { kind: "user", id: ME }, toUserId: PEER, amountCents: 1500,
    });

    expect(appendSettlement).toHaveBeenCalledWith({
      groupId: GROUP, settlementId: PAYMENT, operationId: PAYMENT, fromKind: "user", fromId: ME, toUserId: PEER,
      amountCents: 1500, allowOverpay: false,
    });
    expect(ack).toEqual({ groupId: GROUP, ledgerVersion: 7, eventId: 41, settlementId: PAYMENT });
    expect(refreshLedgerProjection).toHaveBeenCalledWith(GROUP);
    expect(refreshLedgerSettlement).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(notified).toEqual([{ eventId: 41 }]));

    vi.mocked(appendSettlement).mockResolvedValue({ settlementId: PAYMENT, ledgerVersion: 7, eventId: null });
    await recordSettlement({
      groupId: GROUP, operationId: PAYMENT, from: { kind: "user", id: ME }, toUserId: PEER, amountCents: 1500, allowOverpay: true,
    });
    expect(vi.mocked(appendSettlement).mock.lastCall?.[0].allowOverpay).toBe(true);
    expect(notified).toEqual([{ eventId: 41 }]);
  });

  it("stops asking about a copied Pix once the payment is recorded, not when it fails", async () => {
    const copied = { groupId: GROUP, counterpartyId: PEER, copiedAt: "2026-12-23T12:00:00Z" };
    const payment = { groupId: GROUP, operationId: PAYMENT, from: { kind: "user", id: ME }, toUserId: PEER, amountCents: 1500 } as const;
    useAppStore.getState().noteCopiedPix(copied);

    vi.mocked(appendSettlement).mockRejectedValueOnce(new LedgerError("network"));
    await expect(recordSettlement(payment)).rejects.toMatchObject({ code: "network" });
    expect(useAppStore.getState().copiedPix).toEqual([copied]);

    vi.mocked(appendSettlement).mockResolvedValue({ settlementId: PAYMENT, ledgerVersion: 7, eventId: null });
    await recordSettlement(payment);
    expect(useAppStore.getState().copiedPix).toEqual([]);
  });

  it("records a guest payment to the creditor under the operation id", async () => {
    vi.mocked(appendSettlement).mockResolvedValue({ settlementId: PAYMENT, ledgerVersion: 9, eventId: null });
    await recordSettlement({
      groupId: GROUP, operationId: PAYMENT, from: { kind: "guest", id: GUEST }, toUserId: ME, amountCents: 300,
    });
    expect(appendSettlement).toHaveBeenCalledWith({
      groupId: GROUP, settlementId: PAYMENT, operationId: PAYMENT, fromKind: "guest", fromId: GUEST, toUserId: ME,
      amountCents: 300, allowOverpay: false,
    });
  });

  it("voids in the given group and rereads a payment detail the store holds", async () => {
    vi.mocked(appendSettlementVoid).mockResolvedValue({ ledgerVersion: 9, eventId: 50 });

    const voiding = newVoidIntent({ groupId: GROUP, settlementId: PAYMENT });
    await expect(voidSettlement(voiding)).resolves.toEqual({
      groupId: GROUP, ledgerVersion: 9, eventId: 50, settlementId: PAYMENT,
    });
    expect(appendSettlementVoid).toHaveBeenCalledWith(voiding);
    expect(refreshLedgerProjection).toHaveBeenCalledWith(GROUP);
    expect(refreshLedgerSettlement).not.toHaveBeenCalled();

    useAppStore.getState().applySettlementDetail(detail());
    await voidSettlement(newVoidIntent({ groupId: GROUP, settlementId: PAYMENT }));
    expect(refreshLedgerSettlement).toHaveBeenCalledWith(PAYMENT, GROUP);
    await vi.waitFor(() => expect(notified).toEqual([{ eventId: 50 }, { eventId: 50 }]));
  });

  it("reconciles the group after a refused write and reports the refusal", async () => {
    vi.mocked(appendSettlementVoid).mockRejectedValue(new LedgerError("settlement_voided"));

    await expect(voidSettlement(newVoidIntent({ groupId: GROUP, settlementId: PAYMENT }))).rejects.toMatchObject({ code: "settlement_voided" });
    expect(refreshLedgerProjection).toHaveBeenCalledWith(GROUP);
    expect(notified).toEqual([]);

    vi.mocked(refreshLedgerProjection).mockClear();
    vi.mocked(appendSettlement).mockImplementation(async () => {
      vi.mocked(getAuthGeneration).mockReturnValue(2);
      throw new LedgerError("unauthenticated");
    });
    await expect(recordSettlement({
      groupId: GROUP, operationId: PAYMENT, from: { kind: "user", id: ME }, toUserId: PEER, amountCents: 1,
    }))
      .rejects.toMatchObject({ code: "unauthenticated" });
    expect(refreshLedgerProjection).not.toHaveBeenCalled();
  });

  it("reconciles a cached payment detail after a refused void", async () => {
    useAppStore.getState().applySettlementDetail(detail());
    vi.mocked(appendSettlementVoid).mockRejectedValue(new LedgerError("settlement_voided"));

    await expect(voidSettlement(newVoidIntent({ groupId: GROUP, settlementId: PAYMENT }))).rejects.toMatchObject({ code: "settlement_voided" });
    expect(refreshLedgerProjection).toHaveBeenCalledWith(GROUP);
    expect(refreshLedgerSettlement).toHaveBeenCalledWith(PAYMENT, GROUP);
    expect(notified).toEqual([]);
  });

  it("keeps a confirmed write when the reads after it fail", async () => {
    useAppStore.getState().applySettlementDetail(detail());
    vi.mocked(refreshLedgerProjection).mockRejectedValue(new LedgerError("network"));
    vi.mocked(refreshLedgerSettlement).mockRejectedValue(new LedgerError("network"));
    vi.mocked(appendSettlementVoid).mockResolvedValue({ ledgerVersion: 11, eventId: 52 });

    await expect(voidSettlement(newVoidIntent({ groupId: GROUP, settlementId: PAYMENT }))).resolves.toMatchObject({ ledgerVersion: 11, eventId: 52 });
    expect(notified).toEqual([{ eventId: 52 }]);
  });

  it("skips post-commit refresh and push if the session changes as the write settles", async () => {
    useAppStore.getState().applySettlementDetail(detail());
    vi.mocked(appendSettlementVoid).mockImplementation(async () => {
      vi.mocked(getAuthGeneration).mockReturnValue(2);
      return { ledgerVersion: 12, eventId: 53 };
    });

    await expect(voidSettlement(newVoidIntent({ groupId: GROUP, settlementId: PAYMENT }))).resolves.toMatchObject({ ledgerVersion: 12, eventId: 53 });
    expect(refreshLedgerProjection).not.toHaveBeenCalled();
    expect(refreshLedgerSettlement).not.toHaveBeenCalled();
    expect(notified).toEqual([]);
  });

  it("replays under the same operation id after a refused first attempt", async () => {
    vi.mocked(appendSettlement)
      .mockRejectedValueOnce(new LedgerError("group_locked"))
      .mockResolvedValueOnce({ settlementId: PAYMENT, ledgerVersion: 8, eventId: 42 });
    const input = { groupId: GROUP, operationId: PAYMENT, from: { kind: "user" as const, id: ME }, toUserId: PEER, amountCents: 1500 };

    await expect(recordSettlement(input)).rejects.toMatchObject({ code: "group_locked" });
    await expect(recordSettlement(input)).resolves.toEqual({
      groupId: GROUP, ledgerVersion: 8, eventId: 42, settlementId: PAYMENT,
    });
    expect(appendSettlement).toHaveBeenNthCalledWith(1, expect.objectContaining({ settlementId: PAYMENT, operationId: PAYMENT }));
    expect(appendSettlement).toHaveBeenNthCalledWith(2, expect.objectContaining({ settlementId: PAYMENT, operationId: PAYMENT }));
    expect(notified).toEqual([{ eventId: 42 }]);
  });
});
