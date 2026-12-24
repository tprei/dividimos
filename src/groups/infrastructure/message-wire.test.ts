import { describe, expect, it } from "vitest";
import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { toPgBytea } from "@/shared/kernel/bytes";
import { type ChatEnvelope, sealChat } from "@/groups/infrastructure/message-format";
import { CryptoError, type CryptoErrorCode } from "@/shared/kernel/crypto-error";
import { generateIdentityKeyPair, importSigningKey } from "@/keys/infrastructure/signing";
import { wireMutations } from "@/test/wire-mutations";
import {
  decodeSealedChatRow,
  openSealedChatRow,
  type SealedChatLive,
  type SealedChatRow,
  type SealedChatTombstone,
} from "./message-wire";

const MESSAGE_ID = "5c4b3a29-1807-4f6e-8d5c-4b3a29180700";
const GROUP_ID = "0f1e2d3c-4b5a-4968-8778-6a5b4c3d2e1f";
const CLIENT_ID = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const SENDER_ID = "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d";
const OTHER_GROUP_ID = "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e";
const OTHER_CLIENT_ID = "3c4d5e6f-7a8b-4c9d-8e0f-2a3b4c5d6e7f";
const OTHER_SENDER_ID = "4d5e6f7a-8b9c-4d0e-9f1a-3b4c5d6e7f80";
const CREATED_AT = "2026-03-01T12:00:00.000Z";
const CREATED_AT_CANONICAL = "2026-03-01T12:00:00.000000Z";
const SENDER = { id: SENDER_ID, handle: "ana", name: "Ana", avatarUrl: null };
const DECODED_SENDER = { ...SENDER, isBot: false };
const SCOPE = { groupId: GROUP_ID, clientId: CLIENT_ID, senderId: SENDER_ID, senderGeneration: 2, epoch: 3 };

function hexBytes(length: number): string {
  return `\\x${"ab".repeat(length)}`;
}

const SHAPE_ROW = {
  id: MESSAGE_ID,
  clientId: CLIENT_ID,
  groupId: GROUP_ID,
  senderId: SENDER_ID,
  createdAt: CREATED_AT,
  sender: SENDER,
  erased: false,
  epoch: 3,
  senderGeneration: 2,
  ct: hexBytes(62),
  commitment: hexBytes(32),
  signature: hexBytes(64),
};

const TOMBSTONE_ROW = {
  id: MESSAGE_ID,
  clientId: CLIENT_ID,
  groupId: GROUP_ID,
  senderId: SENDER_ID,
  createdAt: CREATED_AT,
  sender: SENDER,
  erased: true,
  epoch: null,
  senderGeneration: null,
  ct: null,
  commitment: null,
  signature: null,
};

interface Fixture {
  key: CryptoKey;
  signingKey: CryptoKey;
  publicRaw: Uint8Array;
}

async function fixture(): Promise<Fixture> {
  const identity = await generateIdentityKeyPair();
  return {
    key: await importAeadKey(generateSymmetricKeyBytes()),
    signingKey: await importSigningKey(identity.privatePkcs8),
    publicRaw: identity.publicRaw,
  };
}

function sealFor(f: Fixture, text: string): Promise<ChatEnvelope> {
  return sealChat({ scope: SCOPE, key: f.key, signingKey: f.signingKey, text });
}

function liveRow(envelope: ChatEnvelope, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: MESSAGE_ID,
    clientId: envelope.clientId,
    groupId: envelope.groupId,
    senderId: envelope.senderId,
    createdAt: CREATED_AT,
    sender: SENDER,
    erased: false,
    epoch: envelope.epoch,
    senderGeneration: envelope.senderGeneration,
    ct: toPgBytea(envelope.ct),
    commitment: toPgBytea(envelope.commitment),
    signature: toPgBytea(envelope.signature),
    ...overrides,
  };
}

function decodeOk(raw: unknown): SealedChatRow {
  const result = decodeSealedChatRow(raw);
  if (!result.ok) throw new Error(`row rejected at ${result.issue.path.join(".")}`);
  return result.value;
}

function decodeLive(raw: unknown): SealedChatLive {
  const row = decodeOk(raw);
  if (!row.erased) return row;
  throw new Error("expected a live chat row");
}

function decodeTombstone(raw: unknown): SealedChatTombstone {
  const row = decodeOk(raw);
  if (row.erased) return row;
  throw new Error("expected a chat tombstone");
}

function expectRejected(raw: unknown, path: readonly (string | number)[]): void {
  expect(decodeSealedChatRow(raw)).toEqual({ ok: false, issue: { code: "invalid_wire", path } });
}

async function expectOpenCode(run: Promise<unknown>, code: CryptoErrorCode): Promise<void> {
  await expect(run).rejects.toBeInstanceOf(CryptoError);
  await expect(run).rejects.toMatchObject({ code });
}

describe("decodeSealedChatRow tombstones", () => {
  it.each([
    ["no sender", null, null],
    ["a public sender", SENDER, DECODED_SENDER],
  ] as const)("decodes a tombstone with %s and no sealed fields", (_label, rawSender, sender) => {
    expect(decodeSealedChatRow({ ...TOMBSTONE_ROW, sender: rawSender })).toEqual({
      ok: true,
      value: {
        id: MESSAGE_ID,
        clientId: CLIENT_ID,
        groupId: GROUP_ID,
        senderId: SENDER_ID,
        createdAt: CREATED_AT_CANONICAL,
        sender,
        erased: true,
        epoch: null,
        senderGeneration: null,
        ct: null,
        commitment: null,
        signature: null,
      },
    });
  });

  it.each([
    ["epoch", 3],
    ["senderGeneration", 2],
    ["ct", hexBytes(62)],
    ["commitment", hexBytes(32)],
    ["signature", hexBytes(64)],
  ] as const)("rejects a tombstone whose %s is still set", (field, value) => {
    expectRejected({ ...TOMBSTONE_ROW, [field]: value }, [field]);
  });

  it("rejects a tombstone with an extra key", () => {
    expectRejected({ ...TOMBSTONE_ROW, content: "oi" }, ["content"]);
  });

  it("rejects a tombstone missing a sealed field", () => {
    const row: Record<string, unknown> = { ...TOMBSTONE_ROW };
    delete row.commitment;
    expectRejected(row, ["commitment"]);
  });

  it("rejects a tombstone whose sender profile points at another author", () => {
    expectRejected({ ...TOMBSTONE_ROW, sender: { ...SENDER, id: OTHER_SENDER_ID } }, ["sender", "id"]);
  });
});

describe("decodeSealedChatRow live rows", () => {
  it("decodes the sealed fields as the stored bytea text", () => {
    expect(decodeOk(SHAPE_ROW)).toEqual({
      id: MESSAGE_ID,
      clientId: CLIENT_ID,
      groupId: GROUP_ID,
      senderId: SENDER_ID,
      createdAt: CREATED_AT_CANONICAL,
      sender: DECODED_SENDER,
      erased: false,
      epoch: 3,
      senderGeneration: 2,
      ct: hexBytes(62),
      commitment: hexBytes(32),
      signature: hexBytes(64),
    });
  });

  it.each([
    ["ct", 62],
    ["ct", 8192],
  ] as const)("accepts a %s of %i bytes", (field, bytes) => {
    expect(decodeOk({ ...SHAPE_ROW, [field]: hexBytes(bytes) })).toMatchObject({
      erased: false,
      [field]: hexBytes(bytes),
    });
  });

  it.each([
    ["ct", 61],
    ["ct", 8193],
    ["commitment", 31],
    ["commitment", 33],
    ["signature", 63],
    ["signature", 65],
  ] as const)("rejects a %s of %i bytes", (field, bytes) => {
    expectRejected({ ...SHAPE_ROW, [field]: hexBytes(bytes) }, [field]);
  });

  it.each([
    ["uppercase hex", `\\x${"AB".repeat(62)}`],
    ["no \\x prefix", "ab".repeat(62)],
    ["an odd digit count", `\\x${"ab".repeat(61)}a`],
    ["no bytes", "\\x"],
    ["null", null],
  ] as const)("rejects a ct given as %s", (_label, ct) => {
    expectRejected({ ...SHAPE_ROW, ct }, ["ct"]);
  });

  it.each([
    ["epoch", 2147483647],
    ["senderGeneration", 2147483647],
  ] as const)("accepts %s at the int4 maximum", (field, value) => {
    expect(decodeOk({ ...SHAPE_ROW, [field]: value })).toMatchObject({ erased: false, [field]: value });
  });

  it.each([
    ["epoch", 0],
    ["epoch", 1.5],
    ["epoch", Number.MAX_SAFE_INTEGER + 1],
    ["epoch", 2147483648],
    ["senderGeneration", 0],
    ["senderGeneration", "2"],
    ["senderGeneration", 2147483648],
  ] as const)("rejects %s set to %s", (field, value) => {
    expectRejected({ ...SHAPE_ROW, [field]: value }, [field]);
  });

  it.each([
    ["id", MESSAGE_ID.toUpperCase()],
    ["clientId", CLIENT_ID.toUpperCase()],
    ["groupId", "not-a-uuid"],
    ["senderId", ""],
  ] as const)("rejects %s that is not a canonical lower-case UUID", (field, value) => {
    expectRejected({ ...SHAPE_ROW, [field]: value }, [field]);
  });

  it.each([
    ["createdAt", 12],
    ["erased", "false"],
    ["sender", "Ana"],
  ] as const)("rejects a %s of the wrong type", (field, value) => {
    expectRejected({ ...SHAPE_ROW, [field]: value }, [field]);
  });

  it.each([
    ["an unparseable string", "nope"],
    ["a date without a zone", "2026-03-01T12:00:00"],
    ["a non-UTC offset", "2026-03-01T12:00:00.000-03:00"],
    ["a seven-digit fraction", "2026-03-01T12:00:00.0000001Z"],
  ] as const)("rejects %s as createdAt", (_label, createdAt) => {
    expectRejected({ ...SHAPE_ROW, createdAt }, ["createdAt"]);
  });

  it("normalizes createdAt to UTC microseconds", () => {
    expect(decodeOk({ ...SHAPE_ROW, createdAt: "2026-03-01T09:30:00.5Z" })).toMatchObject({
      createdAt: "2026-03-01T09:30:00.500000Z",
    });
  });

  it("keeps same-millisecond createdAt values distinct at microsecond precision", () => {
    const first = decodeOk({ ...SHAPE_ROW, createdAt: "2026-03-01T12:00:00.000000Z" });
    const second = decodeOk({ ...SHAPE_ROW, createdAt: "2026-03-01T12:00:00.000500Z" });
    expect(first.createdAt).not.toBe(second.createdAt);
    expect(second.createdAt).toBe("2026-03-01T12:00:00.000500Z");
  });

  it("rejects a sender profile whose id is not the signed sender", () => {
    expectRejected({ ...SHAPE_ROW, sender: { ...SENDER, id: OTHER_SENDER_ID } }, ["sender", "id"]);
  });

  it("decodes a live row with no sender profile", () => {
    expect(decodeLive({ ...SHAPE_ROW, sender: null })).toMatchObject({ erased: false, sender: null });
  });

  it.each(["epoch", "senderGeneration", "ct", "commitment", "signature"] as const)(
    "rejects a live row whose %s is null",
    (field) => {
      expectRejected({ ...SHAPE_ROW, [field]: null }, [field]);
    },
  );

  it("rejects a live row with an extra key", () => {
    expectRejected({ ...SHAPE_ROW, content: "oi" }, ["content"]);
  });

  it("rejects own __proto__ and constructor keys as extras", () => {
    const proto: Record<string, unknown> = {};
    Object.defineProperty(proto, "__proto__", { value: "oi", enumerable: true });
    expectRejected({ ...SHAPE_ROW, ...proto }, ["__proto__"]);
    expectRejected({ ...SHAPE_ROW, constructor: "oi" }, ["constructor"]);
  });

  it("rejects a live row missing its signature", () => {
    const row: Record<string, unknown> = { ...SHAPE_ROW };
    delete row.signature;
    expectRejected(row, ["signature"]);
  });
});

describe("decodeSealedChatRow wire mutations", () => {
  it("accepts only the single-field mutations the live schema allows", () => {
    const accepted = wireMutations(SHAPE_ROW)
      .filter(({ value }) => decodeSealedChatRow(value).ok)
      .map(({ label }) => label);
    expect(accepted).toEqual(["sender=null", "epoch=1", "senderGeneration=1"]);
  });

  it("accepts only the single-field mutations the tombstone schema allows", () => {
    const accepted = wireMutations(TOMBSTONE_ROW)
      .filter(({ value }) => decodeSealedChatRow(value).ok)
      .map(({ label }) => label);
    expect(accepted).toEqual([
      "sender=null",
      "erased=true",
      "epoch=null",
      "senderGeneration=null",
      "ct=null",
      "commitment=null",
      "signature=null",
    ]);
  });
});

describe("openSealedChatRow", () => {
  it("opens a live row to its text and to the evidence its wire fields carry", async () => {
    const f = await fixture();
    const envelope = await sealFor(f, "Oi, tudo bem?");
    const opened = await openSealedChatRow(decodeLive(liveRow(envelope)), f.key, f.publicRaw);
    expect(opened).toEqual({
      id: MESSAGE_ID,
      clientId: CLIENT_ID,
      groupId: GROUP_ID,
      senderId: SENDER_ID,
      createdAt: CREATED_AT_CANONICAL,
      sender: DECODED_SENDER,
      erased: false,
      content: "Oi, tudo bem?",
      evidence: {
        scope: SCOPE,
        commitment: envelope.commitment,
        signature: envelope.signature,
        salt: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      },
    });
  });

  it("opens a 2,000-scalar text of four-byte scalars carried on the wire", async () => {
    const f = await fixture();
    const text = "\u{1F600}".repeat(2000);
    const envelope = await sealFor(f, text);
    const opened = await openSealedChatRow(decodeLive(liveRow(envelope)), f.key, f.publicRaw);
    expect(opened.content).toBe(text);
  });

  it("rejects a stored ciphertext changed after sealing as bad_signature", async () => {
    const f = await fixture();
    const envelope = await sealFor(f, "Oi");
    const ct = envelope.ct.slice();
    ct[40] ^= 0x01;
    const row = decodeLive(liveRow(envelope, { ct: toPgBytea(ct) }));
    await expectOpenCode(openSealedChatRow(row, f.key, f.publicRaw), "bad_signature");
  });

  it("rejects a commitment changed on the wire as bad_signature", async () => {
    const f = await fixture();
    const envelope = await sealFor(f, "Oi");
    const commitment = envelope.commitment.slice();
    commitment[0] ^= 0x01;
    const row = decodeLive(liveRow(envelope, { commitment: toPgBytea(commitment) }));
    await expectOpenCode(openSealedChatRow(row, f.key, f.publicRaw), "bad_signature");
  });

  it.each([
    ["groupId", OTHER_GROUP_ID],
    ["clientId", OTHER_CLIENT_ID],
    ["epoch", 4],
    ["senderGeneration", 3],
  ] as const)("rejects a row whose %s was rewritten after sealing as bad_signature", async (field, value) => {
    const f = await fixture();
    const envelope = await sealFor(f, "Oi");
    const row = decodeLive(liveRow(envelope, { [field]: value }));
    await expectOpenCode(openSealedChatRow(row, f.key, f.publicRaw), "bad_signature");
  });

  it("rejects a row whose signed sender was rewritten after sealing as bad_signature", async () => {
    const f = await fixture();
    const envelope = await sealFor(f, "Oi");
    const row = decodeLive(
      liveRow(envelope, { senderId: OTHER_SENDER_ID, sender: { ...SENDER, id: OTHER_SENDER_ID } }),
    );
    await expectOpenCode(openSealedChatRow(row, f.key, f.publicRaw), "bad_signature");
  });

  it("opens a tombstone to null content and null evidence without any key material", async () => {
    const opened = await openSealedChatRow(decodeTombstone(TOMBSTONE_ROW));
    expect(opened).toEqual({
      id: MESSAGE_ID,
      clientId: CLIENT_ID,
      groupId: GROUP_ID,
      senderId: SENDER_ID,
      createdAt: CREATED_AT_CANONICAL,
      sender: DECODED_SENDER,
      erased: true,
      content: null,
      evidence: null,
    });
  });
});
