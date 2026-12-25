import * as z from "zod/mini";
import { decodeWire } from "../../src/shared/kernel/wire";
import type { Finding } from "./tool-calls";
import type { MissionEnd, MissionOutcome } from "./missions";
import { dedupeViolations, type LayoutViolation } from "../layout-checks";
import type { MatrixEntry } from "../layout-matrix/findings";
import { renderMatrixSection, renderMatrixShifts } from "../layout-matrix/report";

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

export interface MissionRecord {
  id: string;
  title: string;
  outcome: MissionOutcome;
  end: MissionEnd;
  steps: number;
  verified: boolean;
  verifierDetail: string;
  pages: string[];
  actions: string[];
  findings: Finding[];
}

export interface ExplorerRun {
  model: string;
  reasoning: string;
  missionSeed: number;
  steps: number;
  usage: Usage;
  findings: Finding[];
  missions: MissionRecord[];
  missionsNotStarted: number;
  missionLayout: LayoutViolation[];
  matrix: MatrixEntry[];
  matrixShifts: MatrixEntry[];
  stop: BudgetStop | "time cap" | "missions finished" | "interrupted";
}

export type ProblemKey = string;

export interface ProblemKeys {
  model: ProblemKey[];
  invariant: ProblemKey[];
  layout: ProblemKey[];
}

const ProblemKeysSchema = z.object({
  model: z.array(z.string()),
  invariant: z.array(z.string()),
  layout: z.array(z.string()),
}) satisfies z.ZodMiniType<ProblemKeys>;

export function problemKeys(run: Pick<ExplorerRun, "findings" | "missions" | "matrix">, violations: readonly string[]): ProblemKeys {
  return {
    model: run.findings.map((finding) => `${finding.severity}|${finding.title}`),
    invariant: [...violations],
    layout: run.matrix.map((entry) => entry.key),
  };
}

export function renderKeysBlock(run: Pick<ExplorerRun, "findings" | "missions" | "matrix">, violations: readonly string[]): string {
  return `<!-- explorer-keys ${JSON.stringify(problemKeys(run, violations))} -->`;
}

export function parseKeysBlock(block: string): ProblemKeys | null {
  const match = /<!-- explorer-keys (\{.*\}) -->/.exec(block);
  if (!match) return null;
  try {
    const parsed: unknown = JSON.parse(match[1]);
    const decoded = decodeWire(ProblemKeysSchema, parsed);
    return decoded.ok ? decoded.value : null;
  } catch {
    return null;
  }
}

export function groupLayoutByRule(layout: readonly LayoutViolation[]): string[] {
  const byRule = new Map<string, LayoutViolation[]>();
  for (const finding of layout) {
    const bucket = byRule.get(finding.rule) ?? [];
    bucket.push(finding);
    byRule.set(finding.rule, bucket);
  }
  const lines: string[] = [];
  for (const [rule, findings] of byRule) {
    const routes = [...new Set(findings.map((finding) => finding.path))];
    lines.push(`### ${rule} (${findings.length} tela(s)/elemento(s), em ${routes.length} rota(s))`, "");
    for (const finding of findings) lines.push(`- \`${finding.path}\` ${finding.element} — ${finding.detail}`);
    lines.push("");
  }
  return lines;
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

const OUTCOME_LABELS: Record<MissionOutcome, string> = {
  verified: "verificada",
  "claimed-but-not-observed": "declarada sem prova",
  budget: "acabou o orçamento",
  "loop-guard": "presa em repetição",
};

function fenced(value: string): string {
  const longestRun = Math.max(0, ...Array.from(value.matchAll(/`+/g), ([run]) => run.length));
  const fence = "`".repeat(Math.max(3, longestRun + 1));
  return `${fence}text\n${value.trim()}\n${fence}`;
}

export function outcomeTally(missions: readonly MissionRecord[]): Record<MissionOutcome, number> {
  const tally: Record<MissionOutcome, number> = {
    verified: 0,
    "claimed-but-not-observed": 0,
    budget: 0,
    "loop-guard": 0,
  };
  for (const mission of missions) tally[mission.outcome] += 1;
  return tally;
}

export function runWasMostlyLoops(missions: readonly MissionRecord[]): boolean {
  const tally = outcomeTally(missions);
  return tally["loop-guard"] > 0 && tally["loop-guard"] > tally.verified;
}

function renderMission(mission: MissionRecord, index: number): string[] {
  const lines = [
    `### ${index + 1}. ${mission.title} — ${OUTCOME_LABELS[mission.outcome]}`,
    "",
    `- Fim: ${mission.end === "done" ? "a modelo chamou done" : mission.end === "budget" ? "orçamento de passos da missão" : "repetição detectada"}`,
    `- Passos: ${mission.steps}`,
    `- Estado observado pelo verificador: ${mission.verified ? "confirmado" : "NÃO confirmado"}: ${mission.verifierDetail || "verificador não rodou"}`,
  ];
  if (mission.pages.length > 0) lines.push(`- Páginas: ${mission.pages.join(", ")}`);
  if (mission.actions.length > 0) {
    lines.push("", "Ações do modelo:", "", fenced(mission.actions.join("\n")));
  }
  for (const [findingIndex, finding] of mission.findings.entries()) {
    lines.push(
      "",
      `**Achado ${findingIndex + 1} (severity ${finding.severity})**`,
      "",
      fenced(finding.title),
      "",
      "Passos para reproduzir:",
      "",
      fenced(finding.steps),
      "",
      "Esperado:",
      "",
      fenced(finding.expected),
      "",
      "Observado:",
      "",
      fenced(finding.actual),
      "",
    );
  }
  lines.push("");
  return lines;
}

function renderMissionLayout(layout: readonly LayoutViolation[]): string[] {
  const findings = dedupeViolations(layout);
  const lines = [`## Layout during missions (${findings.length})`, "", "Informational: these scans run between the model's steps, so they are not counted or compared run to run.", ""];
  if (findings.length === 0) return [...lines, "None.", ""];
  return [...lines, ...groupLayoutByRule(findings), "Screenshots of the first hit of each pair live next to this report in the artifact; the trace has every frame.", ""];
}

export function renderReport(run: ExplorerRun, violations: readonly string[]): string {
  const { findings, usage, missions } = run;
  const tally = outcomeTally(missions);
  const problems = findings.length + violations.length + run.matrix.length;
  const lines = [
    `<!-- explorer-problems: ${problems} -->`,
    renderKeysBlock(run, violations),
    "# Dividimos explorer",
    "",
    "Local run with made-up accounts and data. Every model finding needs human triage.",
    "",
    `- Model: \`${run.model}\` (reasoning: ${run.reasoning})`,
    `- Mission seed: ${run.missionSeed} (reproduce with EXPLORER_SEED=${run.missionSeed})`,
    `- Missions: ${missions.length} attempted — ${tally.verified} verified, ${tally["claimed-but-not-observed"]} claimed but not observed, ${tally.budget} out of budget, ${tally["loop-guard"]} stuck in a loop`,
    ...(run.missionsNotStarted > 0 ? [`- Missions never started: ${run.missionsNotStarted}`] : []),
    `- Findings: ${findings.length}`,
    `- Steps: ${run.steps}`,
    `- Tokens: ${usage.promptTokens + usage.completionTokens} (${usage.promptTokens} prompt, ${usage.completionTokens} completion)`,
    `- Cost: US$ ${usage.cost.toFixed(6)}`,
    `- Stopped: ${run.stop}`,
    "",
  ];
  if (runWasMostlyLoops(missions)) {
    lines.push(
      "> **This run was not useful:** most missions ended in the loop guard, so the model went around in circles instead of covering the app.",
      "",
    );
  }
  lines.push(...renderMatrixSection(run.matrix));
  lines.push(`## Missions (${missions.length})`, "");
  if (missions.length === 0) lines.push("None.", "");
  for (const [index, mission] of missions.entries()) lines.push(...renderMission(mission, index));
  lines.push(`## Invariant violations (${violations.length})`, "");
  lines.push(violations.length === 0 ? "None." : fenced(violations.join("\n\n")));
  lines.push("", ...renderMissionLayout(run.missionLayout));
  lines.push("", ...renderMatrixShifts(run.matrixShifts));
  return `${lines.join("\n")}\n`;
}
