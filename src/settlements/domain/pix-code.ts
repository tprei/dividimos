import type { Person } from "@/people/domain/person";
import type { PixKeyType } from "@/settlements/domain/pix-key";

const encoder = new TextEncoder();

function crc16CCITT(payload: string): string {
  const polynomial = 0x1021;
  let crc = 0xffff;

  const bytes = encoder.encode(payload);
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] << 8;
    for (let j = 0; j < 8; j++) {
      if (crc & 0x8000) {
        crc = ((crc << 1) ^ polynomial) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }

  return crc.toString(16).toUpperCase().padStart(4, "0");
}

export function tlv(id: string, value: string): string {
  const byteLength = encoder.encode(value).length;
  if (byteLength > 99) {
    throw new Error("TLV value too long for 2-digit length field");
  }
  const length = byteLength.toString().padStart(2, "0");
  return `${id}${length}${value}`;
}

function printableAscii(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[^\x20-\x7e]/g, "")
    .replace(/ {2,}/g, " ")
    .trim();
}

export function merchantNameOf({ name, handle }: Pick<Person, "name" | "handle">): string {
  return /[a-z0-9]/i.test(printableAscii(name)) ? name : handle;
}

export interface PixPayload {
  pixKey: string;
  merchantName: string;
  merchantCity: string;
  amountCents: number;
  txId?: string;
}

export function generatePixCopiaECola(payload: PixPayload): string {
  const amount = (payload.amountCents / 100).toFixed(2);

  const merchantAccountInfo =
    tlv("00", "br.gov.bcb.pix") + tlv("01", payload.pixKey);

  let pixString = "";
  pixString += tlv("00", "01");
  pixString += tlv("26", merchantAccountInfo);
  pixString += tlv("52", "0000");
  pixString += tlv("53", "986");
  pixString += tlv("54", amount);
  pixString += tlv("58", "BR");
  pixString += tlv("59", printableAscii(payload.merchantName).substring(0, 25));
  pixString += tlv("60", printableAscii(payload.merchantCity).substring(0, 15));
  pixString += tlv("62", tlv("05", payload.txId || "***"));
  pixString += "6304";

  const checksum = crc16CCITT(pixString);
  return pixString + checksum;
}

/** Mod-11 check digits, plus the repdigit rejection every CPF validator needs. */
function isValidCpf(digits: string): boolean {
  if (!/^\d{11}$/.test(digits)) return false;
  if (/^(\d)\1{10}$/.test(digits)) return false;
  for (const [length, position] of [
    [9, 9],
    [10, 10],
  ] as const) {
    let sum = 0;
    for (let i = 0; i < length; i += 1) {
      sum += Number(digits[i]) * (length + 1 - i);
    }
    const remainder = (sum * 10) % 11;
    const expected = remainder === 10 ? 0 : remainder;
    if (expected !== Number(digits[position])) return false;
  }
  return true;
}

export const PIX_KEY_ERRORS: Record<PixKeyType, string> = {
  cpf: "CPF inválido. Confira os números.",
  phone: "Telefone inválido. Use DDD + número.",
  email: "E-mail inválido.",
  random: "Chave aleatória inválida. Cole a chave do seu banco.",
};

export function validatePixKey(key: string, type: PixKeyType): boolean {
  switch (type) {
    case "phone":
      return (
        encoder.encode(key).length <= 77 && /^\+55\d{10,11}$/.test(key)
      );
    case "cpf":
      return isValidCpf(key);
    case "email":
      return (
        encoder.encode(key).length <= 77 &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(key)
      );
    case "random":
      return (
        encoder.encode(key).length <= 77 &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          key,
        )
      );
    default:
      return false;
  }
}

export function maskPixKey(key: string): string {
  if (/^\d{11}$/.test(key)) {
    return `***.***.*${key.slice(7, 9)}*-${key.slice(9)}`;
  }
  if (/^\+?\d{11,13}$/.test(key.replace(/\D/g, ""))) {
    const digits = key.replace(/\D/g, "");
    return `(**) *****-${digits.slice(-4)}`;
  }
  if (key.includes("@")) {
    const [local, domain] = key.split("@");
    return `${local.charAt(0)}${"*".repeat(Math.max(1, local.length - 2))}${local.charAt(local.length - 1)}@${domain}`;
  }
  if (key.includes("-") && key.length > 20) {
    return `${key.slice(0, 8)}...${key.slice(-4)}`;
  }
  return key;
}
