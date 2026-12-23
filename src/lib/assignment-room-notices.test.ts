import { describe, expect, it } from "vitest";

import {
  finishedNames,
  leftoverClaimedNotice,
  leftoverSplitLead,
  reviewPendingLabel,
  stillChoosingStatus,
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

describe("stillChoosingStatus", () => {
  it("says everyone has chosen when nobody is left", () => {
    expect(stillChoosingStatus([])).toBe("Todos já escolheram");
  });

  it("names one or two people and counts three or more", () => {
    expect(stillChoosingStatus(["Bia"])).toBe("Falta Bia");
    expect(stillChoosingStatus(["Bia", "Carla"])).toBe("Faltam Bia e Carla");
    expect(stillChoosingStatus(["Bia", "Carla", "Dani"])).toBe("Faltam 3 pessoas");
  });
});

describe("finishedNames", () => {
  it("says nobody has chosen yet when the list is empty", () => {
    expect(finishedNames([])).toBe("Ninguém escolheu ainda");
  });

  it("lists the people who already chose everything", () => {
    expect(finishedNames(["Ana"])).toBe("Já escolheram: Ana");
    expect(finishedNames(["Ana", "Bia", "Carla"])).toBe("Já escolheram: Ana, Bia e Carla");
  });
});

describe("reviewPendingLabel", () => {
  it("counts the items still waiting for an owner", () => {
    expect(reviewPendingLabel(1)).toBe("Revisar 1 pendência");
    expect(reviewPendingLabel(3)).toBe("Revisar 3 pendências");
  });
});

describe("leftoverSplitLead", () => {
  it("names the leftovers when every listed item is checked", () => {
    expect(leftoverSplitLead(1, 1)).toBe("O item restante fica");
    expect(leftoverSplitLead(2, 2)).toBe("Os itens restantes ficam");
  });

  it("names the checked items when only some are checked", () => {
    expect(leftoverSplitLead(1, 2)).toBe("O item marcado fica");
    expect(leftoverSplitLead(2, 3)).toBe("Os itens marcados ficam");
  });
});

describe("leftoverClaimedNotice", () => {
  it("agrees the article and verb with a feminine singular item", () => {
    expect(leftoverClaimedNotice("Luiza", { description: "Caipirinha" })).toBe(
      "Luiza pegou a Caipirinha que sobrou",
    );
  });

  it("agrees with a feminine plural item", () => {
    expect(leftoverClaimedNotice("Nanda", { description: "Cervejas" })).toBe(
      "Nanda pegou as Cervejas que sobraram",
    );
  });

  it("agrees with a masculine plural item", () => {
    expect(leftoverClaimedNotice("Luiza", { description: "Refrigerantes" })).toBe(
      "Luiza pegou os Refrigerantes que sobraram",
    );
  });

  it("agrees with a masculine singular item", () => {
    expect(leftoverClaimedNotice("Ana", { description: "Pão de queijo" })).toBe(
      "Ana pegou o Pão de queijo que sobrou",
    );
  });
});
