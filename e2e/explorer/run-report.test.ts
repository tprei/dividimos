import { describe, expect, it } from "vitest";
import { addUsage, budgetStop, renderReport, type ExplorerRun } from "./run-report";

function newRun(): ExplorerRun {
  return {
    model: "deepseek/deepseek-v4.1-flash",
    steps: 0,
    usage: { promptTokens: 0, completionTokens: 0, cost: 0 },
    findings: [],
    stop: "model finished",
  };
}

const budget = { maxSteps: 80, maxUsd: 0.75 };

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

describe("explorer report", () => {
  it("lists findings with their steps, invariant violations, and usage", () => {
    const run = newRun();
    run.steps = 9;
    addUsage(run.usage, { promptTokens: 60, completionTokens: 20, cost: 0.012 });
    run.findings.push({
      title: "Despesa some do histórico",
      steps: "1. Abra o grupo\n2. Salve uma despesa",
      expected: "A despesa aparece no histórico",
      actual: "O histórico continua vazio",
      severity: "high",
    });
    const report = renderReport(run, ["server-error: 500 GET http://localhost:3000/app (x1)"]);

    expect(report).toMatch(/^<!-- explorer-problems: 2 -->\n/);
    expect(report).toContain("### 1. Severity high\n\n```text\nDespesa some do histórico\n```");
    expect(report).toContain("Steps to reproduce:\n\n```text\n1. Abra o grupo\n2. Salve uma despesa\n```");
    expect(report).toContain("Expected:\n\n```text\nA despesa aparece no histórico\n```");
    expect(report).toContain("Actual:\n\n```text\nO histórico continua vazio\n```");
    expect(report).toContain(
      "## Invariant violations (1)\n\n```text\nserver-error: 500 GET http://localhost:3000/app (x1)\n```",
    );
    expect(report).toContain("- Steps: 9");
    expect(report).toContain("- Tokens: 80 (60 prompt, 20 completion)");
    expect(report).toContain("- Cost: US$ 0.012000");
    expect(report).toContain("- Stopped: model finished");
  });

  it("keeps model text inside a code block even when it contains a fence", () => {
    const run = newRun();
    run.findings.push({
      title: "Texto com ``` no meio",
      steps: "@lara #1 [link](https://example.com)",
      expected: "Nada",
      actual: "Nada",
      severity: "low",
    });
    const report = renderReport(run, []);

    expect(report).toContain("````text\nTexto com ``` no meio\n````");
    expect(report).toContain("```text\n@lara #1 [link](https://example.com)\n```");
  });

  it("counts violations as problems when the model found nothing", () => {
    const run = newRun();
    expect(renderReport(run, [])).toMatch(/^<!-- explorer-problems: 0 -->\n/);
    expect(renderReport(run, ["page-error: boom at http://localhost:3000/app (x1)"])).toMatch(
      /^<!-- explorer-problems: 1 -->\n/,
    );
  });
});
