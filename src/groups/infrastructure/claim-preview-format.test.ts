import { describe, expect, it } from "vitest";
import { aeadSeal, generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import {
  claimPreviewAad,
  encodeGuestClaimPreview,
  openGuestClaimPreview,
  sealGuestClaimPreview,
  type GuestClaimPreview,
} from "./claim-preview-format";
import { fromUtf8, utf8 } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";

const SCOPE = {
  groupId: "33333333-3333-4333-8333-333333333333",
  guestId: "55555555-5555-4555-8555-555555555555",
  versionNo: 2,
};
const PREVIEW: GuestClaimPreview = {
  v: 3,
  displayName: "Convidada",
  expenseTitle: "Almoço",
  shareCents: 800,
  groupName: "Praia",
  owedCents: 32_000,
  countedAtSeq: 41,
};

describe("guest claim preview", () => {
  it("round-trips the exact preview under the link key and its scope", async () => {
    const linkKey = generateSymmetricKeyBytes();

    const opened = await openGuestClaimPreview({
      linkKey,
      scope: SCOPE,
      sealed: await sealGuestClaimPreview({ linkKey, scope: SCOPE, preview: PREVIEW }),
    });

    expect(opened).toEqual(PREVIEW);
  });

  it("accepts the ledger's trimmed code-point bounds and keeps the exact strings", async () => {
    const linkKey = generateSymmetricKeyBytes();
    const preview = {
      ...PREVIEW,
      displayName: ` ${"🍕".repeat(80)} `,
      expenseTitle: `Jantar ${"🍕".repeat(153)}`,
      groupName: ` ${"🍕".repeat(80)} `,
    };

    const sealed = await sealGuestClaimPreview({ linkKey, scope: SCOPE, preview });

    await expect(openGuestClaimPreview({ linkKey, scope: SCOPE, sealed })).resolves.toEqual(preview);
  });

  it("refuses another key, a flipped byte, or another scope", async () => {
    const linkKey = generateSymmetricKeyBytes();
    const sealed = await sealGuestClaimPreview({ linkKey, scope: SCOPE, preview: PREVIEW });
    const flipped = sealed.slice();
    flipped[flipped.length - 1] ^= 0x01;

    await expect(
      openGuestClaimPreview({ linkKey: generateSymmetricKeyBytes(), scope: SCOPE, sealed }),
    ).rejects.toMatchObject({ code: "decrypt_failed" });
    await expect(openGuestClaimPreview({ linkKey, scope: SCOPE, sealed: flipped })).rejects.toMatchObject({
      code: "decrypt_failed",
    });
    await expect(openGuestClaimPreview({ linkKey, scope: { ...SCOPE, versionNo: 3 }, sealed })).rejects.toMatchObject({
      code: "decrypt_failed",
    });
    await expect(
      openGuestClaimPreview({
        linkKey,
        scope: { ...SCOPE, guestId: "66666666-6666-4666-8666-666666666666" },
        sealed,
      }),
    ).rejects.toMatchObject({ code: "decrypt_failed" });
  });
  it("accepts only the canonical keys in order", async () => {
    const raw = generateSymmetricKeyBytes();
    const key = await importAeadKey(raw);
    const { v, displayName, countedAtSeq, ...numbers } = PREVIEW;
    const variants = [
      JSON.stringify({ displayName, v, ...numbers, countedAtSeq }),
      JSON.stringify({ v, displayName, ...numbers }),
      JSON.stringify({ ...PREVIEW, extra: null }),
      JSON.stringify(Object.values(PREVIEW)),
      JSON.stringify({ ...PREVIEW, v: 2 }),
      JSON.stringify({ v: 3, displayName, expenseTitle: "Almoço", shareCents: 800, groupName: "Praia" }),
      "não sou json",
    ];
    for (const variant of variants) {
      const sealed = await aeadSeal(key, utf8(variant), claimPreviewAad(SCOPE));
      await expect(openGuestClaimPreview({ linkKey: raw, scope: SCOPE, sealed })).rejects.toBeInstanceOf(CryptoError);
    }
  });

  it("still opens what links from before were sealed with", async () => {
    const raw = generateSymmetricKeyBytes();
    const sealed = await aeadSeal(
      await importAeadKey(raw),
      utf8('{"v":2,"displayName":"Convidada","expenseTitle":"Almoço","shareCents":800,"groupName":"Praia"}'),
      claimPreviewAad(SCOPE),
    );
    await expect(openGuestClaimPreview({ linkKey: raw, scope: SCOPE, sealed })).resolves.toEqual({
      v: 2,
      displayName: "Convidada",
      expenseTitle: "Almoço",
      shareCents: 800,
      groupName: "Praia",
    });
  });

  it("reports an unknown schema version as unsupported", async () => {
    const raw = generateSymmetricKeyBytes();
    const sealed = await aeadSeal(
      await importAeadKey(raw),
      utf8(JSON.stringify({ ...PREVIEW, v: 99 })),
      claimPreviewAad(SCOPE),
    );
    await expect(openGuestClaimPreview({ linkKey: raw, scope: SCOPE, sealed })).rejects.toMatchObject({
      code: "unsupported",
    });
  });

  it("rejects swapped keys and own extra keys", async () => {
    const raw = generateSymmetricKeyBytes();
    const key = await importAeadKey(raw);
    const canonical = fromUtf8(encodeGuestClaimPreview(PREVIEW));
    for (const variant of [
      canonical.replace("{", '{"__proto__":null,'),
      canonical.replace('"v":3,"displayName":"Convidada"', '"displayName":"Convidada","v":3'),
    ]) {
      const sealed = await aeadSeal(key, utf8(variant), claimPreviewAad(SCOPE));
      await expect(openGuestClaimPreview({ linkKey: raw, scope: SCOPE, sealed })).rejects.toMatchObject({
        code: "malformed",
      });
    }
  });

  it("accepts irregular whitespace because only key order is canonical", async () => {
    const raw = generateSymmetricKeyBytes();
    const sealed = await aeadSeal(
      await importAeadKey(raw),
      utf8(JSON.stringify(PREVIEW, null, 2)),
      claimPreviewAad(SCOPE),
    );
    await expect(openGuestClaimPreview({ linkKey: raw, scope: SCOPE, sealed })).resolves.toEqual(PREVIEW);
  });

  it("refuses unknown schema versions and out-of-bounds values", () => {
    const bad: GuestClaimPreview[] = [
      { ...PREVIEW, displayName: "   " },
      { ...PREVIEW, displayName: "🍕".repeat(81) },
      { ...PREVIEW, expenseTitle: "" },
      { ...PREVIEW, expenseTitle: "🍕".repeat(161) },
      { ...PREVIEW, shareCents: -1 },
      { ...PREVIEW, shareCents: 100_000_000 },
      { ...PREVIEW, shareCents: 800.5 },
      { ...PREVIEW, groupName: "   " },
      { ...PREVIEW, groupName: "🍕".repeat(81) },
      { ...PREVIEW, owedCents: -1 },
      { ...PREVIEW, countedAtSeq: 0 },
    ];
    for (const preview of bad) {
      expect(() => encodeGuestClaimPreview(preview)).toThrow(CryptoError);
    }
  });

  it("re-encodes a decoded preview to the same bytes", () => {
    const bytes = encodeGuestClaimPreview(PREVIEW);

    expect(fromUtf8(bytes)).toBe(
      '{"v":3,"displayName":"Convidada","expenseTitle":"Almoço","shareCents":800,"groupName":"Praia","owedCents":32000,"countedAtSeq":41}',
    );
    expect(encodeGuestClaimPreview(JSON.parse(fromUtf8(bytes)))).toEqual(bytes);
  });
});
