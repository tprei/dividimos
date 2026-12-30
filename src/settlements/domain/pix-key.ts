import type { RequestErrorCode } from "@/shared/kernel/request-error";

export type PixKeyType = "cpf" | "email" | "phone" | "random";

export const PIX_KEY_TYPE_LABELS: Record<PixKeyType, string> = {
  cpf: "CPF",
  email: "E-mail",
  phone: "Telefone",
  random: "Chave aleatória",
};

/** This account's own Pix key as this device knows it: only type and masked hint, never the key. */
export type OwnPixStatus =
  | { kind: "loading" }
  | { kind: "missing" }
  | { kind: "locked" }
  | { kind: "invalid" }
  | { kind: "error"; code: RequestErrorCode }
  | { kind: "ready"; type: PixKeyType; hint: string };

export type MyPixCiphertext = { ct: string | null };

export type GroupPixCiphertext = { epoch: number; ct: string };

/** The copy of this account's own Pix key that one of its groups holds. */
export type MyPixCopy = GroupPixCiphertext & { groupId: string };

/** What a device seals under its own self-data key, or under a group epoch. */
export type PixVaultV1 = { v: 1; type: PixKeyType; key: string };
