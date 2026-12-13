import { describe, expect, it } from "vitest";
import { buildFreeMission, buildMissions, classifyOutcome, shuffleMissions } from "./missions";
import type { MissionEnd } from "./missions";

describe("outcome classification", () => {
  it("counts a mission as verified whenever the verifier observed the outcome", () => {
    expect(classifyOutcome("done", true)).toBe("verified");
    expect(classifyOutcome("budget", true)).toBe("verified");
    expect(classifyOutcome("loop-guard", true)).toBe("verified");
  });

  it("keeps the unobserved ends as their own outcomes", () => {
    expect(classifyOutcome("done", false)).toBe("claimed-but-not-observed");
    expect(classifyOutcome("budget", false)).toBe("budget");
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
      expect(mission.stepBudget).toBeLessThanOrEqual(22);
      expect(mission.goal.length).toBeGreaterThan(20);
      expect(mission.startPath).toMatch(/^\/(?:app(?:\/[\w.~-]+)*\/?)?(?:\?[\w.~=&%+-]*)?$/);
      expect(mission.goal).not.toMatch(/undefined|null/);
    }
  });

  it("spends at most the run's step cap across all missions", () => {
    const total = missions.reduce((sum, mission) => sum + mission.stepBudget, 0);
    expect(total).toBeLessThanOrEqual(200);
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

describe("mission shuffle", () => {
  const base = buildMissions({ runToken: "K7Q", groupId: "g1", caioId: "u2", ninaHandle: "nina_ab12" });

  it("is deterministic for a seed and covers every mission", () => {
    const first = shuffleMissions(base, 7);
    const second = shuffleMissions(base, 7);
    expect(first.map((mission) => mission.id)).toEqual(second.map((mission) => mission.id));
    expect([...first].sort((a, b) => a.id.localeCompare(b.id)).map((mission) => mission.id)).toEqual(
      [...base].sort((a, b) => a.id.localeCompare(b.id)).map((mission) => mission.id),
    );
  });

  it("changes the order with a different seed", () => {
    const orders = new Set([3, 9, 12, 34, 55].map((seed) => shuffleMissions(base, seed).map((mission) => mission.id).join(",")));
    expect(orders.size).toBeGreaterThan(1);
  });

  it("never puts the edit mission before the create mission", () => {
    for (const seed of [0, 1, 2, 3, 42, 99, 1234, 65535]) {
      const order = shuffleMissions(base, seed).map((mission) => mission.id);
      expect(order.indexOf("expense-edit")).toBeGreaterThan(order.indexOf("expense-equal"));
    }
  });
});

describe("free-roam mission", () => {
  it("passes only when a listed screen was reached and the model acted there", async () => {
    const mission = buildFreeMission(["/app/activity", "/app/search"]);
    expect(mission.goal).toContain("/app/activity");
    const seen = await mission.verify({} as never, { pages: ["/app/activity", "/app/groups"], steps: 4 });
    expect(seen.pass).toBe(true);
    const absent = await mission.verify({} as never, { pages: ["/app/groups"], steps: 4 });
    expect(absent.pass).toBe(false);
    const idle = await mission.verify({} as never, { pages: ["/app/activity"], steps: 1 });
    expect(idle.pass).toBe(false);
  });
});
