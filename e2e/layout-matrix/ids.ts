import { createHash } from "node:crypto";

const NAMESPACE = "3c8f5a7e-91b2-4d6e-8f10-b2a4c6e8d0f1";

export type MatrixIdKind = "user" | "expense";

export function matrixId(kind: MatrixIdKind, scope: string, key: string): string {
  const digest = createHash("sha1")
    .update(Buffer.from(NAMESPACE.replace(/-/g, ""), "hex"))
    .update(`${kind}:${scope}:${key}`)
    .digest();
  const bytes = digest.subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}
