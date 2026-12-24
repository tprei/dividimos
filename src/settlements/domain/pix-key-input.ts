import { validatePixKey } from "@/settlements/domain/pix-code";
import type { PixKeyType } from "@/settlements/domain/pix-key";

export type PastedPixKey =
  | { kind: "key"; type: PixKeyType; value: string }
  | { kind: "cpf-or-phone" }
  | { kind: "unknown" };

const PHONE_DIGITS = /^[1-9]{2}\d{8,9}$/;
const MOBILE_DIGITS = /^[1-9]{2}9\d{8}$/;
const LANDLINE_DIGITS = /^[1-9]{2}\d{8}$/;
const CPF_SHAPE = /^(\d{3}\.\d{3}\.\d{3}[- ]?\d{2}|\d{9}-\d{2})$/;
const PHONE_SHAPE = /^((\([1-9]{2}\) ?|[1-9]{2}[ -])(9 ?)?\d{4}[ -]?\d{4}|[1-9]{2}9?\d{4}-\d{4})$/;

function pastedPhone(digits: string): PastedPixKey {
  return PHONE_DIGITS.test(digits) ? { kind: "key", type: "phone", value: digits } : { kind: "unknown" };
}

/** Which key a whole pasted text is, without dropping anything that is not punctuation. */
export function readPastedPixKey(text: string): PastedPixKey {
  const value = text.trim().replace(/\s+/g, " ");
  if (validatePixKey(value, "email")) return { kind: "key", type: "email", value };
  if (validatePixKey(value, "random")) return { kind: "key", type: "random", value };
  if (!/^\+?[\d .()-]+$/.test(value)) return { kind: "unknown" };
  const digits = value.replace(/\D/g, "");
  if (value.startsWith("+") || digits.length === 12 || digits.length === 13) {
    return digits.startsWith("55") ? pastedPhone(digits.slice(2)) : { kind: "unknown" };
  }
  if (CPF_SHAPE.test(value)) return { kind: "key", type: "cpf", value: digits };
  if (PHONE_SHAPE.test(value)) return pastedPhone(digits);
  const cpf = validatePixKey(digits, "cpf");
  const mobile = MOBILE_DIGITS.test(digits);
  if (cpf && mobile) return { kind: "cpf-or-phone" };
  if (cpf) return { kind: "key", type: "cpf", value: digits };
  if (mobile || LANDLINE_DIGITS.test(digits)) return pastedPhone(digits);
  return { kind: "unknown" };
}

function formatPhone(digits: string): string {
  if (digits.length <= 2) return digits;
  if (digits.length <= 7) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

function formatCpf(digits: string): string {
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
  if (digits.length <= 9) return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
}

function localPhoneDigits(value: string): string {
  const digits = value.replace(/\D/g, "");
  // A pasted +55 11 99999-8888 arrives with the country code already on it.
  const local = digits.length > 11 && digits.startsWith("55") ? digits.slice(2) : digits;
  return local.slice(0, 11);
}

/** What the field shows while a key is typed or pasted. */
export function formatPixKeyInput(type: PixKeyType, value: string): string {
  if (type === "phone") return formatPhone(localPhoneDigits(value));
  if (type === "cpf") return formatCpf(value.replace(/\D/g, "").slice(0, 11));
  if (type === "random") return value.replace(/[^0-9a-fA-F-]/g, "").slice(0, 36).toLowerCase();
  return value;
}

/** The key itself, from what the field shows. */
export function pixKeyFromInput(type: PixKeyType, shown: string): string {
  if (type === "phone") return `+55${shown.replace(/\D/g, "")}`;
  if (type === "cpf") return shown.replace(/\D/g, "");
  return shown;
}
