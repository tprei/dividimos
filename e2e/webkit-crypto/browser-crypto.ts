import { fromPgBytea } from "@/lib/e2ee/bytes";

export { asBufferSource, toHex, utf8 } from "@/lib/e2ee/bytes";
export { chatMessageSignatureInput } from "@/lib/e2ee/chat-message";
export { aeadOpen, aeadSeal, generateSymmetricKeyBytes, importAeadKey } from "@/lib/e2ee/aead";
export { E2eeError } from "@/lib/e2ee/errors";
export { generateEncryptionKeyPair, hpkeOpen, hpkeSeal, importDecryptionKey } from "@/lib/e2ee/hpke";
export { accountBundleBytes, endorsementMessage, epochCommitmentMessage } from "@/lib/e2ee/labels";
export {
  expenseVersionSignedMessage,
  settlementSignedMessage,
  settlementVoidMessage,
} from "@/lib/ledger/facts/envelope";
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
