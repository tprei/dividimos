export type E2eeErrorCode =
  | "decrypt_failed"
  | "bad_signature"
  | "unsupported"
  | "malformed"
  | "locked";

export class E2eeError extends Error {
  readonly code: E2eeErrorCode;

  constructor(code: E2eeErrorCode, message: string) {
    super(message);
    this.name = "E2eeError";
    this.code = code;
  }
}
