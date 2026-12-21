import { describe, expect, it } from "vitest";

import {
  switchedToPerUnitNotice,
  switchedToSharedNotice,
} from "@/lib/assignment-room-notices";

describe("switchedToPerUnitNotice", () => {
  it("names the one person who keeps paying the same", () => {
    expect(switchedToPerUnitNotice({ description: "Caipirinha" }, ["Ana"])).toBe(
      "Caipirinha virou por unidade; Ana paga o mesmo.",
    );
  });

  it("joins several names with the plural verb", () => {
    expect(switchedToPerUnitNotice({ description: "Chopp" }, ["Ana", "Bia", "Caio"])).toBe(
      "Chopp virou por unidade; Ana, Bia e Caio pagam o mesmo.",
    );
  });

  it("uses the plural item verb for a plural item", () => {
    expect(switchedToPerUnitNotice({ description: "Batatas fritas" }, ["Ana", "Bia"])).toBe(
      "Batatas fritas viraram por unidade; Ana e Bia pagam o mesmo.",
    );
  });

  it("drops the names clause when nobody keeps their ticks", () => {
    expect(switchedToPerUnitNotice({ description: "Chopp" }, [])).toBe("Chopp virou por unidade.");
  });
});

describe("switchedToSharedNotice", () => {
  it("states who pays more and who pays less", () => {
    expect(switchedToSharedNotice({ description: "Caipirinha" }, ["Ana"], ["Bia"])).toBe(
      "Caipirinha virou compartilhada: Ana paga mais; Bia, menos.",
    );
  });

  it("agrees the participle with a masculine item and joins names", () => {
    expect(switchedToSharedNotice({ description: "Chopp" }, ["Ana", "Caio"], ["Bia"])).toBe(
      "Chopp virou compartilhado: Ana e Caio pagam mais; Bia, menos.",
    );
  });

  it("agrees the participle with feminine endings other than -a", () => {
    expect(switchedToSharedNotice({ description: "Pensão" }, ["Ana"], ["Bia"])).toBe(
      "Pensão virou compartilhada: Ana paga mais; Bia, menos.",
    );
    expect(switchedToSharedNotice({ description: "Cidade" }, ["Ana"], ["Bia"])).toBe(
      "Cidade virou compartilhada: Ana paga mais; Bia, menos.",
    );
  });

  it("agrees number with a plural item", () => {
    expect(switchedToSharedNotice({ description: "Maçãs" }, ["Ana"], ["Bia"])).toBe(
      "Maçãs viraram compartilhadas: Ana paga mais; Bia, menos.",
    );
    expect(switchedToSharedNotice({ description: "Ovos" }, ["Ana"], ["Bia"])).toBe(
      "Ovos viraram compartilhados: Ana paga mais; Bia, menos.",
    );
  });

  it("names only the side that has people", () => {
    expect(switchedToSharedNotice({ description: "Porção de fritas" }, ["Ana"], [])).toBe(
      "Porção de fritas virou compartilhada: Ana paga mais.",
    );
    expect(switchedToSharedNotice({ description: "Batatas fritas" }, [], ["Ana", "Bia"])).toBe(
      "Batatas fritas viraram compartilhadas: Ana e Bia pagam menos.",
    );
  });

  it("drops the names clause when nobody holds a share", () => {
    expect(switchedToSharedNotice({ description: "Viagem" }, [], [])).toBe(
      "Viagem virou compartilhada.",
    );
  });
});
