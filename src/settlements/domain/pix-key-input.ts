import type { PixKeyType } from "@/settlements/domain/pix-key";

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
