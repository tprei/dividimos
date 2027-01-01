import { describe, expect, it } from "vitest";
import { addUsage, budgetStop, parseKeysBlock, problemKeys, renderKeysBlock, renderReport, runWasMostlyLoops, type ExplorerRun, type MissionRecord } from "./run-report";
import type { MissionOutcome } from "./missions";
import type { LayoutViolation } from "../layout-checks";
import type { MatrixEntry } from "../layout-matrix/findings";
import type { Finding } from "./tool-calls";

function finding(overrides: Partial<Finding>): Finding {
  return { title: "Um problema", steps: "1. Abra o app", expected: "Nada", actual: "Nada", severity: "medium", ...overrides };
}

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
    missionLayout: [],
    matrix: [],
    matrixShifts: [],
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
    const fenced = finding({ title: "Texto com ``` no meio", severity: "low" });
    run.findings.push(fenced);
    run.missions = [mission("m1", "verified", true)];
    run.missions[0].findings.push(fenced);
    expect(renderReport(run, [])).toContain("````text\nTexto com ``` no meio\n````");
  });

  it("counts mission findings and violations together in the problem count", () => {
    const run = newRun();
    const problem = finding({ actual: "Deu erro" });
    run.findings.push(problem);
    run.missions = [mission("m1", "verified", true)];
    run.missions[0].findings.push(problem);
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

describe("layout matrix in the report", () => {
  const hit: LayoutViolation = { rule: "touch-target", path: "/app/profile", element: 'button "Salvar"', detail: "30x30 px" };
  const touch: MatrixEntry = {
    key: 'touch-target|/app/profile|button "Salvar"',
    rule: "touch-target",
    route: "/app/profile",
    element: 'button "Salvar"',
    detail: "30x30 px",
    shapes: ["typical"],
    settings: ["390x844"],
    screenshot: null,
  };
  const clipped: MatrixEntry = {
    key: 'clipped|/app/bills|link "Mais"',
    rule: "clipped",
    route: "/app/bills",
    element: 'link "Mais"',
    detail: "caixa passa da tela",
    shapes: ["typical", "long-names"],
    settings: ["390x844"],
    screenshot: null,
  };

  it("counts matrix entries in the problem count and lists them by rule", () => {
    const report = renderReport({ ...newRun(), matrix: [touch, clipped] }, []);
    expect(report).toContain("<!-- explorer-problems: 2 -->");
    expect(report).toContain("## Layout matrix (2)");
    expect(report).toContain("### touch-target (1)");
  });

  it("keeps layout shifts out of the keys and the count", () => {
    const shift: MatrixEntry = { ...touch, key: "layout-shift|/app/profile|tela", rule: "layout-shift", element: "tela", detail: "CLS 0.12" };
    const run = { ...newRun(), matrixShifts: [shift] };
    const report = renderReport(run, []);
    expect(report).toContain("<!-- explorer-problems: 0 -->");
    expect(report).toContain("## Layout shifts (1)");
    expect(problemKeys(run, []).layout).toEqual([]);
  });

  it("keeps mission layout scans out of the problem count and the keys", () => {
    const run = { ...newRun(), missionLayout: [hit] };
    const report = renderReport(run, []);
    expect(report).toContain("<!-- explorer-problems: 0 -->");
    expect(report).toContain("## Layout during missions (1)");
    expect(problemKeys(run, []).layout).toEqual([]);
  });

  it("prints None for an empty matrix", () => {
    expect(renderReport(newRun(), [])).toContain("## Layout matrix (0)\n\nNone.");
  });

  it("puts the keys block on the second line", () => {
    const run = { ...newRun(), matrix: [touch] };
    expect(renderReport(run, []).split("\n")[1]).toBe(renderKeysBlock(run, []));
  });

  it("round-trips matrix keys through the keys block", () => {
    const run = { ...newRun(), matrix: [touch] };
    expect(parseKeysBlock(renderKeysBlock(run, []))?.layout).toEqual([touch.key]);
  });
});
