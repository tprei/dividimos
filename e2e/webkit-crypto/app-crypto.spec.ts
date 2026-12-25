import { createPublicKey, verify } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { APP_CRYPTO_BUNDLE, browserBundle } from "../browser-bundle";

const ORIGIN = "https://webkit-crypto.test";
const SUPABASE_URL = "https://supabase.webkit-crypto.test";
const USER_ID = "6f1c2c1e-9d0b-4f8a-8c55-2a7e4b9d1c30";
const SIGNED_MESSAGE_LENGTHS = [1, 31, 32, 33, 64, 1024];

// RFC 8032 section 7.1 vectors 2 and 3; no product path signs the empty message of vector 1.
const RFC_8032_VECTORS = [
  {
    secretKey: "4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb",
    publicKey: "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c",
    message: "72",
    signature:
      "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da" +
      "085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00",
  },
  {
    secretKey: "c5aa8df43f9f837bedb7442f31dcb7b166d38535076f094b85ce3a2e0b4458f7",
    publicKey: "fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025",
    message: "af82",
    signature:
      "6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac" +
      "18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a",
  },
];

async function injectAppCrypto(page: Page): Promise<void> {
  await page.addScriptTag({ content: await browserBundle(APP_CRYPTO_BUNDLE, SUPABASE_URL) });
}

test.beforeEach(async ({ page }) => {
  await page.route(`${ORIGIN}/**`, (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>WebKit crypto</title>" }),
  );
  await page.goto(`${ORIGIN}/`);
  await injectAppCrypto(page);
});

test("detects every e2ee capability as supported", async ({ page }) => {
  const support = await page.evaluate(() => window.dividimosAppCrypto.detectE2eeSupport());

  expect(support).toEqual({ ok: true });
});

test("signs and verifies the RFC 8032 section 7.1 vectors", async ({ page }) => {
  const results = await page.evaluate(
    (vectors) => {
      const app = window.dividimosAppCrypto;
      return Promise.all(
        vectors.map(async (vector) => {
          const pkcs8 = app.ed25519Pkcs8FromScalar(app.hexBytes(vector.secretKey));
          const exportable = await crypto.subtle.importKey(
            "pkcs8",
            app.asBufferSource(pkcs8),
            { name: "Ed25519" },
            true,
            ["sign"],
          );
          const key = await app.importSigningKey(pkcs8);
          const message = app.hexBytes(vector.message);
          const publicRaw = app.hexBytes(vector.publicKey);
          const rfcSignature = app.hexBytes(vector.signature);
          const signature = await app.sign(key, message);
          const { x } = await crypto.subtle.exportKey("jwk", exportable);
          return {
            derivedPublicKey: x,
            signature: app.toHex(signature),
            verdicts: {
              webkitVerifies: await app.verifySignature(publicRaw, message, signature),
              rfcVerifies: await app.verifySignature(publicRaw, message, rfcSignature),
              alteredSignatureVerifies: await app.verifySignature(
                publicRaw,
                message,
                Uint8Array.from(signature, (byte, index) => (index === 63 ? byte ^ 1 : byte)),
              ),
              alteredMessageVerifies: await app.verifySignature(
                publicRaw,
                new Uint8Array([...message, 0]),
                signature,
              ),
            },
          };
        }),
      );
    },
    RFC_8032_VECTORS,
  );

  const rfcPublicKeys = RFC_8032_VECTORS.map(({ publicKey }) =>
    Buffer.from(publicKey, "hex").toString("base64url"),
  );
  expect(results.map(({ derivedPublicKey }) => derivedPublicKey)).toEqual(rfcPublicKeys);
  expect(results.map(({ verdicts }) => verdicts)).toEqual(
    RFC_8032_VECTORS.map(() => ({
      webkitVerifies: true,
      rfcVerifies: true,
      alteredSignatureVerifies: false,
      alteredMessageVerifies: false,
    })),
  );

  const nodeVerifies = RFC_8032_VECTORS.map((vector, index) =>
    verify(
      null,
      Buffer.from(vector.message, "hex"),
      createPublicKey({
        key: { kty: "OKP", crv: "Ed25519", x: rfcPublicKeys[index] },
        format: "jwk",
      }),
      Buffer.from(results[index].signature, "hex"),
    ),
  );
  expect(nodeVerifies).toEqual(RFC_8032_VECTORS.map(() => true));
});

test("opens private keys that start with a zero byte", async ({ page }) => {
  const publicKeys = await page.evaluate(async () => {
    const app = window.dividimosAppCrypto;
    const scalar = app.hexBytes("00" + "11".repeat(31));
    const publicKeyOf = async (curve: "Ed25519" | "X25519", pkcs8: Uint8Array, usage: "sign" | "deriveBits") => {
      const key = await crypto.subtle.importKey("pkcs8", app.asBufferSource(pkcs8), { name: curve }, true, [usage]);
      return (await crypto.subtle.exportKey("jwk", key)).x;
    };
    const signing = app.ed25519Pkcs8FromScalar(scalar);
    const decryption = app.x25519Pkcs8FromScalar(scalar);
    await app.importSigningKey(signing);
    await app.importDecryptionKey(decryption);
    return [
      await publicKeyOf("Ed25519", signing, "sign"),
      await publicKeyOf("X25519", decryption, "deriveBits"),
    ];
  });

  expect(publicKeys).toEqual([
    "A5J5IDG26h3eAsXjg7hHRNvWYbIbcNF3jEhMzmvyjwY",
    "W1vaWferLjowf9D8_kU57AUiePFg1THCSBTGzmLP4hQ",
  ]);
});

test("never fails to create a key pair", async ({ page }) => {
  const created = await page.evaluate(async () => {
    const app = window.dividimosAppCrypto;
    const opened = { identity: 0, encryption: 0 };
    for (let round = 0; round < 500; round += 1) {
      const identity = await app.generateIdentityKeyPair();
      await app.importSigningKey(identity.privatePkcs8);
      opened.identity += 1;
      const encryption = await app.generateEncryptionKeyPair();
      await app.importDecryptionKey(encryption.privatePkcs8);
      opened.encryption += 1;
    }
    return opened;
  });

  expect(created).toEqual({ identity: 500, encryption: 500 });
});

test("verifies fresh signatures at boundary lengths and rejects an altered message", async ({ page }) => {
  const results = await page.evaluate(
    (lengths) => {
      const app = window.dividimosAppCrypto;
      return Promise.all(
        lengths.map(async (length) => {
          const pair = await app.generateIdentityKeyPair();
          const key = await app.importSigningKey(pair.privatePkcs8);
          const message = Uint8Array.from({ length }, (_, index) => (index * 37 + length) & 0xff);
          const signature = await app.sign(key, message);
          return {
            length,
            verifies: await app.verifySignature(pair.publicRaw, message, signature),
            alteredVerifies: await app.verifySignature(pair.publicRaw, new Uint8Array([...message, 0]), signature),
          };
        }),
      );
    },
    SIGNED_MESSAGE_LENGTHS,
  );

  expect(results).toEqual(
    SIGNED_MESSAGE_LENGTHS.map((length) => ({ length, verifies: true, alteredVerifies: false })),
  );
});

test("verifies the messages the app signs at its call sites", async ({ page }) => {
  const results = await page.evaluate(async (authorId) => {
    const app = window.dividimosAppCrypto;
    const pair = await app.generateIdentityKeyPair();
    const key = await app.importSigningKey(pair.privatePkcs8);
    const groupId = "c3d5e7f9-0a1b-4c2d-8e3f-4a5b6c7d8e9f";
    const otherId = "2b7e9a10-4c3d-4e5f-9a6b-7c8d9e0f1a2b";
    const createdAt = "2026-01-01T00:00:00.000Z";
    const messages = {
      chatMessage: app.chatMessageSignatureInput(
        { groupId, clientId: otherId, senderId: authorId, senderGeneration: 2, epoch: 3 },
        new Uint8Array(32).fill(1),
        new Uint8Array(32).fill(2),
      ),
      epochCommitment: app.epochCommitmentMessage({
        groupId,
        epoch: 3,
        creatorId: authorId,
        creatorGeneration: 2,
        commitment: new Uint8Array(32).fill(3),
      }),
      endorsement: app.endorsementMessage(
        authorId,
        2,
        new Uint8Array(32).fill(4),
        new Uint8Array(32).fill(5),
      ),
      expenseVersion: await app.expenseVersionSignedMessage({
        metadata: {
          kind: "expense_version",
          seq: 1,
          groupId,
          expenseId: otherId,
          versionNo: 1,
          authorId,
          authorGeneration: 2,
          epoch: 3,
          schemaVersion: 1,
          lifecycle: "active",
          participantUserIds: [authorId, otherId],
          guestIds: [],
          createdAt,
        },
        moneyHash: new Uint8Array(32).fill(6),
        contentHash: new Uint8Array(32).fill(7),
        prevHash: new Uint8Array(32).fill(8),
      }),
      settlement: await app.settlementSignedMessage(
        {
          kind: "settlement",
          seq: 2,
          groupId,
          settlementId: otherId,
          operationId: "e4c1a9d2-7b3f-4a6e-8d0c-1f2e3d4c5b6a",
          fromKind: "user",
          fromId: authorId,
          toUserId: otherId,
          authorId,
          authorGeneration: 2,
          epoch: 3,
          schemaVersion: 1,
          createdAt,
        },
        new Uint8Array(32).fill(9),
      ),
      settlementVoid: app.settlementVoidMessage({
        kind: "settlement_void",
        seq: 3,
        groupId,
        settlementId: otherId,
        authorId,
        authorGeneration: 2,
        createdAt,
      }),
    };
    return Promise.all(
      Object.entries(messages).map(async ([name, message]) => {
        const signature = await app.sign(key, message);
        return {
          name,
          verifies: await app.verifySignature(pair.publicRaw, message, signature),
          alteredVerifies: await app.verifySignature(
            pair.publicRaw,
            new Uint8Array([...message, 0]),
            signature,
          ),
        };
      }),
    );
  }, USER_ID);

  expect(results).toEqual(
    [
      "chatMessage",
      "epochCommitment",
      "endorsement",
      "expenseVersion",
      "settlement",
      "settlementVoid",
    ].map((name) => ({ name, verifies: true, alteredVerifies: false })),
  );
});

test("records whether WebKit signs one message to the same bytes twice", async ({ page }) => {
  const outcome = await page.evaluate(async () => {
    const app = window.dividimosAppCrypto;
    const pair = await app.generateIdentityKeyPair();
    const key = await app.importSigningKey(pair.privatePkcs8);
    const message = app.utf8("mesma mensagem");
    const first = await app.sign(key, message);
    const second = await app.sign(key, message);
    return {
      firstVerifies: await app.verifySignature(pair.publicRaw, message, first),
      secondVerifies: await app.verifySignature(pair.publicRaw, message, second),
      sameBytes: app.toHex(first) === app.toHex(second),
    };
  });

  expect(outcome.firstVerifies).toBe(true);
  expect(outcome.secondVerifies).toBe(true);
  test.info().annotations.push({
    type: "webkit-ed25519-determinism",
    description: outcome.sameBytes
      ? "same message, same signature bytes"
      : "same message, different signature bytes",
  });
});

test("opens an AES-GCM payload only under the additional data it was sealed with", async ({ page }) => {
  const outcome = await page.evaluate(async () => {
    const app = window.dividimosAppCrypto;
    const encoder = new TextEncoder();
    const key = await app.importAeadKey(app.generateSymmetricKeyBytes());
    const sealed = await app.aeadSeal(key, encoder.encode("chave da sala"), encoder.encode("room:42"));
    const plaintext = new TextDecoder().decode(await app.aeadOpen(key, sealed, encoder.encode("room:42")));
    try {
      await app.aeadOpen(key, sealed, encoder.encode("room:43"));
      return { plaintext, wrongAad: "opened" };
    } catch (error) {
      return { plaintext, wrongAad: error instanceof app.CryptoError ? error.code : String(error) };
    }
  });

  expect(outcome).toEqual({ plaintext: "chave da sala", wrongAad: "decrypt_failed" });
});

test("opens an HPKE envelope only under the info label it was sealed with", async ({ page }) => {
  const outcome = await page.evaluate(async () => {
    const app = window.dividimosAppCrypto;
    const encoder = new TextEncoder();
    const recipient = await app.generateEncryptionKeyPair();
    const recipientKey = await app.importDecryptionKey(recipient.privatePkcs8);
    const aad = encoder.encode("room:42");
    const sealed = await app.hpkeSeal({
      recipientPublicRaw: recipient.publicRaw,
      info: encoder.encode("group-key"),
      aad,
      plaintext: encoder.encode("segredo do grupo"),
    });
    const plaintext = new TextDecoder().decode(
      await app.hpkeOpen({
        recipientKey,
        recipientPublicRaw: recipient.publicRaw,
        info: encoder.encode("group-key"),
        aad,
        sealed,
      }),
    );
    try {
      await app.hpkeOpen({
        recipientKey,
        recipientPublicRaw: recipient.publicRaw,
        info: encoder.encode("owner-key"),
        aad,
        sealed,
      });
      return { plaintext, wrongInfo: "opened" };
    } catch (error) {
      return { plaintext, wrongInfo: error instanceof app.CryptoError ? error.code : String(error) };
    }
  });

  expect(outcome).toEqual({ plaintext: "segredo do grupo", wrongInfo: "decrypt_failed" });
});

test("restores the saved account's signing identity after a reload", async ({ page }) => {
  const savedPublicHex = await page.evaluate(async (userId) => {
    const app = window.dividimosAppCrypto;
    const identity = await app.generateIdentityKeyPair();
    const encryption = await app.generateEncryptionKeyPair();
    const bundle = app.accountBundleBytes(
      userId,
      1,
      identity.privatePkcs8,
      encryption.privatePkcs8,
      app.hexBytes("ab".repeat(32)),
    );
    await app.saveAccountBundle({ userId, generation: 1, bundle });
    return app.toHex(identity.publicRaw);
  }, USER_ID);

  await page.reload();
  await injectAppCrypto(page);

  const restored = await page.evaluate(async (userId) => {
    const app = window.dividimosAppCrypto;
    const account = await app.loadAccount(userId);
    if (!account) throw new Error("the saved account did not survive the reload");
    const message = new TextEncoder().encode("depois do reload");
    const signature = await app.sign(account.signingKey, message);
    return {
      generation: account.generation,
      identityPublicHex: app.toHex(account.identityPublicRaw),
      verifies: await app.verifySignature(account.identityPublicRaw, message, signature),
    };
  }, USER_ID);

  expect(restored).toEqual({ generation: 1, identityPublicHex: savedPublicHex, verifies: true });
});
