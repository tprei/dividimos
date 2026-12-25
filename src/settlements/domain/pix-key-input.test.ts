import { describe, expect, it } from "vitest";
import { readPastedPixKey } from "./pix-key-input";

describe("readPastedPixKey", () => {
  it.each([
    ["formatted CPF", "529.982.247-25", { kind: "key", type: "cpf", value: "52998224725" }],
    ["bare CPF", "12345678909", { kind: "key", type: "cpf", value: "12345678909" }],
    ["phone with +55", "+55 (11) 99999-8888", { kind: "key", type: "phone", value: "11999998888" }],
    ["formatted phone", "(11) 99999-8888", { kind: "key", type: "phone", value: "11999998888" }],
    ["bare mobile", "11999998888", { kind: "key", type: "phone", value: "11999998888" }],
    ["country code without +", "5511999998888", { kind: "key", type: "phone", value: "11999998888" }],
    ["email", "ana@test.com", { kind: "key", type: "email", value: "ana@test.com" }],
    ["random key", "3f2b8c14-9d7a-4e61-8b05-c7e2a1946d30", { kind: "key", type: "random", value: "3f2b8c14-9d7a-4e61-8b05-c7e2a1946d30" }],
    ["spaces and line breaks", "  +55 11\n99999-8888 \n", { kind: "key", type: "phone", value: "11999998888" }],
    ["ambiguous number", "11987654374", { kind: "cpf-or-phone" }],
    ["too many digits", "119999988887777", { kind: "unknown" }],
    ["foreign number", "+1 415 555 2671", { kind: "unknown" }],
    ["sentence", "minha chave: 52998224725", { kind: "unknown" }],
  ])("reads %s", (_, text, expected) => {
    expect(readPastedPixKey(text, "email")).toEqual(expected);
  });

  it.each([
    ["phone", "1133334444", { kind: "key", type: "phone", value: "1133334444" }],
    ["email", "1133334444", { kind: "unknown" }],
    ["cpf", "11999998888", { kind: "key", type: "cpf", value: "11999998888" }],
    ["cpf", "11987654374", { kind: "key", type: "cpf", value: "11987654374" }],
    ["cpf", "(11) 99999-8888", { kind: "key", type: "phone", value: "11999998888" }],
    ["cpf", "+55 11 99999-8888", { kind: "key", type: "phone", value: "11999998888" }],
    ["cpf", "5511999998888", { kind: "unknown" }],
  ] as const)("with %s chosen reads %s", (chosen, text, expected) => {
    expect(readPastedPixKey(text, chosen)).toEqual(expected);
  });
});
