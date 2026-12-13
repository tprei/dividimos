import { describe, expect, it } from "vitest";
import { addUsage, budgetStop, groupLayoutByRule, parseKeysBlock, problemKeys, renderKeysBlock, renderReport, runWasMostlyLoops, type ExplorerRun, type MissionRecord } from "./run-report";
import type { MissionOutcome } from "./missions";
import type { LayoutViolation } from "../layout-checks";

function newRun(): ExplorerRun {
  return {
    model: "deepseek/deepseek-v4.1-flash",
    reasoning: "none",
    missionSeed: 42,
    steps: 0,
    usage: { promptTokens: 0, completionTokens: 0, cost: 0 },
    findings: [],
    missions: [],
    missionsNotStarted: 0,
    layout: [],
    stop: "missions finished",
  };
}

function mission(id: string, outcome: MissionOutcome, verified = outcome === "verified"): MissionRecord {
  return {
    id,
    title: `Missão ${id}`,
    outcome,
    end: outcome === "loop-guard" ? "loop-guard" : outcome === "budget" ? "budget" : "done",
    steps: 8,
    verified,
    verifierDetail: verified ? "listada depois de recarregar" : "não apareceu",
    pages: ["/app/groups/g1", "/app/bill/b1"],
    actions: ["click Continuar ok", "snapshot ok"],
    findings: [],
  };
}

const budget = { maxSteps: 150, maxUsd: 0.75 };

describe("explorer budget", () => {
  it("sums each call's charge and stops once the total reaches the dollar cap", () => {
    const run = newRun();
    addUsage(run.usage, { promptTokens: 25, completionTokens: 10, cost: 0.5 });
    expect(budgetStop(run, budget)).toBeNull();
    addUsage(run.usage, { promptTokens: 15, completionTokens: 8, cost: 0.25 });
    expect(run.usage).toEqual({ promptTokens: 40, completionTokens: 18, cost: 0.75 });
    expect(budgetStop(run, budget)).toBe("cost cap");
  });

  it("allows the last step under the cap and none after it", () => {
    const run = newRun();
    run.steps = budget.maxSteps - 1;
    expect(budgetStop(run, budget)).toBeNull();
    run.steps += 1;
    expect(budgetStop(run, budget)).toBe("step cap");
  });
});

describe("outcome classification", () => {
  it("counts a mission as verified only when the harness observed the result", () => {
    const run = newRun();
    run.missions = [mission("m1", "claimed-but-not-observed", false), mission("m2", "verified", true)];
    expect(runWasMostlyLoops(run.missions)).toBe(false);
    expect(renderReport(run, [])).toContain(
      "- Missions: 2 attempted — 1 verified, 1 claimed but not observed, 0 out of budget, 0 stuck in a loop",
    );
  });

  it("warns when most missions ended in the loop guard", () => {
    const run = newRun();
    run.missions = [
      mission("m1", "loop-guard", false),
      mission("m2", "loop-guard", false),
      mission("m3", "loop-guard", false),
      mission("m4", "verified", true),
      mission("m5", "verified", true),
    ];
    expect(runWasMostlyLoops(run.missions)).toBe(true);
    const report = renderReport(run, []);
    expect(report).toContain("This run was not useful");
  });

  it("does not warn when the loop guard fired less than the verified missions", () => {
    const run = newRun();
    run.missions = [mission("m1", "loop-guard", false), mission("m2", "verified", true)];
    expect(runWasMostlyLoops(run.missions)).toBe(false);
    expect(renderReport(run, [])).not.toContain("not useful");
  });
});

describe("explorer report", () => {
  it("shows totals first and each mission with its outcome, verifier and pages", () => {
    const run = newRun();
    run.steps = 29;
    run.reasoning = "low";
    addUsage(run.usage, { promptTokens: 60, completionTokens: 20, cost: 0.012 });
    run.missions = [mission("m1", "verified", true), mission("m2", "budget", false)];
    run.missionsNotStarted = 1;
    const report = renderReport(run, []);

    expect(report).toMatch(/^<!-- explorer-problems: 0 -->\n/);
    expect(report).toContain("- Model: `deepseek/deepseek-v4.1-flash` (reasoning: low)");
    expect(report).toContain("- Missions: 2 attempted — 1 verified, 0 claimed but not observed, 1 out of budget, 0 stuck in a loop");
    expect(report).toContain("- Missions never started: 1");
    expect(report).toContain("- Steps: 29");
    expect(report).toContain("- Tokens: 80 (60 prompt, 20 completion)");
    expect(report).toContain("- Cost: US$ 0.012000");
    expect(report).toContain("- Stopped: missions finished");
    expect(report).toContain("### 1. Missão m1 — verificada");
    expect(report).toContain("- Fim: a modelo chamou done");
    expect(report).toContain("- Estado observado pelo verificador: confirmado: listada depois de recarregar");
    expect(report).toContain("- Páginas: /app/groups/g1, /app/bill/b1");
    expect(report).toContain("Ações do modelo:");
    expect(report).toContain("```text\nclick Continuar ok\nsnapshot ok\n```");
    expect(report).toContain("### 2. Missão m2 — acabou o orçamento");
    expect(report).toContain("- Estado observado pelo verificador: NÃO confirmado: não apareceu");
    expect(report).toContain("## Invariant violations (0)");
  });

  it("keeps a mission finding fenced so its text cannot act as the report's markup", () => {
    const run = newRun();
    const finding = {
      title: "Saldo zera após editar",
      steps: "1. Abra o grupo\n2. Edite a conta",
      expected: "O saldo cai 10",
      actual: "@lara o saldo virou 0 [link](https://example.com)",
      severity: "high" as const,
    };
    run.missions = [mission("m1", "claimed-but-not-observed", false)];
    run.missions[0].findings.push(finding);
    run.findings.push(finding);
    const report = renderReport(run, []);

    expect(report).toMatch(/^<!-- explorer-problems: 1 -->\n/);
    expect(report).toContain("- Findings: 1");
    expect(report).toContain("**Achado 1 (severity high)**");
    expect(report).toContain("```text\nSaldo zera após editar\n```");
    expect(report).toContain("```text\n@lara o saldo virou 0 [link](https://example.com)\n```");
    expect(report).toContain("Esperado:");
    expect(report).toContain("Observado:");
  });

  it("keeps model text with a fence inside a longer code block", () => {
    const run = newRun();
    const finding = {
      title: "Texto com ``` no meio",
      steps: "1. Abra o grupo",
      expected: "Nada",
      actual: "Nada",
      severity: "low" as const,
    };
    run.findings.push(finding);
    run.missions = [mission("m1", "verified", true)];
    run.missions[0].findings.push(finding);
    expect(renderReport(run, [])).toContain("````text\nTexto com ``` no meio\n````");
  });

  it("counts mission findings and violations together in the problem count", () => {
    const run = newRun();
    const finding = {
      title: "Um problema",
      steps: "1. Abra o app",
      expected: "Nada",
      actual: "Deu erro",
      severity: "medium" as const,
    };
    run.findings.push(finding);
    run.missions = [mission("m1", "verified", true)];
    run.missions[0].findings.push(finding);
    const report = renderReport(run, ["page-error: boom at http://localhost:3000/app (x1)"]);
    expect(report).toMatch(/^<!-- explorer-problems: 2 -->\n/);
  });

  it("renders a run that stopped before any mission", () => {
    const run = newRun();
    run.stop = "cost cap";
    run.missionsNotStarted = 10;
    const report = renderReport(run, []);
    expect(report).toContain("## Missions (0)");
    expect(report).toContain("- Missions never started: 10");
    expect(report).toContain("None.");
  });
});

describe("layout findings in the report", () => {
  const hit: LayoutViolation = { rule: "touch-target", path: "/app/profile", element: 'button "Salvar"', detail: "30x30 px" };
  const same: LayoutViolation = { rule: "touch-target", path: "/app/profile", element: 'button "Salvar"', detail: "30x30 px" };
  const other: LayoutViolation = { rule: "clipped", path: "/app/bills", element: 'link "Mais"', detail: "caixa passa da tela" };

  it("counts layout findings as problems and groups them by rule", () => {
    const run = newRun();
    run.layout = [hit, same, other];
    const report = renderReport(run, []);
    expect(report).toMatch(/^<!-- explorer-problems: 2 -->\n/);
    expect(report).toContain("## Layout (2)");
    expect(report).toContain("### touch-target (1 tela(s)/elemento(s), em 1 rota(s))");
    expect(report).toContain("- `/app/profile` button \"Salvar\" — 30x30 px");
    expect(report).toContain("### clipped (1 tela(s)/elemento(s), em 1 rota(s))");
  });

  it("prints nothing but None when no layout finding exists", () => {
    const report = renderReport(newRun(), []);
    expect(report).toContain("## Layout (0)");
    expect(report).toContain("None.");
  });

  it("builds the machine-readable key block the issue updater diffs against", () => {
    const run = newRun();
    run.layout = [hit];
    run.findings.push({ title: "Saldo zera", steps: "1", expected: "1", actual: "0", severity: "high" });
    const keys = problemKeys(run, ["server-error: 500 (x1)"]);
    expect(keys).toEqual({
      model: ["high|Saldo zera"],
      invariant: ["server-error: 500 (x1)"],
      layout: ["touch-target|/app/profile|button \"Salvar\""],
    });
    expect(parseKeysBlock(renderKeysBlock(run, ["server-error: 500 (x1)"]))).toEqual(keys);
    expect(parseKeysBlock("no block here")).toBeNull();
    expect(groupLayoutByRule([hit, other])).toHaveLength(8);
  });
});
