export type CryptoErrorCode =
  | "decrypt_failed"
  | "bad_signature"
  | "unsupported"
  | "malformed"
  | "locked";

export class CryptoError extends Error {
  readonly code: CryptoErrorCode;

  constructor(code: CryptoErrorCode, message: string) {
    super(message);
    this.name = "CryptoError";
    this.code = code;
  }
}
