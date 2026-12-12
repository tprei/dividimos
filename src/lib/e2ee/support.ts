export type E2eeSupportReason =
  | "subtle"
  | "ed25519"
  | "x25519"
  | "aes-gcm"
  | "hkdf"
  | "indexeddb";

export type E2eeSupport = { ok: true } | { ok: false; missing: readonly E2eeSupportReason[] };

const SUPPORT_PROBE_TIMEOUT_MS = 2000;

type ProbeDatabase = { close(): void };

type ProbeRequest = {
  result: ProbeDatabase;
  onsuccess: ((event: Event) => void) | null;
  onerror: ((event: Event) => void) | null;
  onblocked: ((event: IDBVersionChangeEvent) => void) | null;
};

type ProbeFactory = {
  open(name: string): ProbeRequest;
  deleteDatabase(name: string): ProbeRequest;
};

export async function detectE2eeSupport(): Promise<E2eeSupport> {
  const missing: E2eeSupportReason[] = [];
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    missing.push("subtle");
  } else {
    const [ed25519, x25519, aesGcm, hkdf] = await Promise.all([
      probeEd25519(subtle),
      probeX25519(subtle),
      probeAesGcm(subtle),
      probeHkdf(subtle),
    ]);
    if (!ed25519) missing.push("ed25519");
    if (!x25519) missing.push("x25519");
    if (!aesGcm) missing.push("aes-gcm");
    if (!hkdf) missing.push("hkdf");
  }
  if (!(await probeIndexedDb())) missing.push("indexeddb");
  return missing.length === 0 ? { ok: true } : { ok: false, missing };
}

async function probeEd25519(subtle: SubtleCrypto): Promise<boolean> {
  try {
    const pair = await subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
    if (!("privateKey" in pair)) return false;
    const [privatePkcs8, publicRaw] = await Promise.all([
      subtle.exportKey("pkcs8", pair.privateKey),
      subtle.exportKey("raw", pair.publicKey),
    ]);
    const signingKey = await subtle.importKey("pkcs8", privatePkcs8, { name: "Ed25519" }, false, [
      "sign",
    ]);
    const verifyingKey = await subtle.importKey("raw", publicRaw, { name: "Ed25519" }, true, [
      "verify",
    ]);
    const message = new Uint8Array(32);
    const signature = await subtle.sign({ name: "Ed25519" }, signingKey, message);
    return await subtle.verify({ name: "Ed25519" }, verifyingKey, signature, message);
  } catch {
    return false;
  }
}

async function probeX25519(subtle: SubtleCrypto): Promise<boolean> {
  try {
    const pair = await subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]);
    if (!("privateKey" in pair)) return false;
    const [privatePkcs8, publicRaw] = await Promise.all([
      subtle.exportKey("pkcs8", pair.privateKey),
      subtle.exportKey("raw", pair.publicKey),
    ]);
    const privateKey = await subtle.importKey("pkcs8", privatePkcs8, { name: "X25519" }, false, [
      "deriveBits",
    ]);
    const publicKey = await subtle.importKey("raw", publicRaw, { name: "X25519" }, true, []);
    const derived = new Uint8Array(
      await subtle.deriveBits({ name: "X25519", public: publicKey }, privateKey, 256),
    );
    return derived.length === 32;
  } catch {
    return false;
  }
}

async function probeAesGcm(subtle: SubtleCrypto): Promise<boolean> {
  try {
    await subtle.importKey("raw", new Uint8Array(32), { name: "AES-GCM" }, false, ["encrypt"]);
    return true;
  } catch {
    return false;
  }
}

async function probeHkdf(subtle: SubtleCrypto): Promise<boolean> {
  try {
    await subtle.importKey("raw", new Uint8Array(32), "HKDF", false, ["deriveBits"]);
    return true;
  } catch {
    return false;
  }
}

async function probeIndexedDb(): Promise<boolean> {
  if (typeof indexedDB === "undefined") return false;
  const factory: ProbeFactory = indexedDB;
  const name = `dividimos-support-probe-${Date.now()}-${Math.floor(Math.random() * 4294967296)}`;
  const { promise, resolve } = Promise.withResolvers<boolean>();
  let settled = false;
  const finish = (ok: boolean): void => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    dropProbeDatabase(factory, name);
    resolve(ok);
  };
  const timer = setTimeout(() => finish(false), SUPPORT_PROBE_TIMEOUT_MS);
  try {
    const request = factory.open(name);
    request.onsuccess = () => {
      request.result.close();
      finish(true);
    };
    request.onerror = () => finish(false);
  } catch {
    finish(false);
  }
  return promise;
}

function dropProbeDatabase(factory: ProbeFactory, name: string): void {
  try {
    const request = factory.deleteDatabase(name);
    request.onerror = () => undefined;
    request.onblocked = () => undefined;
  } catch {
    return;
  }
}
