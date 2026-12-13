import { describe, expect, it } from "vitest";
import { buildMissions, classifyOutcome } from "./missions";
import type { MissionEnd } from "./missions";

describe("outcome classification", () => {
  it("maps done to verified or claimed-but-not-observed by the verifier", () => {
    expect(classifyOutcome("done", true)).toBe("verified");
    expect(classifyOutcome("done", false)).toBe("claimed-but-not-observed");
  });

  it("keeps budget and loop-guard ends as their own outcomes even if the state landed", () => {
    expect(classifyOutcome("budget", true)).toBe("budget");
    expect(classifyOutcome("budget", false)).toBe("budget");
    expect(classifyOutcome("loop-guard", true)).toBe("loop-guard");
    expect(classifyOutcome("loop-guard", false)).toBe("loop-guard");
  });
});

describe("mission list", () => {
  const missions = buildMissions({ runToken: "K7Q", groupId: "g1", caioId: "u2", ninaHandle: "nina_ab12" });

  it("has ten missions with unique ids, sane budgets and allowed start paths", () => {
    expect(missions).toHaveLength(10);
    expect(new Set(missions.map((mission) => mission.id)).size).toBe(10);
    for (const mission of missions) {
      expect(mission.stepBudget).toBeGreaterThan(4);
      expect(mission.stepBudget).toBeLessThanOrEqual(20);
      expect(mission.goal.length).toBeGreaterThan(20);
      expect(mission.startPath).toMatch(/^\/(?:app(?:\/[\w.~-]+)*\/?)?(?:\?[\w.~=&%+-]*)?$/);
      expect(mission.goal).not.toMatch(/undefined|null/);
    }
  });

  it("spends at most the run's step cap across all missions", () => {
    const total = missions.reduce((sum, mission) => sum + mission.stepBudget, 0);
    expect(total).toBeLessThanOrEqual(150);
  });

  it("carries the run token and seeded names into every goal that needs them", () => {
    const goalOf = (id: string) => missions.find((mission) => mission.id === id)?.goal ?? "";
    expect(goalOf("expense-equal")).toContain("Pizza K7Q");
    expect(goalOf("expense-fixed")).toContain("Táxi para o centro K7Q");
    expect(goalOf("expense-fixed")).toContain("Bia Ramos");
    expect(goalOf("chat")).toContain("(K7Q)");
    expect(goalOf("dm-bill")).toContain("Uber de volta K7Q");
    expect(goalOf("dm-bill")).toContain("Caio Lima");
    expect(goalOf("invite")).toContain("@nina_ab12");
    expect(goalOf("group-wizard")).toContain("Aniversário K7Q");
    const startOf = (id: string) => missions.find((mission) => mission.id === id)?.startPath ?? "";
    expect(startOf("expense-equal")).toBe("/app/bill/new?groupId=g1");
    expect(startOf("payment")).toBe("/app/groups/g1");
    expect(startOf("dm-bill")).toBe("/app/conversations");
  });

  it("ends with an outcome type MissionEnd accepts", () => {
    const ends: MissionEnd[] = ["done", "budget", "loop-guard"];
    for (const end of ends) expect(classifyOutcome(end, false)).toBeTruthy();
  });
});
