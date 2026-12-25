import { describe, expect, it } from "vitest";
import { isPaste, readPastedPixKey } from "./pix-key-input";

const cpf = (value: string) => ({ kind: "key", type: "cpf", value });
const phone = (value: string) => ({ kind: "key", type: "phone", value });
const email = { kind: "key", type: "email", value: "ana@test.com" };
const random = { kind: "key", type: "random", value: "3f2b8c14-9d7a-4e61-8b05-c7e2a1946d30" };
const ask = { kind: "cpf-or-phone" };
const unknown = { kind: "unknown" };
const badCpf = { kind: "invalid", type: "cpf" };
const badPhone = { kind: "invalid", type: "phone" };

describe("readPastedPixKey", () => {
  it.each([
    ["ana@test.com", null, email],
    ["ana@test.com", "cpf", email],
    ["3f2b8c14-9d7a-4e61-8b05-c7e2a1946d30", null, random],
    ["3f2b8c14-9d7a-4e61-8b05-c7e2a1946d30", "phone", random],
    ["+55 (11) 99999-8888", null, phone("11999998888")],
    ["+55 11 99999-8888", "cpf", phone("11999998888")],
    ["  +55 11\n99999-8888 \n", null, phone("11999998888")],
    ["+1 415 555 2671", null, unknown],
    ["+1 415 555 2671", "phone", unknown],
    ["(11) 99999-8888", null, phone("11999998888")],
    ["(11) 99999-8888", "cpf", phone("11999998888")],
    ["11 98765-4374", null, phone("11987654374")],
    ["11 98765-4374", "cpf", phone("11987654374")],
    ["529.982.247-25", null, cpf("52998224725")],
    ["529.982.247-25", "phone", cpf("52998224725")],
    ["123456789-09", null, cpf("12345678909")],
    ["123456789-09", "phone", cpf("12345678909")],
    ["11987654374", "cpf", cpf("11987654374")],
    ["11987654374", "phone", phone("11987654374")],
    ["11999998888", "cpf", badCpf],
    ["1234567890", "cpf", badCpf],
    ["5511999998888", "cpf", badCpf],
    ["1133334444", "phone", phone("1133334444")],
    ["5511999998888", "phone", phone("11999998888")],
    ["52998224725", "phone", phone("52998224725")],
    ["01234567890", "phone", badPhone],
    ["119999988887777", "phone", badPhone],
    ["11987654374", null, ask],
    ["11987654374", "email", ask],
    ["12345678909", null, cpf("12345678909")],
    ["123 456 789 09", null, cpf("12345678909")],
    ["529 982 247 25", null, ask],
    ["11999998888", null, phone("11999998888")],
    ["1133334444", null, ask],
    ["1234567890", "random", ask],
    ["119876543", null, unknown],
    ["12345678900", null, unknown],
    ["5511999998888", null, unknown],
    ["119999988887777", null, unknown],
    ["119.876543", null, unknown],
    ["1198765-4374", null, unknown],
    ["minha chave: 52998224725", null, unknown],
    ["minha chave: 52998224725", "cpf", unknown],
  ] as const)("reads %j with %s tapped", (text, tapped, expected) => {
    expect(readPastedPixKey(text, tapped)).toEqual(expected);
  });
});

describe("isPaste", () => {
  it.each([
    ["", "1", false],
    ["(11) 99999-888", "(11) 99999-8888", false],
    ["119.876", "1190.876", false],
    ["(11) 99999-8888", "(11) 99999-888", false],
    ["ana@test.com", "", false],
    ["", "11", true],
    ["11", "1111", true],
    ["(11) 99999-8888", "529.982.247-25", true],
    ["119.876", "119.876543", true],
  ])("from %j to %j is %s", (before, after, expected) => {
    expect(isPaste(before, after)).toBe(expected);
  });
});
