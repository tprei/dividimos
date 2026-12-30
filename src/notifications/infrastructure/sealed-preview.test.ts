import { describe, expect, it } from "vitest";
import { aeadOpen, aeadSeal, importAeadKey } from "@/keys/infrastructure/encryption";
import { fromBase64Url, fromUtf8, toBase64Url, utf8 } from "@/shared/kernel/bytes";
import { randomBytes } from "@/keys/infrastructure/hash";
import { pushPreviewAad } from "@/keys/infrastructure/labels";
import {
  type PushPreviewEventKind,
  type SealedPushPreview,
  openWebPushPreview,
  parseSealedPushPreview,
  sealWebPushPreview,
} from "@/notifications/infrastructure/sealed-preview";
import { deriveWebPushPreviewKey } from "@/keys/infrastructure/preview-key";
import { wireMutations } from "@/test/wire-mutations";

const GROUP_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const EPOCH = 7;
const EVENT_ID = 456;
const KIND: PushPreviewEventKind = "expense_created";
const GROUP_NAME = "Republica 9";

async function previewKey(groupId = GROUP_ID, epoch = EPOCH, raw = randomBytes(32)): Promise<CryptoKey> {
  return deriveWebPushPreviewKey({ epochKeyRaw: raw, groupId, epoch });
}

async function sealFixture(key?: CryptoKey): Promise<{ key: CryptoKey; envelope: SealedPushPreview }> {
  const sealKey = key ?? (await previewKey());
  const envelope = await sealWebPushPreview({
    key: sealKey,
    groupId: GROUP_ID,
    epoch: EPOCH,
    eventId: EVENT_ID,
    kind: KIND,
    groupName: GROUP_NAME,
  });
  return { key: sealKey, envelope };
}

function wire(envelope: SealedPushPreview): SealedPushPreview {
  const parsed = parseSealedPushPreview(JSON.parse(JSON.stringify(envelope)));
  if (parsed === null) throw new Error("the sealed envelope does not survive its wire form");
  return parsed;
}

async function sealRaw(
  key: CryptoKey,
  plaintext: string,
  envelope: { groupId: string; epoch: number; eventId: number; kind: string },
): Promise<SealedPushPreview> {
  const sealed = await aeadSeal(
    key,
    utf8(plaintext),
    pushPreviewAad(envelope.groupId, envelope.epoch, envelope.eventId, envelope.kind),
  );
  return { v: 1, ...envelope, ct: toBase64Url(sealed) };
}

describe("deriveWebPushPreviewKey", () => {
  it("returns a nonextractable AES-GCM-256 key with encrypt and decrypt only", async () => {
    const key = await previewKey();
    expect(key.extractable).toBe(false);
    expect(key.type).toBe("secret");
    expect(key.algorithm).toMatchObject({ name: "AES-GCM", length: 256 });
    expect([...key.usages].sort()).toEqual(["decrypt", "encrypt"]);
  });

  it("rejects epoch key bytes that are not 32 long", async () => {
    await expect(
      deriveWebPushPreviewKey({ epochKeyRaw: randomBytes(31), groupId: GROUP_ID, epoch: EPOCH }),
    ).rejects.toThrow();
  });
});

describe("seal and open", () => {
  it("round-trips the canonical group name through the wire envelope", async () => {
    const { key, envelope } = await sealFixture();
    expect(await openWebPushPreview({ key, envelope: wire(envelope) })).toBe(GROUP_NAME);
  });

  it("locks the plaintext framing to exactly v and groupName", async () => {
    const { key, envelope } = await sealFixture();
    const plaintext = await aeadOpen(key, fromBase64Url(envelope.ct), pushPreviewAad(GROUP_ID, EPOCH, EVENT_ID, KIND));
    expect(JSON.parse(fromUtf8(plaintext))).toEqual({ v: 1, groupName: GROUP_NAME });
  });

  it("refuses to open when any AAD-bound field changes", async () => {
    const { key, envelope } = await sealFixture();
    const mutations: Partial<SealedPushPreview>[] = [
      { eventId: EVENT_ID + 1 },
      { epoch: EPOCH + 1 },
      { groupId: "0b7a6d3e-1f2a-4b3c-8d4e-5f6a7b8c9d0e" },
      { kind: "member_invited" },
    ];
    for (const mutation of mutations) {
      expect(await openWebPushPreview({ key, envelope: { ...wire(envelope), ...mutation } })).toBeNull();
    }
  });

  it("refuses a key derived for another group or epoch", async () => {
    const { envelope } = await sealFixture();
    const otherKey = await previewKey(GROUP_ID, EPOCH + 1);
    expect(await openWebPushPreview({ key: otherKey, envelope: wire(envelope) })).toBeNull();
  });

  it("refuses a flipped or truncated ciphertext", async () => {
    const { key, envelope } = await sealFixture();
    const flipped = envelope.ct[0] === "A" ? `B${envelope.ct.slice(1)}` : `A${envelope.ct.slice(1)}`;
    expect(await openWebPushPreview({ key, envelope: { ...envelope, ct: flipped } })).toBeNull();
    expect(await openWebPushPreview({ key, envelope: { ...envelope, ct: envelope.ct.slice(0, -2) } })).toBeNull();
  });

  it("refuses a plaintext that is not the canonical two-field object", async () => {
    const key = await previewKey();
    const cases = [
      '{"v":1,"groupName":"Republica 9","extra":1}',
      '{"groupName":"Republica 9","v":1}',
      '{"v":2,"groupName":"Republica 9"}',
      '{"v":1,"groupName":7}',
      '{"v":1,"groupName":"x\\ud800y"}',
      "not json",
      '{"v":"1","groupName":"Republica 9"}',
      '{"groupName":"Republica 9"}',
      "[]",
      "null",
      '"Republica 9"',
    ];
    for (const plaintext of cases) {
      const envelope = await sealRaw(key, plaintext, {
        groupId: GROUP_ID,
        epoch: EPOCH,
        eventId: EVENT_ID,
        kind: KIND,
      });
      expect(await openWebPushPreview({ key, envelope })).toBeNull();
    }
  });

  it("keeps the ciphertext and the outer envelope within their bounds for the widest allowed name", async () => {
    const widest = "\u{1F30D}".repeat(80);
    const key = await previewKey();
    const envelope = await sealWebPushPreview({
      key,
      groupId: GROUP_ID,
      epoch: EPOCH,
      eventId: EVENT_ID,
      kind: KIND,
      groupName: widest,
    });
    expect(envelope.ct.length).toBeLessThanOrEqual(512);
    expect(JSON.stringify(envelope).length).toBeLessThanOrEqual(2048);
    expect(await openWebPushPreview({ key, envelope })).toBe(widest);
  });
});

describe("parseSealedPushPreview", () => {
  it("returns a fresh six-field object and drops unknown fields", async () => {
    const { envelope } = await sealFixture();
    const parsed = parseSealedPushPreview({ ...wire(envelope), extra: "ignored" });
    expect(parsed).toEqual(envelope);
    expect(Object.keys(parsed ?? {}).sort()).toEqual(["ct", "epoch", "eventId", "groupId", "kind", "v"]);
  });

  it("rejects every malformed field", async () => {
    const { envelope } = await sealFixture();
    const base = wire(envelope);
    const bad: unknown[] = [
      null,
      [],
      "sealed",
      7,
      { ...base, v: 2 },
      { ...base, groupId: 7 },
      { ...base, epoch: "7" },
      { ...base, epoch: 0 },
      { ...base, epoch: 1.5 },
      { ...base, eventId: -3 },
      { ...base, eventId: Number.NaN },
      { ...base, kind: 7 },
      { ...base, ct: "" },
      { ...base, ct: "A".repeat(513) },
      { ...base, ct: "AAAA+AAA" },
      { ...base, ct: "AAAA=" },
      { ...base, ct: 12 },
      { ...base, epoch: 2 ** 53 },
      { ...base, eventId: 2 ** 53 },
      { ...base, v: "1" },
      { v: 1, groupId: GROUP_ID, epoch: EPOCH, eventId: EVENT_ID, kind: KIND },
    ];
    for (const input of bad) {
      expect(parseSealedPushPreview(input)).toBeNull();
    }
  });

  it("admits the widest counters, ciphertext and kind the wire allows", async () => {
    const { envelope } = await sealFixture();
    const base = wire(envelope);
    const admitted = [
      { ...base, epoch: Number.MAX_SAFE_INTEGER },
      { ...base, eventId: Number.MAX_SAFE_INTEGER },
      { ...base, ct: "A".repeat(512) },
      { ...base, ct: "A" },
      { ...base, kind: "" },
    ];
    for (const input of admitted) {
      expect(parseSealedPushPreview(input)).toEqual(input);
    }
  });

  it("admits only the wire mutations the parser's bounds allow", async () => {
    const { envelope } = await sealFixture();
    const accepted: string[] = [];
    for (const { label, value } of wireMutations(wire(envelope))) {
      if (parseSealedPushPreview(value) !== null) accepted.push(label);
    }
    expect(accepted.sort()).toEqual([
      "+extra",
      "ct=x",
      "epoch=1",
      "epoch=2^31",
      "eventId=1",
      "eventId=2^31",
      "groupId=badBytea",
      "groupId=bytea",
      "groupId=empty",
      "groupId=x",
      "kind=badBytea",
      "kind=bytea",
      "kind=empty",
      "kind=x",
      "v=1",
    ]);
  });
});

describe("sealWebPushPreview input validation", () => {
  it("rejects names outside the canonical rule", async () => {
    const key = await previewKey();
    const names = ["", "   ", "x".repeat(81), "bad\u0000name", "x\ud800y"];
    for (const groupName of names) {
      await expect(
        sealWebPushPreview({ key, groupId: GROUP_ID, epoch: EPOCH, eventId: EVENT_ID, kind: KIND, groupName }),
      ).rejects.toThrow();
    }
  });

  it("rejects a non-canonical group id, non-positive counters and empty kinds", async () => {
    const key = await previewKey();
    const base = { key, groupId: GROUP_ID, epoch: EPOCH, eventId: EVENT_ID, kind: KIND, groupName: GROUP_NAME };
    await expect(sealWebPushPreview({ ...base, groupId: GROUP_ID.toUpperCase() })).rejects.toThrow();
    await expect(sealWebPushPreview({ ...base, epoch: 0 })).rejects.toThrow();
    await expect(sealWebPushPreview({ ...base, eventId: -1 })).rejects.toThrow();
    await expect(sealWebPushPreview({ ...base, kind: "" as typeof KIND })).rejects.toThrow();
  });

  it("imports keys only as nonextractable AES-GCM for the envelope test helpers", async () => {
    const key = await importAeadKey(randomBytes(32));
    expect(key.extractable).toBe(false);
  });
});
