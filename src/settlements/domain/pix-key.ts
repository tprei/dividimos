import type { LedgerErrorCode } from "@/shared/kernel/request-error";

export type PixKeyType = "cpf" | "email" | "phone" | "random";

/** This account's own Pix key as this device knows it: only type and masked hint, never the key. */
export type OwnPixStatus =
  | { kind: "loading" }
  | { kind: "missing" }
  | { kind: "locked" }
  | { kind: "invalid" }
  | { kind: "error"; code: LedgerErrorCode }
  | { kind: "ready"; type: PixKeyType; hint: string };

export type MyPixCiphertext = { ct: string | null };

export type GroupPixCiphertext = { epoch: number; ct: string };
