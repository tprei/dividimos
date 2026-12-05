import "server-only";
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "crypto";
import { encodeFields, fromBase64Url, toBase64Url, utf8 } from "@/lib/e2ee/bytes";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

export function hashEndpoint(endpoint: string): string {
  return "\\x" + createHash("sha256").update(endpoint, "utf8").digest("hex");
}

export type ServerSecretScope =
  | { kind: "push-subscription"; userId: string; channel: "web" | "fcm"; endpointDigest: Uint8Array }
  | { kind: "apple-refresh"; userId: string; appleSubject: string };

export type ServerSecretErrorCode = "server_secret_key_unavailable" | "server_secret_invalid";

export class ServerSecretError extends Error {
  readonly code: ServerSecretErrorCode;

  constructor(code: ServerSecretErrorCode, message: string) {
    super(message);
    this.name = "ServerSecretError";
    this.code = code;
  }
}

const KID_PATTERN = /^[a-z0-9_-]{1,16}$/;
const ROOT_KEY_PATTERN = /^[0-9a-f]{64}$/;
const APPLE_WIRE_CAP = 2048;
const PUSH_WIRE_CAP = 16384;

type ServerSecretKeyset = { active: string; keys: Record<string, Uint8Array> };
type BoundScope = { purpose: string; fields: readonly (string | Uint8Array)[]; cap: number };

const unavailable = (message: string) =>
  new ServerSecretError("server_secret_key_unavailable", message);
const invalid = (message: string) => new ServerSecretError("server_secret_invalid", message);

let cachedKeysetInput: string | null = null;
let cachedKeyset: ServerSecretKeyset | null = null;
const derivedKeys = new Map<string, Uint8Array>();

function parseKeyset(raw: string): ServerSecretKeyset {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw unavailable("SERVER_SECRET_KEYS is not valid JSON");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw unavailable("SERVER_SECRET_KEYS is not a JSON object");
  }
  const config = parsed as Record<string, unknown>;
  const { active, keys } = config;
  if (!("active" in config) || !("keys" in config) || Object.keys(config).length !== 2) {
    throw unavailable("SERVER_SECRET_KEYS must have exactly active and keys");
  }
  if (typeof active !== "string" || !KID_PATTERN.test(active)) {
    throw unavailable("SERVER_SECRET_KEYS active is not a valid key id");
  }
  if (typeof keys !== "object" || keys === null || Array.isArray(keys)) {
    throw unavailable("SERVER_SECRET_KEYS keys is not a JSON object");
  }
  const keyset: Record<string, Uint8Array> = {};
  for (const [kid, hex] of Object.entries(keys)) {
    if (!KID_PATTERN.test(kid) || typeof hex !== "string" || !ROOT_KEY_PATTERN.test(hex)) {
      throw unavailable(`SERVER_SECRET_KEYS entry ${kid} is invalid`);
    }
    keyset[kid] = Buffer.from(hex, "hex");
  }
  if (!(active in keyset)) throw unavailable("SERVER_SECRET_KEYS active has no key entry");
  return { active, keys: keyset };
}

function loadKeyset(): ServerSecretKeyset {
  const raw = process.env.SERVER_SECRET_KEYS;
  if (!raw) throw unavailable("SERVER_SECRET_KEYS is not set");
  if (raw === cachedKeysetInput && cachedKeyset !== null) return cachedKeyset;
  cachedKeyset = parseKeyset(raw);
  cachedKeysetInput = raw;
  derivedKeys.clear();
  return cachedKeyset;
}

function derivedKey(kid: string, purpose: string): Uint8Array {
  const keyset = loadKeyset();
  const hit = derivedKeys.get(`${kid}\u0000${purpose}`);
  if (hit !== undefined) return hit;
  const root = keyset.keys[kid];
  if (root === undefined) throw unavailable(`no server secret key for id ${kid}`);
  const key = Buffer.from(
    hkdfSync(
      "sha256",
      root,
      encodeFields("server-secret-salt-v1", [kid]),
      encodeFields("server-secret-key-v1", [purpose]),
      32,
    ),
  );
  derivedKeys.set(`${kid}\u0000${purpose}`, key);
  return key;
}

function boundScope(scope: ServerSecretScope): BoundScope {
  if (scope.kind === "push-subscription") {
    const { userId, channel, endpointDigest } = scope;
    if (
      typeof userId !== "string" ||
      (channel !== "web" && channel !== "fcm") ||
      !(endpointDigest instanceof Uint8Array) ||
      endpointDigest.length !== 32
    ) {
      throw invalid("push-subscription scope fields are invalid");
    }
    return {
      purpose: scope.kind,
      fields: [scope.kind, userId, channel, endpointDigest],
      cap: PUSH_WIRE_CAP,
    };
  }
  if (scope.kind === "apple-refresh") {
    const { userId, appleSubject } = scope;
    if (typeof userId !== "string" || typeof appleSubject !== "string") {
      throw invalid("apple-refresh scope fields are invalid");
    }
    return { purpose: scope.kind, fields: [scope.kind, userId, appleSubject], cap: APPLE_WIRE_CAP };
  }
  throw invalid("scope kind is invalid");
}

function assertWellFormed(value: string, what: string): void {
  for (let i = 0; i < value.length; i += 1) {
    const unit = value.charCodeAt(i);
    const low = i + 1 < value.length ? value.charCodeAt(i + 1) : 0;
    const lone =
      (unit >= 0xdc00 && unit <= 0xdfff) ||
      (unit >= 0xd800 && unit <= 0xdbff && (low < 0xdc00 || low > 0xdfff));
    if (lone) throw invalid(`${what} has a lone surrogate`);
    if (unit >= 0xd800 && unit <= 0xdbff) i += 1;
  }
}

function canonicalSegment(text: string, what: string): Buffer {
  let bytes: Buffer;
  try {
    bytes = Buffer.from(fromBase64Url(text));
  } catch {
    throw invalid(`${what} is not base64url`);
  }
  if (toBase64Url(bytes) !== text) throw invalid(`${what} is not canonical base64url`);
  return bytes;
}

export function sealServerSecret(scope: ServerSecretScope, text: string): string {
  const bound = boundScope(scope);
  assertWellFormed(text, "secret");
  const kid = loadKeyset().active;
  const key = derivedKey(kid, bound.purpose);
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
  cipher.setAAD(encodeFields("server-secret-v1", [kid, ...bound.fields]));
  const ciphertext = Buffer.concat([cipher.update(utf8(text)), cipher.final()]);
  const data = toBase64Url(Buffer.concat([ciphertext, cipher.getAuthTag()]));
  const wire = `v1.${kid}.${toBase64Url(iv)}.${data}`;
  if (wire.length > bound.cap) throw invalid("sealed secret exceeds the wire cap");
  return wire;
}

export function openServerSecret(scope: ServerSecretScope, wire: string): string {
  const bound = boundScope(scope);
  if (wire.length > bound.cap) throw invalid("sealed wire exceeds the wire cap");
  const parts = wire.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") throw invalid("sealed wire grammar is invalid");
  const kid = parts[1];
  if (!KID_PATTERN.test(kid)) throw invalid("sealed wire key id is invalid");
  const iv = canonicalSegment(parts[2], "iv");
  const data = canonicalSegment(parts[3], "ciphertext");
  if (iv.length !== IV_LENGTH || data.length < AUTH_TAG_LENGTH) {
    throw invalid("sealed wire lengths are invalid");
  }
  const decipher = createDecipheriv(ALGORITHM, derivedKey(kid, bound.purpose), iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  decipher.setAAD(encodeFields("server-secret-v1", [kid, ...bound.fields]));
  decipher.setAuthTag(data.subarray(data.length - AUTH_TAG_LENGTH));
  try {
    const plaintext = Buffer.concat([
      decipher.update(data.subarray(0, data.length - AUTH_TAG_LENGTH)),
      decipher.final(),
    ]);
    return plaintext.toString("utf8");
  } catch {
    throw invalid("sealed wire does not match this scope or key");
  }
}

function getKey(): Buffer {
  const hex = process.env.PIX_ENCRYPTION_KEY;
  if (!hex || hex.length !== 64) {
    throw new Error("PIX_ENCRYPTION_KEY must be a 64-character hex string (32 bytes)");
  }
  return Buffer.from(hex, "hex");
}

export function encryptPixKey(plaintext: string): string {
  const key = getKey();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString("base64")}:${authTag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptPixKey(stored: string): string {
  if (!stored) {
    throw new Error("No encrypted key provided");
  }
  const parts = stored.split(":");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted key format");
  }
  const [ivB64, tagB64, cipherB64] = parts;
  const key = getKey();
  const iv = Buffer.from(ivB64, "base64");
  const authTag = Buffer.from(tagB64, "base64");
  const encrypted = Buffer.from(cipherB64, "base64");
  const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
  decipher.setAuthTag(authTag);
  return decipher.update(encrypted).toString("utf8") + decipher.final("utf8");
}
