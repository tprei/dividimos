export type E2eeSupportReason =
  | "promise-with-resolvers"
  | "subtle"
  | "ed25519"
  | "x25519"
  | "aes-gcm"
  | "hkdf"
  | "indexeddb";

export type E2eeSupportFailure = { reason: E2eeSupportReason; detail: string };

export type E2eeSupport = { ok: true } | { ok: false; failures: readonly E2eeSupportFailure[] };

const SUPPORT_PROBE_TIMEOUT_MS = 2000;

type ProbeDatabase = { close(): void };

type ProbeRequest = {
  result: ProbeDatabase;
  onsuccess: ((event: Event) => void) | null;
  onerror: ((event: Event) => void) | null;
  onblocked: ((event: IDBVersionChangeEvent) => void) | null;
  error: DOMException | null;
};

type ProbeFactory = {
  open(name: string): ProbeRequest;
  deleteDatabase(name: string): ProbeRequest;
};

export async function detectE2eeSupport(): Promise<E2eeSupport> {
  const failures: E2eeSupportFailure[] = [];
  // Safari below 17.4 lacks Promise.withResolvers, which the app's storage and sync modules call directly.
  if (typeof Promise.withResolvers !== "function") {
    failures.push({ reason: "promise-with-resolvers", detail: "undefined" });
  }
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    failures.push({ reason: "subtle", detail: "undefined" });
  } else {
    const [ed25519, x25519, aesGcm, hkdf] = await Promise.all([
      probeEd25519(subtle),
      probeX25519(subtle),
      probeAesGcm(subtle),
      probeHkdf(subtle),
    ]);
    if (ed25519 !== null) failures.push({ reason: "ed25519", detail: ed25519 });
    if (x25519 !== null) failures.push({ reason: "x25519", detail: x25519 });
    if (aesGcm !== null) failures.push({ reason: "aes-gcm", detail: aesGcm });
    if (hkdf !== null) failures.push({ reason: "hkdf", detail: hkdf });
  }
  const indexedDb = await probeIndexedDb();
  if (indexedDb !== null) failures.push({ reason: "indexeddb", detail: indexedDb });
  return failures.length === 0 ? { ok: true } : { ok: false, failures };
}

async function probeEd25519(subtle: SubtleCrypto): Promise<string | null> {
  let step = "generateKey";
  try {
    const pair = await subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
    if (!("privateKey" in pair)) return "generateKey: single key";
    step = "exportKey";
    const [privatePkcs8, publicRaw] = await Promise.all([
      subtle.exportKey("pkcs8", pair.privateKey),
      subtle.exportKey("raw", pair.publicKey),
    ]);
    step = "importKey";
    const signingKey = await subtle.importKey("pkcs8", privatePkcs8, { name: "Ed25519" }, false, [
      "sign",
    ]);
    const verifyingKey = await subtle.importKey("raw", publicRaw, { name: "Ed25519" }, true, [
      "verify",
    ]);
    const message = new Uint8Array(32);
    step = "sign";
    const signature = await subtle.sign({ name: "Ed25519" }, signingKey, message);
    step = "verify";
    const verified = await subtle.verify({ name: "Ed25519" }, verifyingKey, signature, message);
    return verified ? null : "verify: false";
  } catch (error) {
    return `${step}: ${describeProbeError(error)}`;
  }
}

async function probeX25519(subtle: SubtleCrypto): Promise<string | null> {
  let step = "generateKey";
  try {
    const pair = await subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]);
    if (!("privateKey" in pair)) return "generateKey: single key";
    step = "exportKey";
    const [privatePkcs8, publicRaw] = await Promise.all([
      subtle.exportKey("pkcs8", pair.privateKey),
      subtle.exportKey("raw", pair.publicKey),
    ]);
    step = "importKey";
    const privateKey = await subtle.importKey("pkcs8", privatePkcs8, { name: "X25519" }, false, [
      "deriveBits",
    ]);
    const publicKey = await subtle.importKey("raw", publicRaw, { name: "X25519" }, true, []);
    step = "deriveBits";
    const derived = new Uint8Array(
      await subtle.deriveBits({ name: "X25519", public: publicKey }, privateKey, 256),
    );
    return derived.length === 32 ? null : `deriveBits: ${derived.length} bytes`;
  } catch (error) {
    return `${step}: ${describeProbeError(error)}`;
  }
}

async function probeAesGcm(subtle: SubtleCrypto): Promise<string | null> {
  try {
    await subtle.importKey("raw", new Uint8Array(32), { name: "AES-GCM" }, false, ["encrypt"]);
    return null;
  } catch (error) {
    return `importKey: ${describeProbeError(error)}`;
  }
}

async function probeHkdf(subtle: SubtleCrypto): Promise<string | null> {
  try {
    await subtle.importKey("raw", new Uint8Array(32), "HKDF", false, ["deriveBits"]);
    return null;
  } catch (error) {
    return `importKey: ${describeProbeError(error)}`;
  }
}

async function probeIndexedDb(): Promise<string | null> {
  if (typeof indexedDB === "undefined") return "undefined";
  const factory: ProbeFactory = indexedDB;
  const name = `dividimos-support-probe-${Date.now()}-${Math.floor(Math.random() * 4294967296)}`;
  return new Promise<string | null>((resolve) => {
    let settled = false;
    const finish = (detail: string | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      dropProbeDatabase(factory, name);
      resolve(detail);
    };
    const timer = setTimeout(() => finish(`timeout ${SUPPORT_PROBE_TIMEOUT_MS}ms`), SUPPORT_PROBE_TIMEOUT_MS);
    try {
      const request = factory.open(name);
      request.onsuccess = () => {
        request.result.close();
        finish(null);
      };
      request.onerror = () => finish(`open: ${describeProbeError(request.error)}`);
    } catch (error) {
      finish(`open: ${describeProbeError(error)}`);
    }
  });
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

const PROBE_DETAIL_MAX = 120;

function describeProbeError(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return text.slice(0, PROBE_DETAIL_MAX);
}
