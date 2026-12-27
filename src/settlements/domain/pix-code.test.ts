import { describe, expect, it } from "vitest";
import {
  generatePixCopiaECola,
  maskPixKey,
  tlv,
  validatePixKey,
} from "./pix-code";

function recomputeCrc16CCITT(payload: string): string {
  const polynomial = 0x1021;
  let crc = 0xffff;
  const bytes = new TextEncoder().encode(payload);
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

describe("generatePixCopiaECola", () => {
  const basePayload = {
    pixKey: "user@example.com",
    merchantName: "Loja Teste",
    merchantCity: "Sao Paulo",
    amountCents: 1050,
  };

  it("starts with format indicator '000201'", () => {
    const result = generatePixCopiaECola(basePayload);
    expect(result).toMatch(/^000201/);
  });

  it("contains the Pix key in field 26", () => {
    const result = generatePixCopiaECola(basePayload);
    expect(result).toContain("user@example.com");
  });

  it("encodes amount correctly for 1050 cents (10.50)", () => {
    const result = generatePixCopiaECola(basePayload);
    expect(result).toContain("5405" + "10.50");
  });

  it("encodes amount correctly for 100 cents (1.00)", () => {
    const result = generatePixCopiaECola({ ...basePayload, amountCents: 100 });
    expect(result).toContain("54041.00");
  });

  it("strips diacritics from merchant name", () => {
    const result = generatePixCopiaECola({ ...basePayload, merchantName: "João Café" });
    expect(result).toContain("Joao Cafe");
    expect(result).not.toContain("ã");
    expect(result).not.toContain("é");
  });

  it.each([
    ["Caetano Sant’Anna", "5916Caetano SantAnna6009Sao Paulo"],
    ["Iracema 🌻 Falcão", "5914Iracema Falcao6009Sao Paulo"],
    ["𝓑𝓮𝓪𝓽𝓻𝓲𝔃", "5907Beatriz6009Sao Paulo"],
    ["Zuleide Aparecida Matos 🌵🌵", "5923Zuleide Aparecida Matos6009Sao Paulo"],
  ])("writes %s with characters a bank can read", (merchantName, fields) => {
    const result = generatePixCopiaECola({ ...basePayload, merchantName });
    expect(result).toContain(fields);
    expect(result).toMatch(/^[\x20-\x7e]+$/);
  });

  it("strips diacritics from merchant city", () => {
    const result = generatePixCopiaECola({ ...basePayload, merchantCity: "São Paulo" });
    expect(result).toContain("Sao Paulo");
  });

  it("truncates merchant name to 25 characters", () => {
    const longName = "A".repeat(30);
    const result = generatePixCopiaECola({ ...basePayload, merchantName: longName });
    expect(result).toContain("A".repeat(25));
    expect(result).not.toContain("A".repeat(26));
  });

  it("truncates merchant city to 15 characters", () => {
    const longCity = "B".repeat(20);
    const result = generatePixCopiaECola({ ...basePayload, merchantCity: longCity });
    expect(result).toContain("B".repeat(15));
    expect(result).not.toContain("B".repeat(16));
  });

  it("uses '***' as default txId when omitted", () => {
    const result = generatePixCopiaECola(basePayload);
    expect(result).toContain("***");
  });

  it("uses provided txId", () => {
    const result = generatePixCopiaECola({ ...basePayload, txId: "TX123" });
    expect(result).toContain("TX123");
  });

  it("ends with 4 uppercase hex characters (CRC)", () => {
    const result = generatePixCopiaECola(basePayload);
    expect(result).toMatch(/[0-9A-F]{4}$/);
  });

  it("produces deterministic output for same inputs", () => {
    const a = generatePixCopiaECola(basePayload);
    const b = generatePixCopiaECola(basePayload);
    expect(a).toBe(b);
  });
});

describe("validatePixKey", () => {
  describe("phone keys", () => {
    it("accepts +55 with 11 digits", () => {
      expect(validatePixKey("+5511999998888", "phone")).toBe(true);
    });

    it("accepts +55 with 10 digits", () => {
      expect(validatePixKey("+551199998888", "phone")).toBe(true);
    });

    it("rejects phone without +55 prefix", () => {
      expect(validatePixKey("11999998888", "phone")).toBe(false);
    });

    it("rejects phone too short after +55", () => {
      expect(validatePixKey("+5511", "phone")).toBe(false);
    });
  });

  describe("CPF keys", () => {
    it("accepts a CPF whose check digits are correct", () => {
      expect(validatePixKey("52998224725", "cpf")).toBe(true);
    });

    it("rejects 11 digits whose check digits do not match", () => {
      expect(validatePixKey("12345678901", "cpf")).toBe(false);
      expect(validatePixKey("52998224724", "cpf")).toBe(false);
    });

    it("rejects a repeated digit run that passes the arithmetic", () => {
      expect(validatePixKey("11111111111", "cpf")).toBe(false);
      expect(validatePixKey("00000000000", "cpf")).toBe(false);
    });

    it("rejects CPF with +55 prefix", () => {
      expect(validatePixKey("+5512345678901", "cpf")).toBe(false);
    });

    it("rejects 10 digits", () => {
      expect(validatePixKey("1234567890", "cpf")).toBe(false);
    });

    it("rejects 12 digits", () => {
      expect(validatePixKey("123456789012", "cpf")).toBe(false);
    });
  });

  describe("email keys", () => {
    it("accepts valid email", () => {
      expect(validatePixKey("user@example.com", "email")).toBe(true);
    });

    it("rejects string without @", () => {
      expect(validatePixKey("userexample.com", "email")).toBe(false);
    });

    it("rejects bare username", () => {
      expect(validatePixKey("user", "email")).toBe(false);
    });
  });

  describe("UUID (EVP) keys", () => {
    it("accepts valid UUID v4", () => {
      expect(validatePixKey("550e8400-e29b-41d4-a716-446655440000", "random")).toBe(true);
    });

    it("accepts uppercase UUID", () => {
      expect(validatePixKey("550E8400-E29B-41D4-A716-446655440000", "random")).toBe(true);
    });

    it("rejects UUID without dashes", () => {
      expect(validatePixKey("550e8400e29b41d4a716446655440000", "random")).toBe(false);
    });
  });
});

describe("TLV length encoding — UTF-8 byte count boundary", () => {
  it("accepts a value whose UTF-8 byte count is exactly 99", () => {
    const value = "a".repeat(99);
    expect(() => tlv("99", value)).not.toThrow();
    expect(tlv("99", value)).toBe("99" + "99" + value);
  });

  it("throws for a value whose UTF-8 byte count is 100", () => {
    const value = "a".repeat(100);
    expect(() => tlv("99", value)).toThrow(
      "TLV value too long for 2-digit length field",
    );
  });

  it("throws when generatePixCopiaECola is called with a 100-byte ASCII Pix key", () => {
    const key = "a".repeat(100);
    expect(() =>
      generatePixCopiaECola({
        pixKey: key,
        merchantName: "Teste",
        merchantCity: "Cidade",
        amountCents: 100,
      }),
    ).toThrow("TLV value too long for 2-digit length field");
  });
});

describe("TLV length encoding — UTF-8 byte count vs UTF-16 code-unit count", () => {
  it("counts multi-byte UTF-8 characters by byte length, not string length", () => {
    const value = "ã".repeat(50);
    expect(new TextEncoder().encode(value).length).toBe(100);
    expect(value.length).toBe(50);
    expect(() => tlv("99", value)).toThrow(
      "TLV value too long for 2-digit length field",
    );
  });

  it("accepts a 2-byte-per-char value that fits within 99 bytes", () => {
    const value = "ã".repeat(49);
    expect(new TextEncoder().encode(value).length).toBe(98);
    expect(() => tlv("99", value)).not.toThrow();
    expect(tlv("99", value)).toBe("99" + "98" + value);
  });
});

describe("CRC16-CCITT — byte-based computation", () => {
  it("CRC in generated BR Code matches byte-based CRC16 recomputed from the payload prefix", () => {
    const result = generatePixCopiaECola({
      pixKey: "user@example.com",
      merchantName: "Teste",
      merchantCity: "Cidade",
      amountCents: 500,
    });
    const payloadWithoutCrc = result.slice(0, -4);
    const crc = result.slice(-4);
    expect(crc).toBe(recomputeCrc16CCITT(payloadWithoutCrc));
  });

  it("CRC over a payload with a 2-byte UTF-8 character in the Pix key matches byte-based recomputation", () => {
    const key = "ã".repeat(10);
    const result = generatePixCopiaECola({
      pixKey: key,
      merchantName: "Teste",
      merchantCity: "Cidade",
      amountCents: 500,
    });
    const payloadWithoutCrc = result.slice(0, -4);
    const crc = result.slice(-4);
    expect(crc).toBe(recomputeCrc16CCITT(payloadWithoutCrc));
  });

  it("byte-based and char-code-based CRCs differ for a payload containing non-ASCII bytes", () => {
    function charCodeCrc(payload: string): string {
      const polynomial = 0x1021;
      let crc = 0xffff;
      for (let i = 0; i < payload.length; i++) {
        crc ^= payload.charCodeAt(i) << 8;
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

    const nonAsciiPayload = "ã".repeat(10) + "6304";
    const byteCrc = recomputeCrc16CCITT(nonAsciiPayload);
    const charCrc = charCodeCrc(nonAsciiPayload);
    expect(byteCrc).not.toBe(charCrc);
  });
});

describe("validatePixKey — 77-byte EMV BR Code spec limit", () => {
  it("rejects an email key whose UTF-8 byte count is 78", () => {
    const localPart = "a".repeat(78 - "@b.co".length);
    const key = `${localPart}@b.co`;
    expect(new TextEncoder().encode(key).length).toBe(78);
    expect(validatePixKey(key, "email")).toBe(false);
  });

  it("accepts an email key whose UTF-8 byte count is exactly 77", () => {
    const localPart = "a".repeat(77 - "@b.co".length);
    const key = `${localPart}@b.co`;
    expect(new TextEncoder().encode(key).length).toBe(77);
    expect(validatePixKey(key, "email")).toBe(true);
  });

  it("rejects a random (UUID) key that somehow exceeds 77 bytes (padded)", () => {
    const oversized = "a".repeat(78);
    expect(validatePixKey(oversized, "random")).toBe(false);
  });
});

describe("maskPixKey", () => {
  it("masks phone key", () => {
    expect(maskPixKey("+5511999998888")).toBe("(**) *****-8888");
  });

  it("masks 11-digit CPF correctly", () => {
    expect(maskPixKey("12345678901")).toBe("***.***.*89*-01");
  });

  it("masks email key", () => {
    // local "user" has 4 chars: Math.max(1, 4-2) = 2 stars → "u**r@..."
    expect(maskPixKey("user@example.com")).toBe("u**r@example.com");
  });

  it("masks email with single-char local part", () => {
    expect(maskPixKey("a@b.com")).toBe("a*a@b.com");
  });

  it("masks UUID key", () => {
    const uuid = "550e8400-e29b-41d4-a716-446655440000";
    expect(maskPixKey(uuid)).toBe("550e8400...0000");
  });

  it("returns unrecognized key as-is", () => {
    expect(maskPixKey("unknown-key")).toBe("unknown-key");
  });
});
