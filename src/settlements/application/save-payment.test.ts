import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { generateEncryptionKeyPair, importDecryptionKey } from "@/keys/infrastructure/key-wrapping";
import { generateIdentityKeyPair, importSigningKey } from "@/keys/infrastructure/signing";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import type { Settlement } from "@/ledger/domain/settlement-record";
import { readGroup } from "@/groups/application/read-group";
import { recordSettlement, voidSettlement } from "./save-payment";
import { RequestError } from "@/shared/kernel/request-error";
import { loadSettlement } from "./load-payment";
import { appendSettlement, appendSettlementVoid } from "./append-payment";
import { newVoidIntent } from "@/ledger/application/write-intent";
import { startNewSession } from "@/shared/backend/session";

vi.mock("@/shared/backend/rpc", () => ({
  rpc: vi.fn(),
}));
vi.mock("@/groups/application/read-group", () => ({
  readGroup: vi.fn(async () => undefined),
}));
vi.mock("@/settlements/application/load-payment", () => ({
  loadSettlement: vi.fn(async () => undefined),
}));
vi.mock("./append-payment", () => ({ appendSettlement: vi.fn(), appendSettlementVoid: vi.fn() }));

const GROUP = "20000000-0000-4000-8000-000000000001";
const PAYMENT = "40000000-0000-4000-8000-000000000001";
const ME = "00000000-0000-4000-8000-000000000001";
const PEER = "00000000-0000-4000-8000-000000000002";
const GUEST = "50000000-0000-4000-8000-000000000001";

const notified: unknown[] = [];

function detail(): Settlement {
  return {
    id: PAYMENT,
    operationId: PAYMENT,
    groupId: GROUP,
    fromKind: "user",
    fromId: PEER,
    toUserId: ME,
    amountCents: 1500,
    status: "confirmed",
    createdBy: PEER,
    createdAt: "2026-11-26T10:00:00.000Z",
    confirmedAt: "2026-11-26T10:00:00.000Z",
    voidedAt: null,
    voidedBy: null,
  };
}

beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(readGroup).mockResolvedValue();
  vi.mocked(loadSettlement).mockResolvedValue();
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
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: { body: string }) => {
      notified.push(JSON.parse(init.body));
      return new Response(null, { status: 204 });
    }),
  );
});

afterEach(() => {
  notified.splice(0);
  vi.unstubAllGlobals();
});

describe("encrypted settlement mutations", () => {
  it("records a user payment under the operation id and notifies only a newly stored event", async () => {
    vi.mocked(appendSettlement).mockResolvedValue({ settlementId: PAYMENT, ledgerVersion: 7, eventId: 41 });

    const ack = await recordSettlement({
      groupId: GROUP,
      operationId: PAYMENT,
      from: { kind: "user", id: ME },
      toUserId: PEER,
      amountCents: 1500,
    });

    expect(appendSettlement).toHaveBeenCalledWith({
      groupId: GROUP,
      settlementId: PAYMENT,
      operationId: PAYMENT,
      fromKind: "user",
      fromId: ME,
      toUserId: PEER,
      amountCents: 1500,
      allowOverpay: false,
    });
    expect(ack).toEqual({ groupId: GROUP, ledgerVersion: 7, eventId: 41, settlementId: PAYMENT });
    expect(readGroup).toHaveBeenCalledWith(GROUP);
    expect(loadSettlement).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(notified).toEqual([{ eventId: 41 }]));

    vi.mocked(appendSettlement).mockResolvedValue({ settlementId: PAYMENT, ledgerVersion: 7, eventId: null });
    await recordSettlement({
      groupId: GROUP,
      operationId: PAYMENT,
      from: { kind: "user", id: ME },
      toUserId: PEER,
      amountCents: 1500,
      allowOverpay: true,
    });
    expect(vi.mocked(appendSettlement).mock.lastCall?.[0].allowOverpay).toBe(true);
    expect(notified).toEqual([{ eventId: 41 }]);
  });

  it("keeps the copy of one bill when a payment of another is recorded", async () => {
    const billA = { groupId: GROUP, counterpartyId: PEER, copiedAt: "2026-12-23T12:00:00Z", billExpenseId: "bill-a" };
    useAppStore.getState().noteCopiedPix(billA);
    useAppStore.getState().noteCopiedPix({ ...billA, billExpenseId: "bill-b" });
    vi.mocked(appendSettlement).mockResolvedValue({ settlementId: PAYMENT, ledgerVersion: 7, eventId: null });

    await recordSettlement({
      groupId: GROUP,
      operationId: PAYMENT,
      from: { kind: "user", id: ME },
      toUserId: PEER,
      amountCents: 1500,
      billId: "bill-b",
    });

    expect(useAppStore.getState().copiedPix).toEqual([billA]);
  });

  it("stops asking about a copied Pix once the payment is recorded, not when it fails", async () => {
    const copied = { groupId: GROUP, counterpartyId: PEER, copiedAt: "2026-12-23T12:00:00Z" };
    const payment = {
      groupId: GROUP,
      operationId: PAYMENT,
      from: { kind: "user", id: ME },
      toUserId: PEER,
      amountCents: 1500,
    } as const;
    useAppStore.getState().noteCopiedPix(copied);

    vi.mocked(appendSettlement).mockRejectedValueOnce(new RequestError("network"));
    await expect(recordSettlement(payment)).rejects.toMatchObject({ code: "network" });
    expect(useAppStore.getState().copiedPix).toEqual([copied]);

    vi.mocked(appendSettlement).mockResolvedValue({ settlementId: PAYMENT, ledgerVersion: 7, eventId: null });
    await recordSettlement(payment);
    expect(useAppStore.getState().copiedPix).toEqual([]);
  });

  it("sends the bill with a member's payment, again on a retry after a lost answer", async () => {
    vi.mocked(appendSettlement)
      .mockRejectedValueOnce(new RequestError("network"))
      .mockResolvedValue({ settlementId: PAYMENT, ledgerVersion: 7, eventId: null });
    const payment = {
      groupId: GROUP,
      operationId: PAYMENT,
      from: { kind: "user", id: ME },
      toUserId: PEER,
      amountCents: 1500,
      billId: "bill-1",
    } as const;

    await expect(recordSettlement(payment)).rejects.toMatchObject({ code: "network" });
    await recordSettlement(payment);

    expect(vi.mocked(appendSettlement).mock.calls.map(([input]) => input.billExpenseId)).toEqual(["bill-1", "bill-1"]);
  });

  it("never links a guest's payment to a bill", async () => {
    vi.mocked(appendSettlement).mockResolvedValue({ settlementId: PAYMENT, ledgerVersion: 9, eventId: null });

    await recordSettlement({
      groupId: GROUP,
      operationId: PAYMENT,
      from: { kind: "guest", id: GUEST },
      toUserId: ME,
      amountCents: 300,
      billId: "bill-1",
    });

    expect(vi.mocked(appendSettlement).mock.lastCall?.[0].billExpenseId).toBeUndefined();
  });

  it("records a guest payment to the creditor under the operation id", async () => {
    vi.mocked(appendSettlement).mockResolvedValue({ settlementId: PAYMENT, ledgerVersion: 9, eventId: null });
    await recordSettlement({
      groupId: GROUP,
      operationId: PAYMENT,
      from: { kind: "guest", id: GUEST },
      toUserId: ME,
      amountCents: 300,
    });
    expect(appendSettlement).toHaveBeenCalledWith({
      groupId: GROUP,
      settlementId: PAYMENT,
      operationId: PAYMENT,
      fromKind: "guest",
      fromId: GUEST,
      toUserId: ME,
      amountCents: 300,
      allowOverpay: false,
    });
  });

  it("voids in the given group and rereads a payment detail the store holds", async () => {
    vi.mocked(appendSettlementVoid).mockResolvedValue({ ledgerVersion: 9, eventId: 50 });

    const voiding = newVoidIntent({ groupId: GROUP, settlementId: PAYMENT });
    await expect(voidSettlement(voiding)).resolves.toEqual({
      groupId: GROUP,
      ledgerVersion: 9,
      eventId: 50,
      settlementId: PAYMENT,
    });
    expect(appendSettlementVoid).toHaveBeenCalledWith(voiding);
    expect(readGroup).toHaveBeenCalledWith(GROUP);
    expect(loadSettlement).not.toHaveBeenCalled();

    useAppStore.getState().applySettlementDetail(detail());
    await voidSettlement(newVoidIntent({ groupId: GROUP, settlementId: PAYMENT }));
    expect(loadSettlement).toHaveBeenCalledWith(PAYMENT, GROUP);
    await vi.waitFor(() => expect(notified).toEqual([{ eventId: 50 }, { eventId: 50 }]));
  });

  it("reconciles the group after a refused write and reports the refusal", async () => {
    vi.mocked(appendSettlementVoid).mockRejectedValue(new RequestError("settlement_voided"));

    await expect(voidSettlement(newVoidIntent({ groupId: GROUP, settlementId: PAYMENT }))).rejects.toMatchObject({
      code: "settlement_voided",
    });
    expect(readGroup).toHaveBeenCalledWith(GROUP);
    expect(notified).toEqual([]);

    vi.mocked(readGroup).mockClear();
    vi.mocked(appendSettlement).mockImplementation(async () => {
      startNewSession();
      throw new RequestError("unauthenticated");
    });
    await expect(
      recordSettlement({
        groupId: GROUP,
        operationId: PAYMENT,
        from: { kind: "user", id: ME },
        toUserId: PEER,
        amountCents: 1,
      }),
    ).rejects.toMatchObject({ code: "unauthenticated" });
    expect(readGroup).not.toHaveBeenCalled();
  });

  it("reconciles a cached payment detail after a refused void", async () => {
    useAppStore.getState().applySettlementDetail(detail());
    vi.mocked(appendSettlementVoid).mockRejectedValue(new RequestError("settlement_voided"));

    await expect(voidSettlement(newVoidIntent({ groupId: GROUP, settlementId: PAYMENT }))).rejects.toMatchObject({
      code: "settlement_voided",
    });
    expect(readGroup).toHaveBeenCalledWith(GROUP);
    expect(loadSettlement).toHaveBeenCalledWith(PAYMENT, GROUP);
    expect(notified).toEqual([]);
  });

  it("keeps a confirmed write when the reads after it fail", async () => {
    useAppStore.getState().applySettlementDetail(detail());
    vi.mocked(readGroup).mockRejectedValue(new RequestError("network"));
    vi.mocked(loadSettlement).mockRejectedValue(new RequestError("network"));
    vi.mocked(appendSettlementVoid).mockResolvedValue({ ledgerVersion: 11, eventId: 52 });

    await expect(voidSettlement(newVoidIntent({ groupId: GROUP, settlementId: PAYMENT }))).resolves.toMatchObject({
      ledgerVersion: 11,
      eventId: 52,
    });
    expect(notified).toEqual([{ eventId: 52 }]);
  });

  it("skips post-commit refresh and push if the session changes as the write settles", async () => {
    useAppStore.getState().applySettlementDetail(detail());
    vi.mocked(appendSettlementVoid).mockImplementation(async () => {
      startNewSession();
      return { ledgerVersion: 12, eventId: 53 };
    });

    await expect(voidSettlement(newVoidIntent({ groupId: GROUP, settlementId: PAYMENT }))).resolves.toMatchObject({
      ledgerVersion: 12,
      eventId: 53,
    });
    expect(readGroup).not.toHaveBeenCalled();
    expect(loadSettlement).not.toHaveBeenCalled();
    expect(notified).toEqual([]);
  });

  it("replays under the same operation id after a refused first attempt", async () => {
    vi.mocked(appendSettlement)
      .mockRejectedValueOnce(new RequestError("group_locked"))
      .mockResolvedValueOnce({ settlementId: PAYMENT, ledgerVersion: 8, eventId: 42 });
    const input = {
      groupId: GROUP,
      operationId: PAYMENT,
      from: { kind: "user" as const, id: ME },
      toUserId: PEER,
      amountCents: 1500,
    };

    await expect(recordSettlement(input)).rejects.toMatchObject({ code: "group_locked" });
    await expect(recordSettlement(input)).resolves.toEqual({
      groupId: GROUP,
      ledgerVersion: 8,
      eventId: 42,
      settlementId: PAYMENT,
    });
    expect(appendSettlement).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ settlementId: PAYMENT, operationId: PAYMENT }),
    );
    expect(appendSettlement).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ settlementId: PAYMENT, operationId: PAYMENT }),
    );
    expect(notified).toEqual([{ eventId: 42 }]);
  });
});
