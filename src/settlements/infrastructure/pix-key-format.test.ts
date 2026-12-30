import { describe, expect, it } from "vitest";
import { aeadSeal, generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { utf8 } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import { groupPixAad, openGroupPix, openOwnPix, pixHint, sealGroupPix, sealOwnPix } from "./pix-key-format";
import { type PixVaultV1 } from "../domain/pix-key";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const PEER_ID = "22222222-2222-4222-8222-222222222222";
const GROUP_ID = "33333333-3333-4333-8333-333333333333";
const RANDOM_KEY = "0f1e2d3c-4b5a-6978-8976-a5b4c3d2e1f0";
const CPF = "52998224725";

const PIX: PixVaultV1 = { v: 1, type: "random", key: RANDOM_KEY };

async function account(userId: string, generation: number): Promise<UnlockedAccount> {
  const key = await importAeadKey(generateSymmetricKeyBytes());
  const raw = generateSymmetricKeyBytes();
  return {
    userId,
    generation,
    identityPublicRaw: raw,
    encryptionPublicRaw: raw,
    signingKey: key,
    decryptionKey: key,
    selfDataKey: key,
    receiptDigestKey: raw,
    vendorDataKey: await importAeadKey(generateSymmetricKeyBytes()),
  };
}

describe("pix vault", () => {
  it("round-trips the own vault under the self-data key", async () => {
    const self = await account(USER_ID, 1);

    const opened = await openOwnPix(self, await sealOwnPix(self, PIX));

    expect(opened).toEqual(PIX);
    expect(pixHint(opened)).toBe("0f1e2d3c...e1f0");
  });

  it("refuses another account, generation or a flipped byte for the own vault", async () => {
    const self = await account(USER_ID, 1);
    const sealed = await sealOwnPix(self, PIX);
    const flipped = sealed.slice();
    flipped[flipped.length - 1] ^= 0x01;

    await expect(openOwnPix(await account(PEER_ID, 1), sealed)).rejects.toMatchObject({ code: "decrypt_failed" });
    await expect(openOwnPix(await account(USER_ID, 2), sealed)).rejects.toMatchObject({ code: "decrypt_failed" });
    await expect(openOwnPix(self, flipped)).rejects.toMatchObject({ code: "decrypt_failed" });
  });

  it("round-trips the group vault and refuses another group, payee, epoch or key", async () => {
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const scope = { groupId: GROUP_ID, userId: USER_ID, epoch: 3 };
    const sealed = await sealGroupPix({ ...scope, key, pix: PIX });

    expect(await openGroupPix({ ...scope, key, ct: sealed })).toEqual(PIX);

    await expect(openGroupPix({ ...scope, groupId: PEER_ID, key, ct: sealed })).rejects.toMatchObject({
      code: "decrypt_failed",
    });
    await expect(openGroupPix({ ...scope, userId: PEER_ID, key, ct: sealed })).rejects.toMatchObject({
      code: "decrypt_failed",
    });
    await expect(openGroupPix({ ...scope, epoch: 4, key, ct: sealed })).rejects.toMatchObject({
      code: "decrypt_failed",
    });
    await expect(
      openGroupPix({ ...scope, key: await importAeadKey(generateSymmetricKeyBytes()), ct: sealed }),
    ).rejects.toMatchObject({ code: "decrypt_failed" });
  });

  it("accepts only the canonical three keys in order with a valid key of its type", async () => {
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const scope = { groupId: GROUP_ID, userId: USER_ID, epoch: 1 };
    const variants = [
      JSON.stringify({ type: "random", v: 1, key: RANDOM_KEY }),
      JSON.stringify({ v: 1, type: "random" }),
      JSON.stringify({ v: 1, type: "random", key: RANDOM_KEY, extra: null }),
      JSON.stringify([1, "random", RANDOM_KEY]),
      JSON.stringify({ v: 2, type: "random", key: RANDOM_KEY }),
      JSON.stringify({ v: 1, type: "cnpj", key: RANDOM_KEY }),
      JSON.stringify({ v: 1, type: "cpf", key: CPF.slice(0, 10) }),
      "não sou json",
    ];
    for (const variant of variants) {
      const sealed = await aeadSeal(key, utf8(variant), groupPixAad(scope));
      await expect(openGroupPix({ ...scope, key, ct: sealed })).rejects.toBeInstanceOf(CryptoError);
    }
  });

  it("reports an unknown schema version as unsupported", async () => {
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const scope = { groupId: GROUP_ID, userId: USER_ID, epoch: 1 };
    const sealed = await aeadSeal(
      key,
      utf8(JSON.stringify({ v: 99, type: "random", key: RANDOM_KEY })),
      groupPixAad(scope),
    );
    await expect(openGroupPix({ ...scope, key, ct: sealed })).rejects.toMatchObject({ code: "unsupported" });
  });

  it("rejects swapped keys and own extra keys", async () => {
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const scope = { groupId: GROUP_ID, userId: USER_ID, epoch: 1 };
    for (const variant of [
      `{"__proto__":null,"v":1,"type":"random","key":"${RANDOM_KEY}"}`,
      `{"type":"random","v":1,"key":"${RANDOM_KEY}"}`,
    ]) {
      const sealed = await aeadSeal(key, utf8(variant), groupPixAad(scope));
      await expect(openGroupPix({ ...scope, key, ct: sealed })).rejects.toMatchObject({ code: "malformed" });
    }
  });

  it("accepts irregular whitespace because only key order is canonical", async () => {
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const scope = { groupId: GROUP_ID, userId: USER_ID, epoch: 1 };
    const sealed = await aeadSeal(key, utf8(JSON.stringify(PIX, null, 2)), groupPixAad(scope));
    await expect(openGroupPix({ ...scope, key, ct: sealed })).resolves.toEqual(PIX);
  });

  it("seals every supported key type and rejects a key that fails validation", async () => {
    const self = await account(USER_ID, 1);
    const cpf: PixVaultV1 = { v: 1, type: "cpf", key: CPF };
    const email: PixVaultV1 = { v: 1, type: "email", key: "ana@dividimos.app" };
    const phone: PixVaultV1 = { v: 1, type: "phone", key: "+5521998765432" };

    expect(await openOwnPix(self, await sealOwnPix(self, cpf))).toEqual(cpf);
    expect(await openOwnPix(self, await sealOwnPix(self, email))).toEqual(email);
    expect(await openOwnPix(self, await sealOwnPix(self, phone))).toEqual(phone);
    expect(pixHint(cpf)).toBe("***.***.*47*-25");

    await expect(sealOwnPix(self, { v: 1, type: "cpf", key: "11111111111" })).rejects.toBeInstanceOf(CryptoError);
    await expect(sealOwnPix(self, { v: 1, type: "email", key: "ana@dividimos" })).rejects.toBeInstanceOf(CryptoError);
    await expect(sealOwnPix(self, { v: 1, type: "random", key: "não é uuid" })).rejects.toBeInstanceOf(CryptoError);
  });
});
