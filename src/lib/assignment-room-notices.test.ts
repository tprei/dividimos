import { describe, expect, it } from "vitest";

import {
  finishedNames,
  stillChoosingStatus,
} from "@/lib/assignment-room-notices";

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
