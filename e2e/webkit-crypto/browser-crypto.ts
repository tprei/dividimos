import { fromPgBytea } from "../../src/shared/kernel/bytes";

export { asBufferSource, toHex, utf8 } from "../../src/shared/kernel/bytes";
export { chatMessageSignatureInput } from "../../src/groups/infrastructure/message-format";
export { aeadOpen, aeadSeal, generateSymmetricKeyBytes, importAeadKey } from "../../src/keys/infrastructure/encryption";
export { CryptoError } from "../../src/shared/kernel/crypto-error";
export {
  generateEncryptionKeyPair,
  hpkeOpen,
  hpkeSeal,
  importDecryptionKey,
  x25519Pkcs8FromScalar,
} from "../../src/keys/infrastructure/key-wrapping";
export { accountBundleBytes, endorsementMessage, epochCommitmentMessage } from "../../src/keys/infrastructure/labels";
export {
  expenseVersionSignedMessage,
  settlementSignedMessage,
  settlementVoidMessage,
} from "../../src/ledger/infrastructure/fact-envelope";
export { loadAccount, saveAccountBundle } from "../../src/keys/infrastructure/key-storage";
export { detectE2eeSupport } from "../../src/keys/infrastructure/browser-support";
export {
  ed25519Pkcs8FromScalar,
  generateIdentityKeyPair,
  importSigningKey,
  sign,
  verifySignature,
} from "../../src/keys/infrastructure/signing";

export function hexBytes(hex: string): Uint8Array {
  return fromPgBytea(`\\x${hex}`);
}
