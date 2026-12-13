import type { Finding } from "./tool-calls";

export interface Usage {
  promptTokens: number;
  completionTokens: number;
  cost: number;
}

export interface Budget {
  maxSteps: number;
  maxUsd: number;
}

type BudgetStop = "cost cap" | "step cap";

export interface ExplorerRun {
  model: string;
  steps: number;
  usage: Usage;
  findings: Finding[];
  stop: BudgetStop | "time cap" | "model finished" | "interrupted";
}

export function addUsage(total: Usage, call: Usage): void {
  total.promptTokens += call.promptTokens;
  total.completionTokens += call.completionTokens;
  total.cost += call.cost;
}

export function budgetStop(run: Pick<ExplorerRun, "steps" | "usage">, budget: Budget): BudgetStop | null {
  if (run.usage.cost >= budget.maxUsd) return "cost cap";
  if (run.steps >= budget.maxSteps) return "step cap";
  return null;
}

function fenced(value: string): string {
  const longestRun = Math.max(0, ...Array.from(value.matchAll(/`+/g), ([run]) => run.length));
  const fence = "`".repeat(Math.max(3, longestRun + 1));
  return `${fence}text\n${value.trim()}\n${fence}`;
}

export function renderReport(run: ExplorerRun, violations: readonly string[]): string {
  const { findings, usage } = run;
  const lines = [
    `<!-- explorer-problems: ${findings.length + violations.length} -->`,
    "# Dividimos explorer",
    "",
    "Local run with made-up accounts and data. Every model finding needs human triage.",
    "",
    `- Model: \`${run.model}\``,
    `- Steps: ${run.steps}`,
    `- Tokens: ${usage.promptTokens + usage.completionTokens} (${usage.promptTokens} prompt, ${usage.completionTokens} completion)`,
    `- Cost: US$ ${usage.cost.toFixed(6)}`,
    `- Stopped: ${run.stop}`,
    "",
    `## Model findings (${findings.length})`,
    "",
  ];
  if (findings.length === 0) lines.push("None.", "");
  for (const [index, finding] of findings.entries()) {
    lines.push(
      `### ${index + 1}. Severity ${finding.severity}`,
      "",
      fenced(finding.title),
      "",
      "Steps to reproduce:",
      "",
      fenced(finding.steps),
      "",
      "Expected:",
      "",
      fenced(finding.expected),
      "",
      "Actual:",
      "",
      fenced(finding.actual),
      "",
    );
  }
  lines.push(
    `## Invariant violations (${violations.length})`,
    "",
    violations.length === 0 ? "None." : fenced(violations.join("\n\n")),
  );
  return `${lines.join("\n")}\n`;
}
