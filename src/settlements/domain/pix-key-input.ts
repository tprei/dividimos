import { validatePixKey } from "@/settlements/domain/pix-code";
import type { PixKeyType } from "@/settlements/domain/pix-key";

export type PastedPixKey =
  | { kind: "key"; type: PixKeyType; value: string }
  | { kind: "invalid"; type: "cpf" | "phone" }
  | { kind: "cpf-or-phone" }
  | { kind: "unknown" };

const PHONE_DIGITS = /^[1-9]{2}\d{8,9}$/;
const MOBILE_DIGITS = /^[1-9]{2}9\d{8}$/;
const CPF_SHAPE = /^(\d{3}\.\d{3}\.\d{3}[- ]?\d{2}|\d{9}-\d{2})$/;
const PHONE_SHAPE = /^(\([1-9]{2}\) ?|[1-9]{2}[ -])(9 ?)?\d{4}[ -]?\d{4}$/;

function pastedPhone(digits: string): PastedPixKey {
  return PHONE_DIGITS.test(digits) ? { kind: "key", type: "phone", value: digits } : { kind: "unknown" };
}

/** Whether an edit put more than one character into the field at once. */
export function isPaste(before: string, after: string): boolean {
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && before[start] === after[start]) start += 1;
  let end = 0;
  while (end < shorter - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end += 1;
  return after.length - start - end > 1;
}

/** Which key a whole pasted text is, without dropping anything that is not punctuation. */
export function readPastedPixKey(text: string, tapped: PixKeyType | null): PastedPixKey {
  const value = text.trim().replace(/\s+/g, " ");
  if (validatePixKey(value, "email")) return { kind: "key", type: "email", value };
  if (validatePixKey(value, "random")) return { kind: "key", type: "random", value };
  if (!/^\+?[\d .()-]+$/.test(value)) return { kind: "unknown" };
  const digits = value.replace(/\D/g, "");
  if (value.startsWith("+")) return digits.startsWith("55") ? pastedPhone(digits.slice(2)) : { kind: "unknown" };
  if (CPF_SHAPE.test(value)) return { kind: "key", type: "cpf", value: digits };
  if (PHONE_SHAPE.test(value)) return pastedPhone(digits);
  const cpf = validatePixKey(digits, "cpf");
  if (tapped === "cpf") return cpf ? { kind: "key", type: "cpf", value: digits } : { kind: "invalid", type: "cpf" };
  if (tapped === "phone") {
    const read = pastedPhone(/^55\d{10,11}$/.test(digits) ? digits.slice(2) : digits);
    return read.kind === "unknown" ? { kind: "invalid", type: "phone" } : read;
  }
  if (!/^[\d ]+$/.test(value)) return { kind: "unknown" };
  const mobile = MOBILE_DIGITS.test(digits);
  if (digits.length === 10 || (cpf && mobile)) return { kind: "cpf-or-phone" };
  if (cpf) return { kind: "key", type: "cpf", value: digits };
  return mobile ? pastedPhone(digits) : { kind: "unknown" };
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

function formatPhoneInput(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (value.startsWith("+")) {
    return digits.length === 13 && digits.startsWith("55") ? formatPhone(digits.slice(2)) : `+${digits}`;
  }
  return digits.length > 11 ? digits : formatPhone(digits);
}

/** What the field shows while a key is typed or pasted. */
export function formatPixKeyInput(type: PixKeyType, value: string): string {
  if (type === "phone") return formatPhoneInput(value);
  if (type === "cpf") {
    const digits = value.replace(/\D/g, "");
    return digits.length > 11 ? digits : formatCpf(digits);
  }
  if (type === "random") return value.replace(/[^0-9a-fA-F-]/g, "").toLowerCase();
  return value;
}

/** The key itself, from what the field shows. */
export function pixKeyFromInput(type: PixKeyType, shown: string): string {
  if (type === "phone") return `${shown.startsWith("+") ? "+" : "+55"}${shown.replace(/\D/g, "")}`;
  if (type === "cpf") return shown.replace(/\D/g, "");
  return shown;
}
