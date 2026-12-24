import { describe, expect, it } from "vitest";
import { sketchSpokenDraft } from "./spoken-draft-sketch";

describe("sketchSpokenDraft", () => {
  it("reads what, how much and with whom from a spoken bill", () => {
    expect(sketchSpokenDraft("Uber com João, 25 reais")).toEqual({
      title: "Uber",
      amountCents: 2500,
      people: ["João"],
    });
  });

  it("never mistakes a quantity or a count for the amount", () => {
    expect(sketchSpokenDraft("2 cervejas 20 reais").amountCents).toBe(2000);
    expect(sketchSpokenDraft("Pizza 80 dividido em 4").amountCents).toBe(8000);
    expect(sketchSpokenDraft("dividido entre 3, jantar 90").amountCents).toBe(9000);
  });

  it("reads reais, centavos and por-extenso amounts", () => {
    expect(sketchSpokenDraft("25 reais e 50 no bar").amountCents).toBe(2550);
    expect(sketchSpokenDraft("café 7 e 90").amountCents).toBe(790);
    expect(sketchSpokenDraft("café 7,90").amountCents).toBe(790);
    expect(sketchSpokenDraft("Almoço 25.50").amountCents).toBe(2550);
    expect(sketchSpokenDraft("jantar 1.5").amountCents).toBe(150);
    expect(sketchSpokenDraft("R$ 1.234,56").amountCents).toBe(123456);
    expect(sketchSpokenDraft("R$ 1.234,5 no mercado")).toMatchObject({ amountCents: 123_450, title: "Mercado" });
    expect(sketchSpokenDraft("vinte e cinco reais uber")).toMatchObject({ amountCents: 2500, title: "Uber" });
    expect(sketchSpokenDraft("Mercado 120 e cinquenta").amountCents).toBe(12050);
    expect(sketchSpokenDraft("cinco reais e cinquenta centavos").amountCents).toBe(550);
  });

  it("refuses to guess ambiguous or absurd numbers", () => {
    expect(sketchSpokenDraft("conta 12,345").amountCents).toBeNull();
    expect(sketchSpokenDraft("conta 9999999999").amountCents).toBeNull();
  });

  it("reads names and stops at payment talk and known nouns", () => {
    expect(sketchSpokenDraft("taxi 25 com joão e paguei eu").people).toEqual(["João"]);
    expect(sketchSpokenDraft("com o joão uber 25").people).toEqual(["João"]);
    expect(sketchSpokenDraft("bar com Ana e Bia 150").people).toEqual(["Ana", "Bia"]);
    expect(sketchSpokenDraft("pizza 30 com ana e ana").people).toEqual(["Ana"]);
    expect(sketchSpokenDraft("com joão e a maria 40").people).toEqual(["João", "Maria"]);
  });

  it("leaves fields blank while nothing matching has been said", () => {
    expect(sketchSpokenDraft("")).toEqual({ title: null, amountCents: null, people: [] });
    expect(sketchSpokenDraft("uber com").people).toEqual([]);
    expect(sketchSpokenDraft("com vinte pessoas")).toEqual({ title: null, amountCents: null, people: [] });
  });
});
