import { fromPgBytea } from "@/lib/e2ee/bytes";

export { toHex, utf8 } from "@/lib/e2ee/bytes";
export { aeadOpen, aeadSeal, generateSymmetricKeyBytes, importAeadKey } from "@/lib/e2ee/aead";
export { E2eeError } from "@/lib/e2ee/errors";
export { generateEncryptionKeyPair, hpkeOpen, hpkeSeal, importDecryptionKey } from "@/lib/e2ee/hpke";
export { accountBundleBytes } from "@/lib/e2ee/labels";
export { loadAccount, saveAccountBundle } from "@/lib/e2ee/keystore";
export { detectE2eeSupport } from "@/lib/e2ee/support";
export {
  ed25519Pkcs8FromScalar,
  generateIdentityKeyPair,
  importSigningKey,
  sign,
  verifySignature,
} from "@/lib/e2ee/identity";

export function hexBytes(hex: string): Uint8Array {
  return fromPgBytea(`\\x${hex}`);
}
