import { beforeAll, describe, expect, it, vi } from "vitest";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { importSigningKey } from "@/keys/infrastructure/signing";
import { openSettlementBill, sealSettlementBill, type SettlementBillScope } from "./settlement-bill";

const SCOPE: SettlementBillScope = {
  groupId: "10000000-0000-0000-0000-000000000001",
  settlementId: "10000000-0000-0000-0000-000000000003",
  authorId: "00000000-0000-0000-0000-000000000002",
  authorGeneration: 1,
  epoch: 1,
};
const EXPENSE = "10000000-0000-0000-0000-000000000002";
const EPOCH_KEY_HEX = "4142434445464748494a4b4c4d4e4f505152535455565758595a5b5c5d5e5f60";
const U1_PUBLIC_HEX = "79b5562e8fe654f94078b112e8a98ba7901f853ae695bed7e0e3910bad049664";
const U2_PKCS8_HEX = "302e020100300506032b6570042204202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f40";
const U2_PUBLIC_HEX = "e7f162a10bec559afea195e4dce84b69568d5d2cb0963eb446c0685e2b17f2f0";
const IV_HEX = "f0f1f2f3f4f5f6f7f8f9fafb";
const BILL_CT = [
  "f0f1f2f3f4f5f6f7f8f9fafb5c0fb503399300cd92add1ebdaa8faf7094ac282b510bfafb90f03bf4243a6f9be697329",
  "6587d5c6194291a3818381dfdcdfafd849bf12cd34c36e327706ee0cf863d4fb33aa02decd36",
].join("");
const BILL_SIGNATURE =
  "462fd16c38c45d54c0d533a0ec2f70d0ee03987165e2a43a62a9a153f5bb46c41dd0e90cf385ba09dc4b534c4b7a3c5ba99e898482008efa086191a30f1ec105";

const fromHex = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, "hex"));
const toHex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");

function flipLastByte(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes);
  out[out.length - 1] ^= 1;
  return out;
}

const pinned = { ct: fromHex(BILL_CT), signature: fromHex(BILL_SIGNATURE) };

describe("settlement bill link", () => {
  let epochKey: CryptoKey;
  let otherEpochKey: CryptoKey;
  let signingKey: CryptoKey;

  beforeAll(async () => {
    epochKey = await importAeadKey(fromHex(EPOCH_KEY_HEX));
    otherEpochKey = await importAeadKey(new Uint8Array(32).fill(9));
    signingKey = await importSigningKey(fromHex(U2_PKCS8_HEX));
  });

  const open = (overrides: Partial<Parameters<typeof openSettlementBill>[0]> = {}) =>
    openSettlementBill({
      scope: SCOPE,
      sealed: pinned,
      epochKey,
      identityPublicRaw: fromHex(U2_PUBLIC_HEX),
      ...overrides,
    });

  it("seals to the pinned bytes", async () => {
    const spy = vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation((array) => {
      if (array === null) throw new Error("unexpected randomness request");
      new Uint8Array(array.buffer, array.byteOffset, array.byteLength).set(fromHex(IV_HEX));
      return array;
    });
    try {
      const sealed = await sealSettlementBill({ scope: SCOPE, expenseId: EXPENSE, epochKey, signingKey });
      expect(toHex(sealed.ct)).toBe(BILL_CT);
      expect(toHex(sealed.signature)).toBe(BILL_SIGNATURE);
    } finally {
      spy.mockRestore();
    }
  });

  it("opens the pinned bytes", async () => {
    await expect(open()).resolves.toBe(EXPENSE);
  });

  it("reads a damaged ciphertext as no bill", async () => {
    await expect(open({ sealed: { ...pinned, ct: flipLastByte(pinned.ct) } })).resolves.toBeUndefined();
  });

  it("reads a damaged signature as no bill", async () => {
    await expect(open({ sealed: { ...pinned, signature: flipLastByte(pinned.signature) } })).resolves.toBeUndefined();
  });

  it("reads a link signed by someone else as no bill", async () => {
    await expect(open({ identityPublicRaw: fromHex(U1_PUBLIC_HEX) })).resolves.toBeUndefined();
  });

  it("reads a link moved to another payment as no bill", async () => {
    const scope = { ...SCOPE, settlementId: "10000000-0000-0000-0000-000000000004" };
    await expect(open({ scope })).resolves.toBeUndefined();
  });

  it("reads a link it cannot decrypt as no bill", async () => {
    await expect(open({ epochKey: otherEpochKey })).resolves.toBeUndefined();
  });
});
