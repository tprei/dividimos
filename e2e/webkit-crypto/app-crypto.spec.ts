import { expect, test, type Page } from "@playwright/test";

import { APP_CRYPTO_BUNDLE, browserBundle } from "../browser-bundle";

const ORIGIN = "https://webkit-crypto.test";
const SUPABASE_URL = "https://supabase.webkit-crypto.test";
const USER_ID = "6f1c2c1e-9d0b-4f8a-8c55-2a7e4b9d1c30";
const SIGNED_MESSAGE_LENGTHS = [0, 1, 31, 32, 33, 64, 1024];

const RFC_8032_VECTORS = [
  {
    secretKey: "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60",
    publicKey: "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a",
    message: "",
    signature:
      "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155" +
      "5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b",
  },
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
          const key = await app.importSigningKey(app.ed25519Pkcs8FromScalar(app.hexBytes(vector.secretKey)));
          const message = app.hexBytes(vector.message);
          const signature = await app.sign(key, message);
          return {
            signature: app.toHex(signature),
            verifies: await app.verifySignature(app.hexBytes(vector.publicKey), message, signature),
          };
        }),
      );
    },
    RFC_8032_VECTORS,
  );

  expect(results).toEqual(RFC_8032_VECTORS.map(({ signature }) => ({ signature, verifies: true })));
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
      return { plaintext, wrongAad: error instanceof app.E2eeError ? error.code : String(error) };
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
      return { plaintext, wrongInfo: error instanceof app.E2eeError ? error.code : String(error) };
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
