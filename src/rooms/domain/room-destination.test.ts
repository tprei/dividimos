import { describe, expect, it } from "vitest";
import { billInPlace, joiningText, joiningTextWithNames } from "@/rooms/domain/room-destination";
import { snapshot } from "@/test/store-fixtures";

const base = snapshot("truco");
const truco = { ...base, group: { ...base.group, name: "Truco de quinta" } };
const caio = { id: "caio", handle: "caio", name: "Caio Nunes", avatarUrl: null, isBot: false };

describe("billInPlace", () => {
  it.each([
    ["a group", { kind: "group", snapshot: truco }, "Boteco da Esquina em Truco de quinta"],
    [
      "a conversation",
      { kind: "group", snapshot: { ...truco, dmCounterparty: caio } },
      "Boteco da Esquina com Caio Nunes",
    ],
    ["a new group", { kind: "new", name: "Sexta no bar" }, "Boteco da Esquina em Sexta no bar"],
    ["a new group named after the bill", { kind: "new", name: "Boteco da Esquina" }, "Boteco da Esquina"],
  ] as const)("says the bill goes to %s", (_, place, text) => {
    expect(billInPlace("Boteco da Esquina", place)).toBe(text);
  });
});

describe("joiningText", () => {
  it("names one person and speaks of more as these members", () => {
    expect(joiningText(["Rafa Moreira"])).toBe("Ao criar essa conta, Rafa Moreira fará parte do grupo.");
    expect(joiningText(["Bia Ferraz", "Rafa Moreira"])).toBe(
      "Ao criar essa conta, esses membros farão parte do grupo.",
    );
  });

  it("names everyone where the marks can't be seen", () => {
    expect(joiningTextWithNames(["Bia Ferraz", "Caio Nunes", "Duda Lins", "Rafa Moreira"])).toBe(
      "Ao criar essa conta, Bia Ferraz, Caio Nunes, Duda Lins e Rafa Moreira farão parte do grupo.",
    );
  });
});
