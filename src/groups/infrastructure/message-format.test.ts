import { describe, expect, it } from "vitest";
import { aeadSeal, generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { concatBytes, encodeFields, fromBase64Url, toHex, utf8 } from "@/shared/kernel/bytes";
import {
  chatMessageSignatureInput,
  chatTextCommitment,
  type ChatEnvelope,
  type ChatTextV1,
  openChat,
  sealChat,
} from "./message-format";
import { type ChatScope } from "../domain/message";
import { CryptoError, type CryptoErrorCode } from "@/shared/kernel/crypto-error";
import { randomBytes, sha256 } from "@/keys/infrastructure/hash";
import { generateIdentityKeyPair, importSigningKey, sign } from "@/keys/infrastructure/signing";

const GROUP_ID = "0f1e2d3c-4b5a-4968-8778-6a5b4c3d2e1f";
const CLIENT_ID = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const SENDER_ID = "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d";
const OTHER_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const SCOPE: ChatScope = { groupId: GROUP_ID, clientId: CLIENT_ID, senderId: SENDER_ID, senderGeneration: 2, epoch: 3 };

type Identity = { signingKey: CryptoKey; publicRaw: Uint8Array };
type Fixture = Identity & { key: CryptoKey };

async function identity(): Promise<Identity> {
  const pair = await generateIdentityKeyPair();
  return { signingKey: await importSigningKey(pair.privatePkcs8), publicRaw: pair.publicRaw };
}

async function fixture(): Promise<Fixture> {
  return { key: await importAeadKey(generateSymmetricKeyBytes()), ...(await identity()) };
}

function sealText(f: Fixture, text: string, scope: ChatScope = SCOPE): Promise<ChatEnvelope> {
  return sealChat({ scope, key: f.key, signingKey: f.signingKey, text });
}

function openEnvelope(f: Fixture, envelope: ChatEnvelope): Promise<ChatTextV1> {
  return openChat({ envelope, key: f.key, identityPublicRaw: f.publicRaw });
}

function fieldsOf(scope: ChatScope) {
  return [scope.groupId, scope.clientId, scope.senderId, scope.senderGeneration, scope.epoch];
}

async function commitmentOf(scope: ChatScope, salt: Uint8Array, text: string): Promise<Uint8Array> {
  return sha256(encodeFields("chat-text-commitment", [...fieldsOf(scope), salt, text]));
}

async function resign(envelope: ChatEnvelope, signingKey: CryptoKey): Promise<ChatEnvelope> {
  const message = encodeFields("chat-message-signature", [
    ...fieldsOf(envelope),
    await sha256(envelope.ct),
    envelope.commitment,
  ]);
  return { ...envelope, signature: await sign(signingKey, message) };
}

// Builds an envelope straight from the wire layout, so each tamper case changes exactly one field.
async function forge(
  f: Fixture,
  plaintext: Uint8Array,
  commitment: Uint8Array,
  scope: ChatScope = SCOPE,
): Promise<ChatEnvelope> {
  const ct = await aeadSeal(f.key, plaintext, encodeFields("chat-message", fieldsOf(scope)));
  return resign({ ...scope, ct, commitment, signature: new Uint8Array(64) }, f.signingKey);
}

function plaintextOf(salt: Uint8Array, text: string, version = 0x01): Uint8Array {
  return concatBytes(Uint8Array.of(version), salt, utf8(text));
}

async function expectCode(run: () => Promise<unknown>, code: CryptoErrorCode): Promise<void> {
  const error = await run().then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(CryptoError);
  expect((error as CryptoError).code).toBe(code);
}

const SCOPE_CHANGES = [
  ["group", { groupId: OTHER_ID }],
  ["client", { clientId: OTHER_ID }],
  ["sender", { senderId: OTHER_ID }],
  ["sender generation", { senderGeneration: 3 }],
  ["epoch", { epoch: 4 }],
] as const;

describe("chat message envelope", () => {
  it("opens an envelope built from the wire layout, the baseline for every tamper case", async () => {
    const f = await fixture();
    const salt = randomBytes(32);
    const envelope = await forge(f, plaintextOf(salt, "controle"), await commitmentOf(SCOPE, salt, "controle"));
    expect(await openEnvelope(f, envelope)).toMatchObject({ v: 1, text: "controle" });
  });

  it("round-trips text and exposes the 32-byte salt as unpadded base64url", async () => {
    const f = await fixture();
    const envelope = await sealText(f, "Oi, almoço?");
    const opened = await openEnvelope(f, envelope);
    expect(opened.text).toBe("Oi, almoço?");
    expect(opened.salt).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(fromBase64Url(opened.salt)).toHaveLength(32);
    expect(envelope.ct).toHaveLength(28 + 1 + 32 + utf8("Oi, almoço?").length);
    expect(envelope.commitment).toHaveLength(32);
    expect(envelope.signature).toHaveLength(64);
  });

  it("draws a fresh salt, ciphertext and commitment for every seal of the same text", async () => {
    const f = await fixture();
    const first = await sealText(f, "mesmo texto");
    const second = await sealText(f, "mesmo texto");
    expect(second.commitment).not.toEqual(first.commitment);
    expect(second.ct).not.toEqual(first.ct);
    expect((await openEnvelope(f, first)).salt).not.toBe((await openEnvelope(f, second)).salt);
  });

  it("accepts one scalar as the minimum capsule and 2,000 four-byte scalars as the maximum", async () => {
    const f = await fixture();
    expect((await sealText(f, "a")).ct).toHaveLength(62);
    const maximal = "\u{1F600}".repeat(2000);
    const envelope = await sealText(f, maximal);
    expect(envelope.ct).toHaveLength(8061);
    expect((await openEnvelope(f, envelope)).text).toBe(maximal);
  });

  it("rejects 2,001 four-byte scalars on seal and on open", async () => {
    const f = await fixture();
    const text = "\u{1F600}".repeat(2001);
    await expectCode(() => sealText(f, text), "malformed");
    const salt = randomBytes(32);
    const envelope = await forge(f, plaintextOf(salt, text), await commitmentOf(SCOPE, salt, text));
    await expectCode(() => openEnvelope(f, envelope), "malformed");
  });

  it("round-trips 2,000 ASCII control characters byte for byte", async () => {
    const f = await fixture();
    const text = "\u0001\t\n\r\u001b\u007f".repeat(333) + "\u0002\u0003";
    expect([...text]).toHaveLength(2000);
    const envelope = await sealText(f, text);
    expect((await openEnvelope(f, envelope)).text).toBe(text);
  });

  it("round-trips a leading BOM byte for byte", async () => {
    const f = await fixture();
    for (const text of ["\uFEFF", "\uFEFF até eu"]) {
      const envelope = await sealText(f, text);
      expect(envelope.ct).toHaveLength(28 + 1 + 32 + utf8(text).length);
      expect((await openEnvelope(f, envelope)).text).toBe(text);
    }
  });

  it("rejects a capsule whose signed commitment drops the leading BOM as bad_signature", async () => {
    const f = await fixture();
    const salt = randomBytes(32);
    const envelope = await forge(f, plaintextOf(salt, "\uFEFFoi"), await commitmentOf(SCOPE, salt, "oi"));
    await expectCode(() => openEnvelope(f, envelope), "bad_signature");
  });

  it("matches the pinned transcript framing vectors", async () => {
    const salt = Uint8Array.from({ length: 32 }, (_, i) => i);
    const commitment = await chatTextCommitment(SCOPE, salt, "oi");
    expect(toHex(commitment)).toBe("39993882809d4d75f1dd586be9f1e5110837f6a6fc74318088632f5e45d840d1");
    const message = chatMessageSignatureInput(
      SCOPE,
      Uint8Array.from({ length: 32 }, () => 0xcd),
      commitment,
    );
    expect(toHex(message)).toBe(
      "636861742d6d6573736167652d7369676e6174757265010000002430663165326433632d346235612d343936382d383737382d366135623463336432653166010000002431613262336334642d356536662d346137622d386339642d306531663261336234633564010000002439613862376336642d356534662d346133622d396332642d31653066396138623763366402000000080000000000000002020000000800000000000000030300000020cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd030000002039993882809d4d75f1dd586be9f1e5110837f6a6fc74318088632f5e45d840d1",
    );
  });

  it("seals against the scope captured before the first await", async () => {
    const f = await fixture();
    const scope: ChatScope = { ...SCOPE };
    const pending = sealChat({ scope, key: f.key, signingKey: f.signingKey, text: "oi" });
    scope.epoch = 9;
    scope.senderId = OTHER_ID;
    const envelope = await pending;
    expect(envelope.epoch).toBe(3);
    expect(envelope.senderId).toBe(SENDER_ID);
    expect((await openEnvelope(f, envelope)).text).toBe("oi");
  });

  it("opens the transcript captured before verification even if the envelope is mutated meanwhile", async () => {
    const f = await fixture();
    const envelope = await sealText(f, "estável");
    const pending = openChat({ envelope, key: f.key, identityPublicRaw: f.publicRaw });
    envelope.ct[0] ^= 0xff;
    envelope.commitment[0] ^= 0xff;
    envelope.epoch = 7;
    expect((await pending).text).toBe("estável");
  });

  it("round-trips the int4 maximum epoch and generation", async () => {
    const f = await fixture();
    const envelope = await sealText(f, "oi", { ...SCOPE, epoch: 2147483647, senderGeneration: 2147483647 });
    expect(envelope.epoch).toBe(2147483647);
    expect((await openEnvelope(f, envelope)).text).toBe("oi");
  });

  it.each([
    ["a NUL", "a\u0000b"],
    ["a lone high surrogate", "a\ud800b"],
    ["a lone low surrogate", "a\udc00b"],
    ["an empty text", ""],
  ])("rejects %s on seal as malformed", async (_label, text) => {
    const f = await fixture();
    await expectCode(() => sealText(f, text), "malformed");
  });

  it.each([
    ["an uppercase group id", { groupId: GROUP_ID.toUpperCase() }],
    ["a non-uuid sender id", { senderId: "not-a-uuid" }],
    ["epoch zero", { epoch: 0 }],
    ["generation zero", { senderGeneration: 0 }],
    ["an unsafe epoch", { epoch: Number.MAX_SAFE_INTEGER + 1 }],
    ["a fractional generation", { senderGeneration: 1.5 }],
    ["an epoch above int4", { epoch: 2147483648 }],
    ["a generation above int4", { senderGeneration: 2147483648 }],
  ])("rejects %s on seal as malformed", async (_label, change) => {
    const f = await fixture();
    await expectCode(() => sealText(f, "oi", { ...SCOPE, ...change }), "malformed");
  });

  it.each(SCOPE_CHANGES)("rejects a changed %s as bad_signature", async (_label, change) => {
    const f = await fixture();
    const envelope = await sealText(f, "grupo");
    await expectCode(() => openEnvelope(f, { ...envelope, ...change }), "bad_signature");
  });

  it.each(SCOPE_CHANGES)(
    "binds the %s into the ciphertext: a re-signed change fails to decrypt",
    async (_label, change) => {
      const f = await fixture();
      const envelope = await sealText(f, "grupo");
      const moved = await resign({ ...envelope, ...change }, f.signingKey);
      await expectCode(() => openEnvelope(f, moved), "decrypt_failed");
    },
  );

  it("rejects a flipped ciphertext byte under the unchanged signature as bad_signature", async () => {
    const f = await fixture();
    const envelope = await sealText(f, "texto");
    const ct = envelope.ct.slice();
    ct[40] ^= 0x01;
    await expectCode(() => openEnvelope(f, { ...envelope, ct }), "bad_signature");
  });

  it("rejects a flipped ciphertext byte the author re-signed as decrypt_failed", async () => {
    const f = await fixture();
    const envelope = await sealText(f, "texto");
    const ct = envelope.ct.slice();
    ct[40] ^= 0x01;
    const tampered = await resign({ ...envelope, ct }, f.signingKey);
    await expectCode(() => openEnvelope(f, tampered), "decrypt_failed");
  });

  it("rejects a commitment replaced without a fresh signature as bad_signature", async () => {
    const f = await fixture();
    const envelope = await sealText(f, "texto");
    const commitment = await commitmentOf(SCOPE, randomBytes(32), "texto");
    await expectCode(() => openEnvelope(f, { ...envelope, commitment }), "bad_signature");
  });

  it("rejects text the author signed under a commitment to different text", async () => {
    const f = await fixture();
    const salt = randomBytes(32);
    const envelope = await forge(f, plaintextOf(salt, "texto real"), await commitmentOf(SCOPE, salt, "texto forjado"));
    await expectCode(() => openEnvelope(f, envelope), "bad_signature");
  });

  it("rejects a salt the author signed under a commitment to a different salt", async () => {
    const f = await fixture();
    const envelope = await forge(
      f,
      plaintextOf(randomBytes(32), "texto"),
      await commitmentOf(SCOPE, randomBytes(32), "texto"),
    );
    await expectCode(() => openEnvelope(f, envelope), "bad_signature");
  });

  it("rejects a flipped signature byte as bad_signature", async () => {
    const f = await fixture();
    const envelope = await sealText(f, "texto");
    const signature = envelope.signature.slice();
    signature[0] ^= 0x01;
    await expectCode(() => openEnvelope(f, { ...envelope, signature }), "bad_signature");
  });

  it("rejects an envelope signed by another identity as bad_signature", async () => {
    const f = await fixture();
    const intruder = await identity();
    const envelope = await sealChat({ scope: SCOPE, key: f.key, signingKey: intruder.signingKey, text: "oi" });
    await expectCode(() => openEnvelope(f, envelope), "bad_signature");
  });

  it("rejects a valid envelope checked against another identity's public key", async () => {
    const f = await fixture();
    const other = await identity();
    const envelope = await sealText(f, "oi");
    await expectCode(() => openChat({ envelope, key: f.key, identityPublicRaw: other.publicRaw }), "bad_signature");
  });

  it("reports a wrong group key as decrypt_failed once the signature verifies", async () => {
    const f = await fixture();
    const envelope = await sealText(f, "oi");
    const wrongKey = await importAeadKey(generateSymmetricKeyBytes());
    await expectCode(() => openChat({ envelope, key: wrongKey, identityPublicRaw: f.publicRaw }), "decrypt_failed");
  });

  it("rejects an unknown plaintext version as unsupported", async () => {
    const f = await fixture();
    const salt = randomBytes(32);
    const envelope = await forge(f, plaintextOf(salt, "oi", 0x02), await commitmentOf(SCOPE, salt, "oi"));
    await expectCode(() => openEnvelope(f, envelope), "unsupported");
  });

  it("rejects plaintext text that is not UTF-8 as malformed", async () => {
    const f = await fixture();
    const salt = randomBytes(32);
    const plaintext = concatBytes(Uint8Array.of(0x01), salt, Uint8Array.of(0xc3, 0x28));
    const envelope = await forge(f, plaintext, await sha256(utf8("x")));
    await expectCode(() => openEnvelope(f, envelope), "malformed");
  });

  it("rejects a NUL that is encrypted and signed inside the text as malformed", async () => {
    const f = await fixture();
    const salt = randomBytes(32);
    const envelope = await forge(f, plaintextOf(salt, "a\u0000b"), await commitmentOf(SCOPE, salt, "a\u0000b"));
    await expectCode(() => openEnvelope(f, envelope), "malformed");
  });

  it.each([
    ["a 61-byte ciphertext (an empty text)", { ct: new Uint8Array(61) }],
    ["an 8,193-byte ciphertext", { ct: new Uint8Array(8193) }],
    ["a 31-byte commitment", { commitment: new Uint8Array(31) }],
    ["a 65-byte signature", { signature: new Uint8Array(65) }],
  ])("rejects %s as malformed", async (_label, change) => {
    const f = await fixture();
    const envelope = await sealText(f, "oi");
    await expectCode(() => openEnvelope(f, { ...envelope, ...change }), "malformed");
  });
});
