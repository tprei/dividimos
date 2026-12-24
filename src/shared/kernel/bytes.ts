import { CryptoError } from "./crypto-error";

export type Field = string | number | Uint8Array;

const TAG_STRING = 0x01;
const TAG_INT = 0x02;
const TAG_BYTES = 0x03;

export function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

export function fromUtf8(bytes: Uint8Array): string {
  try {
    return utf8Decoder.decode(bytes);
  } catch {
    throw new CryptoError("malformed", "field is not valid utf-8");
  }
}

export function concatBytes(...parts: readonly Uint8Array[]): Uint8Array {
  let length = 0;
  for (const part of parts) length += part.length;
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length;
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export function fromBase64Url(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*={0,2}$/.test(text) || text.length % 4 === 1) {
    throw new CryptoError("malformed", "invalid base64url");
  }
  let base64 = text.replaceAll("-", "+").replaceAll("_", "/");
  if (base64.length % 4 !== 0) base64 += "=".repeat(4 - (base64.length % 4));
  try {
    const binary = atob(base64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    throw new CryptoError("malformed", "invalid base64url");
  }
}

export function toHex(bytes: Uint8Array): string {
  const hex = "0123456789abcdef";
  let out = "";
  for (const byte of bytes) {
    out += hex[byte >> 4] + hex[byte & 0x0f];
  }
  return out;
}

export function toPgBytea(bytes: Uint8Array): string {
  return `\\x${toHex(bytes)}`;
}

export function fromPgBytea(text: string): Uint8Array {
  const hex = text.startsWith("\\x") ? text.slice(2) : null;
  if (hex === null || hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
    throw new CryptoError("malformed", "invalid bytea hex");
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function u32be(value: number): Uint8Array {
  const out = new Uint8Array(4);
  out[0] = (value >>> 24) & 0xff;
  out[1] = (value >>> 16) & 0xff;
  out[2] = (value >>> 8) & 0xff;
  out[3] = value & 0xff;
  return out;
}

function u64be(value: number): Uint8Array {
  const out = new Uint8Array(8);
  const hi = Math.floor(value / 4294967296);
  const lo = value % 4294967296;
  out[0] = (hi >>> 24) & 0xff;
  out[1] = (hi >>> 16) & 0xff;
  out[2] = (hi >>> 8) & 0xff;
  out[3] = hi & 0xff;
  out[4] = (lo >>> 24) & 0xff;
  out[5] = (lo >>> 16) & 0xff;
  out[6] = (lo >>> 8) & 0xff;
  out[7] = lo & 0xff;
  return out;
}

function encodedField(field: Field): Uint8Array {
  if (typeof field === "string") {
    const data = utf8(field);
    return concatBytes(Uint8Array.of(TAG_STRING), u32be(data.length), data);
  }
  if (typeof field === "number") {
    if (!Number.isSafeInteger(field) || field < 0) {
      throw new CryptoError("malformed", "field integer must be a safe non-negative number");
    }
    return concatBytes(Uint8Array.of(TAG_INT), u32be(8), u64be(field));
  }
  return concatBytes(Uint8Array.of(TAG_BYTES), u32be(field.length), field);
}

export function asBufferSource(bytes: Uint8Array): BufferSource {
  if (bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer) {
    return bytes.buffer;
  }
  return bytes.slice().buffer;
}

const LABEL_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function encodeFields(label: string, fields: readonly Field[]): Uint8Array {
  if (!LABEL_PATTERN.test(label)) {
    throw new CryptoError("malformed", "label must be lowercase alphanumeric words joined by hyphens");
  }
  const parts: Uint8Array[] = [utf8(label)];
  for (const field of fields) parts.push(encodedField(field));
  return concatBytes(...parts);
}
