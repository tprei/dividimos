import { beforeAll, describe, expect, it, vi } from "vitest";

import { importAeadKey } from "@/keys/infrastructure/encryption";
import { importSigningKey } from "@/keys/infrastructure/signing";
import {
  expenseVersionHash,
  openExpenseContent,
  openExpenseMoney,
  openSettlement,
  sealExpenseVersion,
  sealSettlement,
  sealSettlementVoid,
  verifyExpenseChain,
  verifySettlementVoid,
  type ExpenseEnvelope,
  type ExpenseVersionMetadata,
  type SettlementMetadata,
  type SettlementVoidEnvelope,
  type SettlementVoidMetadata,
  type StoredSettlementEnvelope,
} from "./fact-envelope";
import { sealSettlementBill } from "./settlement-bill";
import type { ContentV1, MoneyV1, SettlementMoneyV1 } from "@/ledger/domain/facts";

const U1 = "00000000-0000-0000-0000-000000000001";
const U2 = "00000000-0000-0000-0000-000000000002";
const GROUP = "10000000-0000-0000-0000-000000000001";
const EXPENSE = "10000000-0000-0000-0000-000000000002";
const SETTLEMENT = "10000000-0000-0000-0000-000000000003";
const OPERATION = "10000000-0000-0000-0000-000000000004";
const GUEST = "10000000-0000-0000-0000-000000000005";

const EPOCH_KEY_HEX = "4142434445464748494a4b4c4d4e4f505152535455565758595a5b5c5d5e5f60";
const U1_PKCS8_HEX = "302e020100300506032b6570042204200102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20";
const U1_PUBLIC_HEX = "79b5562e8fe654f94078b112e8a98ba7901f853ae695bed7e0e3910bad049664";
const U2_PKCS8_HEX = "302e020100300506032b6570042204202122232425262728292a2b2c2d2e2f303132333435363738393a3b3c3d3e3f40";
const U2_PUBLIC_HEX = "e7f162a10bec559afea195e4dce84b69568d5d2cb0963eb446c0685e2b17f2f0";

const IV_A_MONEY = "a0a1a2a3a4a5a6a7a8a9aaab";
const IV_A_CONTENT = "b0b1b2b3b4b5b6b7b8b9babb";
const IV_B_MONEY = "c0c1c2c3c4c5c6c7c8c9cacb";
const IV_B_CONTENT = "d0d1d2d3d4d5d6d7d8d9dadb";
const IV_SETTLEMENT = "e0e1e2e3e4e5e6e7e8e9eaeb";

const A_MONEY_JSON = [
  `{"v":1,"expenseType":"itemized","totalCents":1000,"participants":[{"kind":"user",`,
  `"userId":"00000000-0000-0000-0000-000000000001"},{"kind":"user",`,
  `"userId":"00000000-0000-0000-0000-000000000002"}],"shares":[150,850],`,
  `"payers":[{"participantIndex":0,"amountCents":1000}],`,
  `"assignmentRoomId":"10000000-0000-0000-0000-000000000006"}`,
].join("");

const A_CONTENT_JSON = [
  `{"v":1,"title":"Almoço de equipe","merchantName":"Padaria Central","occurredOn":"2026-11-02",`,
  `"serviceFeeBasisPoints":0,"fixedFeeCents":0,"items":[{"description":"Pão francês",`,
  `"quantityMilliunits":2000,"unitPriceCents":150,"totalPriceCents":300,"icon":null},`,
  `{"description":"Café","quantityMilliunits":1000,"unitPriceCents":700,"totalPriceCents":700,`,
  `"icon":"coffee"}],"itemAssignments":[{"itemIndex":0,"participantIndex":0,"amountCents":150},`,
  `{"itemIndex":0,"participantIndex":1,"amountCents":150},`,
  `{"itemIndex":1,"participantIndex":1,"amountCents":700}],"splitMethod":"equal"}`,
].join("");

const B_MONEY_JSON = [
  `{"v":1,"expenseType":"single_amount","totalCents":1000,"participants":[{"kind":"user",`,
  `"userId":"00000000-0000-0000-0000-000000000002"},{"kind":"guest",`,
  `"guestId":"10000000-0000-0000-0000-000000000005","displayName":"Ana Júlia"},{"kind":"user",`,
  `"userId":"00000000-0000-0000-0000-000000000001"}],"shares":[300,300,400],`,
  `"payers":[{"participantIndex":0,"amountCents":1000}],"assignmentRoomId":null}`,
].join("");

const B_CONTENT_JSON = [
  `{"v":1,"title":"Compras da semana","merchantName":null,"occurredOn":"2026-11-03",`,
  `"serviceFeeBasisPoints":1000,"fixedFeeCents":250,"items":[],"itemAssignments":null,"splitMethod":"fixed"}`,
].join("");

const S_MONEY_JSON = `{"v":1,"amountCents":5000,"allowOverpay":false}`;

const BILL = {
  ct: [
    "f0f1f2f3f4f5f6f7f8f9fafb5c0fb503399300cd92add1ebdaa8faf7094ac282b510bfafb90f03bf4243a6f9be697329",
    "6587d5c6194291a3818381dfdcdfafd849bf12cd34c36e327706ee0cf863d4fb33aa02decd36",
  ].join(""),
  signature:
    "462fd16c38c45d54c0d533a0ec2f70d0ee03987165e2a43a62a9a153f5bb46c41dd0e90cf385ba09dc4b534c4b7a3c5ba99e898482008efa086191a30f1ec105",
};

const A_MONEY_CT = [
  "a0a1a2a3a4a5a6a7a8a9aaab09156503df206d8d9a1764e9d3500051498f60e5f0d3bc52404863db089d5d61b8042184",
  "41a43b4af7e687a5f706dd7fd9d2fa48916bfa915d7eff0aadb244b412bbc858dde789e6fd0bf2a99ae88a797f20d6a1",
  "94ae355328a7a8192bc2afe7d88cecf3d5f6b10bcc03e689abd0249559e45331940cc4bad9effc0bb91d682fc7a15093",
  "a6993dff070b3f9f0f830842c0873ddf13f080e0e7f1df41d8ae967af71dee48c5d1063aa48d05bc7546712f7d565609",
  "c8c0400af4b371c68e8bb4d0adc8b7d1efc2c68e1842e6531dea80a9c075e5524fab18191d4d79154a46005a991de98d",
  "ca48b0cf7a6d3d8a19369014c42aeeabffcfcfcfd394fdedb10b8026463b807b86ad49e823a273d47df7e2a8599bda59",
  "db3afadb3b63d48b1a13c3a967cf8ac6e88bbbe91833b35021fc7fc35245687a86b36c4ebab2aeeeacef0d2c89381762",
  "e55bad9d61d85b2b86279a7b9c1337ee68",
].join("");

const A_CONTENT_CT = [
  "b0b1b2b3b4b5b6b7b8b9babba22ce4a2c5d8dbd30aab79e88926b9086c8dcba5cf6b7339e634ccc46aa30f05b50dd22b",
  "69e1db3789d850162b6989379cf9d42866c89c6ac22ee74496210b5f9ab52715cfb8f5b64c1c08fb172340c55b0ed456",
  "97a5ac1f5beb7a04fd3bcd4631eee38fccc6fa1925beeefda45adf09e6a6d224979abbe6a922833b542ab8ebcf393b6f",
  "102d6224b6d13448c59159bb2edfc9c613731bd1abc44a72c47c78787c428f10fb88fc4001a400fc9c18ffeb7027cb0f",
  "722ed2fae7f5e0c9d6ea9d82c0a5abcc897d17d97fe3575edebffbb27b87979d84e620c64553203a438e6a04f13e683c",
  "68e18412cf797bc25b3999eee1dde35503afaae7a4952e44eb023e94f20c45fa76d02801d20ecdf4febe4ce9183d14fa",
  "ab67e58d291c77a5749ace4a695b5682014dd86d6757c641019428a2a78fb5a39bcb6920e584bbbb0d451daf53847425",
  "bb01edaaf4460b44123d16e4c7a05d8bd2f9ce0a805d971766462fe0ed574c5a1437ab1abdece978f594284a1f51fc9b",
  "64ebf1d3d9ac776e7fbbeb772bc0ee52455c6c7bf7119093c0d5b7a04fa06a1750778b51c631439e058f2b61c443a38b",
  "9a82716c8c145ff61bc1b772571ba63e673a9d1c31197770b8958acd237f8706783b077a4453c5f8ccf56f8f68d87bab",
  "4d92526ca460b50b903b23011fd7a9748e9191ea4b42c83c3309151c25317f6a8e5aec9ed841dec79ffebfb5cce4bdc0",
  "296ad8c273c2795f4289201ef21765f2e9206199b13f08d6ea3c5ecc77c32856b97aa35069a004343c911cfa550ebca4",
  "aa1db547cbff24c9dc4b4811d059b194dbaf990ac06474234b8e9a3312",
].join("");

const A_CONTENT_HASH = "f7ea567a272de0b0cf3617c41519905c10b09ae96780ca21904c51cb9a8db532";
const A_VERSION_HASH = "086fe0f9839c7f7c722d580461867e40389f735c4266743330e26ee28158345c";
const A_SIGNATURE =
  "aa685c100ea697c2338045b19c1658b526bfd03e872010dd9b70c5a3a477a5cf9dd4ebff0844751ac758b8049ba3bb004f57c82839fe84415891c35492dba101";

const B_MONEY_CT = [
  "c0c1c2c3c4c5c6c7c8c9cacb43471f6df8949c828649b7a69679115292862079331663fc9334c8f92a2f17d1f9dd73ca",
  "9b7bb18687dd85f9aec223a48af8238da497887e5d56fff6a34ca3d7b147e048103c81239a10ba69f50210ca6ba1d6fd",
  "e379619da7cb876433b6ca78819698678bc594c3d92f199061bdec499e73e69801acdf650927c53c54fb21bd1f3cdc41",
  "4deaf131ae5c9bd45d8adf9557d1c014170914d66dddc283f27caea2c4a35473c2bd11e8aa044a7b45d46dc4c3ad4df1",
  "d22d1812a2da939b22e742bd125d39571b0aa217d46ecc6195e67fc30913e395061a745588c7e52807fb0e4f786d06c4",
  "048afcc002578b8e7bf12e0d89c9bb67592df6ee3cc9508c1ef3322e3bc0f4efcf893e6c99181a09a962a5fe2d14cbdc",
  "213df62bc390898bacace88ffdfee69d0db5f0b6ec42641d37bdb7b7e06e9436f099e18c9466a4fb6018f926523cea75",
  "ed59f9d5c734834d0d83ad0d5d708761d415981266a9a3095bdded0a22ae41dca2ed355882e88bdf1aea6afff6d0f11d",
  "3c8c09fcad38586d9fb52054917b5168a4fb19e8e498ca1087ea992e10f1011ba888e4a417",
].join("");

const B_CONTENT_CT = [
  "d0d1d2d3d4d5d6d7d8d9dadb29988cfc3f4daa777aed2ca207184ac67c0fd83c34be7610b6e19a8ba0f864aed51e6908",
  "e0ed173210a63366badea953e61f66198abbba183aec377b0d6026ae375d3a52eb3758674ca14db0f0797847413e5129",
  "b9bb8b21cb6ba65d5efbfeddb5bd2fb135c53a6ce6a7e37ed952e7b0592cb5ca816e75df6fc2fd91e2789641d394b63d",
  "73a630b6f9037be92b6a339d3bab065891b129e40a7cb763c34306d448001afe89df512d214e59182fa33c5d4fb29dfe",
  "4086aa8a0a81601f6ca852c63b783202ebeb9b99e97e",
].join("");

const B_CONTENT_HASH = "589c9b6c0418c46093bd4f663029a23513f1f58162510983d6f0a9edf948bfe7";
const B_VERSION_HASH = "cb149350277499b76037749d51128062331cc60fd8876e88f83ff11f5a9fea99";
const B_SIGNATURE =
  "90813491c6af7702262883632e230cabb8efb0a2b94421c613dfb153072d26f5ce1a0e57aa35b375e641940b4f6d8efa3eb48a00bdcef9f87adf4e1f3965ca05";

const S_MONEY_CT = [
  "e0e1e2e3e4e5e6e7e8e9eaeb65fbbbebe8bafacb9000be332fad11181568f550e194d9e627954013230a97ab1696779b",
  "dec7f107e8c83b5b161eeb8bb45c8a25f6d5b2f2b41fb8bc090b5e",
].join("");

const S_SIGNATURE =
  "5d9193c44165cb75e4acdfea9b2ef4247f283343e388dfb324908686566944d82a4045c412a2fac6ac1711af19a4f2057e3a360131b765f4016a0f4dc0ee210f";
const V_SIGNATURE =
  "c8bc24ca4bd4ce8b8fea0060d033d68ce41168f53d58b12bc197e67922b3d213828e3c1965bb76c71ea2b7698ed050d330b6d8901d1bfa0db83d75e0ec684304";

function fromHex(text: string): Uint8Array {
  return new Uint8Array(Buffer.from(text, "hex"));
}

function toHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

function parseJson<T>(text: string): T {
  return JSON.parse(text) as T;
}

function flipLastByte(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes);
  out[out.length - 1] ^= 1;
  return out;
}

async function withPinnedIvs<T>(ivsHex: readonly string[], run: () => Promise<T>): Promise<T> {
  const queue = ivsHex.map(fromHex);
  const spy = vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation((array) => {
    const next = queue.shift();
    if (array === null || next === undefined || array.byteLength !== next.byteLength) {
      throw new Error("unexpected randomness request");
    }
    new Uint8Array(array.buffer, array.byteOffset, array.byteLength).set(next);
    return array;
  });
  try {
    const result = await run();
    expect(queue).toEqual([]);
    return result;
  } finally {
    spy.mockRestore();
  }
}

const EXPENSE_A_METADATA: ExpenseVersionMetadata = {
  kind: "expense_version",
  seq: 1,
  groupId: GROUP,
  expenseId: EXPENSE,
  versionNo: 1,
  authorId: U1,
  authorGeneration: 1,
  epoch: 1,
  schemaVersion: 1,
  lifecycle: "active",
  participantUserIds: [U1, U2],
  guestIds: [],
  createdAt: "2026-11-02T12:00:00.000Z",
};

const EXPENSE_B_METADATA: ExpenseVersionMetadata = {
  kind: "expense_version",
  seq: 2,
  groupId: GROUP,
  expenseId: EXPENSE,
  versionNo: 2,
  authorId: U1,
  authorGeneration: 1,
  epoch: 1,
  schemaVersion: 1,
  lifecycle: "deleted",
  participantUserIds: [U2, U1],
  guestIds: [GUEST],
  createdAt: "2026-11-03T09:30:00.000Z",
};

const SETTLEMENT_METADATA: SettlementMetadata = {
  kind: "settlement",
  seq: 3,
  groupId: GROUP,
  settlementId: SETTLEMENT,
  operationId: OPERATION,
  fromKind: "user",
  fromId: U2,
  toUserId: U1,
  authorId: U2,
  authorGeneration: 1,
  epoch: 1,
  schemaVersion: 1,
  createdAt: "2026-11-04T18:00:00.000Z",
};

const VOID_METADATA: SettlementVoidMetadata = {
  kind: "settlement_void",
  seq: 4,
  groupId: GROUP,
  settlementId: SETTLEMENT,
  authorId: U1,
  authorGeneration: 1,
  createdAt: "2026-11-05T08:15:00.000Z",
};

const ENVELOPE_A: ExpenseEnvelope = {
  ...EXPENSE_A_METADATA,
  moneyCt: fromHex(A_MONEY_CT),
  contentHash: fromHex(A_CONTENT_HASH),
  prevHash: new Uint8Array(32),
  signature: fromHex(A_SIGNATURE),
  versionHash: fromHex(A_VERSION_HASH),
};

const ENVELOPE_B: ExpenseEnvelope = {
  ...EXPENSE_B_METADATA,
  participantUserIds: [U1, U2],
  moneyCt: fromHex(B_MONEY_CT),
  contentHash: fromHex(B_CONTENT_HASH),
  prevHash: fromHex(A_VERSION_HASH),
  signature: fromHex(B_SIGNATURE),
  versionHash: fromHex(B_VERSION_HASH),
};

const STORED_SETTLEMENT: StoredSettlementEnvelope = {
  ...SETTLEMENT_METADATA,
  moneyCt: fromHex(S_MONEY_CT),
  signature: fromHex(S_SIGNATURE),
  allowOverpay: false,
  bill: null,
};

const VOID_ENVELOPE: SettlementVoidEnvelope = {
  ...VOID_METADATA,
  signature: fromHex(V_SIGNATURE),
};

describe("signed fact golden vectors", () => {
  let epochKey: CryptoKey;
  let signerU1: CryptoKey;
  let signerU2: CryptoKey;

  beforeAll(async () => {
    epochKey = await importAeadKey(fromHex(EPOCH_KEY_HEX));
    signerU1 = await importSigningKey(fromHex(U1_PKCS8_HEX));
    signerU2 = await importSigningKey(fromHex(U2_PKCS8_HEX));
  });

  it("seals expense version 1 to the pinned bytes", async () => {
    const sealed = await withPinnedIvs([IV_A_MONEY, IV_A_CONTENT], () =>
      sealExpenseVersion({
        metadata: EXPENSE_A_METADATA,
        money: parseJson<MoneyV1>(A_MONEY_JSON),
        content: parseJson<ContentV1>(A_CONTENT_JSON),
        epochKey,
        signingKey: signerU1,
        prevHash: new Uint8Array(32),
      }),
    );
    expect(toHex(sealed.moneyCt)).toBe(A_MONEY_CT);
    expect(toHex(sealed.contentCt)).toBe(A_CONTENT_CT);
    expect(toHex(sealed.contentHash)).toBe(A_CONTENT_HASH);
    expect(toHex(sealed.signature)).toBe(A_SIGNATURE);
    expect(toHex(sealed.versionHash)).toBe(A_VERSION_HASH);
  });

  it("seals expense version 2 with sorted participants and the chained prevHash", async () => {
    const sealed = await withPinnedIvs([IV_B_MONEY, IV_B_CONTENT], () =>
      sealExpenseVersion({
        metadata: EXPENSE_B_METADATA,
        money: parseJson<MoneyV1>(B_MONEY_JSON),
        content: parseJson<ContentV1>(B_CONTENT_JSON),
        epochKey,
        signingKey: signerU1,
        prevHash: fromHex(A_VERSION_HASH),
      }),
    );
    expect(sealed.participantUserIds).toEqual([U1, U2]);
    expect(toHex(sealed.moneyCt)).toBe(B_MONEY_CT);
    expect(toHex(sealed.contentCt)).toBe(B_CONTENT_CT);
    expect(toHex(sealed.contentHash)).toBe(B_CONTENT_HASH);
    expect(toHex(sealed.signature)).toBe(B_SIGNATURE);
    expect(toHex(sealed.versionHash)).toBe(B_VERSION_HASH);
  });

  it("seals the settlement to the pinned bytes", async () => {
    const sealed = await withPinnedIvs([IV_SETTLEMENT], () =>
      sealSettlement({
        metadata: SETTLEMENT_METADATA,
        money: parseJson<SettlementMoneyV1>(S_MONEY_JSON),
        epochKey,
        signingKey: signerU2,
      }),
    );
    expect(toHex(sealed.moneyCt)).toBe(S_MONEY_CT);
    expect(toHex(sealed.signature)).toBe(S_SIGNATURE);
  });

  it("signs the settlement void to the pinned bytes without drawing randomness", async () => {
    const sealed = await withPinnedIvs([], () => sealSettlementVoid({ metadata: VOID_METADATA, signingKey: signerU1 }));
    expect(toHex(sealed.signature)).toBe(V_SIGNATURE);
  });

  it("opens expense version 1 and recovers content and version hash", async () => {
    const opened = await openExpenseMoney(ENVELOPE_A, epochKey, fromHex(U1_PUBLIC_HEX));
    expect(opened.signatureValid).toBe(true);
    expect(opened.moneyJson).toBe(A_MONEY_JSON);
    expect(opened.money).toEqual(parseJson<MoneyV1>(A_MONEY_JSON));
    await expect(openExpenseContent(ENVELOPE_A, fromHex(A_CONTENT_CT), epochKey)).resolves.toEqual(
      parseJson<ContentV1>(A_CONTENT_JSON),
    );
    expect(toHex(await expenseVersionHash(ENVELOPE_A))).toBe(A_VERSION_HASH);
  });

  it("opens expense version 2 with deleted lifecycle and guest participant", async () => {
    const opened = await openExpenseMoney(ENVELOPE_B, epochKey, fromHex(U1_PUBLIC_HEX));
    expect(opened.signatureValid).toBe(true);
    expect(opened.lifecycle).toBe("deleted");
    expect(opened.guestIds).toEqual([GUEST]);
    expect(opened.moneyJson).toBe(B_MONEY_JSON);
    await expect(openExpenseContent(ENVELOPE_B, fromHex(B_CONTENT_CT), epochKey)).resolves.toEqual(
      parseJson<ContentV1>(B_CONTENT_JSON),
    );
    expect(toHex(await expenseVersionHash(ENVELOPE_B))).toBe(B_VERSION_HASH);
  });

  it("verifies the version chain only in order from the genesis version", async () => {
    await expect(verifyExpenseChain([ENVELOPE_A, ENVELOPE_B])).resolves.toBe(true);
    await expect(verifyExpenseChain([ENVELOPE_B])).resolves.toBe(false);
    await expect(verifyExpenseChain([ENVELOPE_B, ENVELOPE_A])).resolves.toBe(false);
  });

  it("opens the settlement and verifies the void from the pinned bytes", async () => {
    const opened = await openSettlement(STORED_SETTLEMENT, epochKey, fromHex(U2_PUBLIC_HEX));
    expect(opened.signatureValid).toBe(true);
    expect(opened.money).toEqual(parseJson<SettlementMoneyV1>(S_MONEY_JSON));
    expect(opened.allowOverpay).toBe(false);
    await expect(verifySettlementVoid(VOID_ENVELOPE, fromHex(U1_PUBLIC_HEX))).resolves.toBe(true);
  });

  it("rejects a wrong signer or a wrong epoch key", async () => {
    const wrongEpochKey = await importAeadKey(new Uint8Array(32));
    expect(await openExpenseMoney(ENVELOPE_A, epochKey, fromHex(U2_PUBLIC_HEX))).toMatchObject({
      signatureValid: false,
      money: null,
    });
    expect(await openExpenseMoney(ENVELOPE_A, wrongEpochKey, fromHex(U1_PUBLIC_HEX))).toMatchObject({
      signatureValid: false,
      money: null,
    });
    expect(await openSettlement(STORED_SETTLEMENT, epochKey, fromHex(U1_PUBLIC_HEX))).toMatchObject({
      signatureValid: false,
      money: null,
    });
    expect(await openSettlement(STORED_SETTLEMENT, wrongEpochKey, fromHex(U2_PUBLIC_HEX))).toMatchObject({
      signatureValid: false,
      money: null,
    });
    await expect(verifySettlementVoid(VOID_ENVELOPE, fromHex(U2_PUBLIC_HEX))).resolves.toBe(false);
  });

  it("opens the settlement with the bill it was made from", async () => {
    const opened = await openSettlement(
      { ...STORED_SETTLEMENT, bill: { ct: fromHex(BILL.ct), signature: fromHex(BILL.signature) } },
      epochKey,
      fromHex(U2_PUBLIC_HEX),
    );
    expect(opened.money).toEqual({ v: 1, amountCents: 5000, allowOverpay: false });
    expect(opened.signatureValid).toBe(true);
    expect(opened.billExpenseId).toBe("10000000-0000-0000-0000-000000000002");
  });

  it("keeps the money when the bill link is damaged, forged or moved", async () => {
    const scope = { ...SETTLEMENT_METADATA, settlementId: "10000000-0000-0000-0000-000000000004" };
    const moved = await sealSettlementBill({ scope, expenseId: EXPENSE, epochKey, signingKey: signerU2 });
    const forged = await sealSettlementBill({
      scope: SETTLEMENT_METADATA,
      expenseId: EXPENSE,
      epochKey,
      signingKey: signerU1,
    });
    const links = [
      { ct: flipLastByte(fromHex(BILL.ct)), signature: fromHex(BILL.signature) },
      { ct: fromHex(BILL.ct), signature: flipLastByte(fromHex(BILL.signature)) },
      forged,
      moved,
    ];

    for (const bill of links) {
      const opened = await openSettlement({ ...STORED_SETTLEMENT, bill }, epochKey, fromHex(U2_PUBLIC_HEX));
      expect(opened.money).toEqual({ v: 1, amountCents: 5000, allowOverpay: false });
      expect(opened.signatureValid).toBe(true);
      expect(opened.billExpenseId).toBeUndefined();
    }
  });

  it("rejects altered money, content, settlement, or void bytes", async () => {
    expect(
      await openExpenseMoney(
        { ...ENVELOPE_A, moneyCt: flipLastByte(ENVELOPE_A.moneyCt) },
        epochKey,
        fromHex(U1_PUBLIC_HEX),
      ),
    ).toMatchObject({ signatureValid: false, money: null });
    await expect(openExpenseContent(ENVELOPE_A, flipLastByte(fromHex(A_CONTENT_CT)), epochKey)).rejects.toThrow(
      "content ciphertext does not match the attested content hash",
    );
    expect(
      await openSettlement(
        { ...STORED_SETTLEMENT, moneyCt: flipLastByte(STORED_SETTLEMENT.moneyCt) },
        epochKey,
        fromHex(U2_PUBLIC_HEX),
      ),
    ).toMatchObject({ signatureValid: false, money: null });
    await expect(verifySettlementVoid({ ...VOID_ENVELOPE, authorGeneration: 2 }, fromHex(U1_PUBLIC_HEX))).resolves.toBe(
      false,
    );
  });
});
