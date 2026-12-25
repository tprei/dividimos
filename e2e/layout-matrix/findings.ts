import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as z from "zod/mini";
import { decodeWire } from "../../src/shared/kernel/wire";
import { keyFor, type LayoutViolation } from "../layout-checks";
import type { MatrixCell } from "./plan";

export const MATRIX_REPORT_DIR = "layout-matrix-report";

const LAYOUT_SHIFT = "layout-shift";

export interface MatrixVisit {
  screen: string;
  findings: LayoutViolation[];
  error: string | null;
  screenshot: string | null;
}

export interface CellPart {
  cell: string;
  shape: string;
  setting: string;
  complete: boolean;
  visits: MatrixVisit[];
}

export interface MatrixEntry {
  key: string;
  rule: string;
  route: string;
  element: string;
  detail: string;
  shapes: string[];
  settings: string[];
  screenshot: string | null;
}

export interface MatrixReport {
  findings: MatrixEntry[];
  shifts: MatrixEntry[];
}

interface Problem {
  rule: string;
  path: string;
  element: string;
  detail: string;
  screenshot: string | null;
}

export async function writePart(dir: string, part: CellPart): Promise<void> {
  const parts = join(dir, "parts");
  await mkdir(parts, { recursive: true });
  await writeFile(join(parts, `${part.cell}.json`), `${JSON.stringify(part, null, 2)}\n`);
}

export async function readMatrixReport(
  dir: string,
  cells: readonly MatrixCell[],
): Promise<MatrixReport> {
  const stored = await readParts(join(dir, "parts"));
  const entries = buildMatrixEntries(cells.map((cell) => stored.get(cell.id) ?? missingPart(cell)));
  return {
    findings: entries.filter((entry) => entry.rule !== LAYOUT_SHIFT),
    shifts: entries.filter((entry) => entry.rule === LAYOUT_SHIFT),
  };
}

export function buildMatrixEntries(parts: readonly CellPart[]): MatrixEntry[] {
  const entries = new Map<string, MatrixEntry>();
  for (const part of parts) {
    for (const problem of partProblems(part)) addProblem(entries, problem, part);
  }
  return [...entries.values()].sort((a, b) => a.key.localeCompare(b.key));
}

function addProblem(entries: Map<string, MatrixEntry>, problem: Problem, part: CellPart): void {
  const key = keyFor(problem);
  const entry = entries.get(key) ?? {
    key,
    rule: problem.rule,
    route: problem.path,
    element: problem.element,
    detail: problem.detail,
    shapes: [],
    settings: [],
    screenshot: null,
  };
  entry.shapes = addSorted(entry.shapes, part.shape);
  entry.settings = addSorted(entry.settings, part.setting);
  entry.screenshot = entry.screenshot ?? problem.screenshot;
  entries.set(key, entry);
}

function addSorted(values: string[], value: string): string[] {
  return values.includes(value) ? values : [...values, value].sort();
}

function partProblems(part: CellPart): Problem[] {
  const problems = part.visits.flatMap(visitProblems);
  if (!part.complete) {
    problems.push({
      rule: "cell-missing",
      path: "matriz",
      element: part.cell,
      detail: "célula não concluída",
      screenshot: null,
    });
  }
  return problems;
}

function visitProblems(visit: MatrixVisit): Problem[] {
  const findings = visit.findings.map((finding) => ({ ...finding, screenshot: visit.screenshot }));
  if (visit.error === null) return findings;
  return [
    ...findings,
    {
      rule: "not-ready",
      path: visit.screen,
      element: "tela",
      detail: visit.error,
      screenshot: visit.screenshot,
    },
  ];
}

async function readParts(dir: string): Promise<Map<string, CellPart>> {
  const parts = new Map<string, CellPart>();
  for (const name of await listParts(dir)) {
    const part = parsePart(await readFile(join(dir, name), "utf8"));
    parts.set(part.cell, part);
  }
  return parts;
}

async function listParts(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).filter((name) => name.endsWith(".json"));
  } catch (error) {
    if (isMissingFile(error)) return [];
    throw error;
  }
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

const LayoutViolationSchema = z.object({
  rule: z.string(),
  path: z.string(),
  element: z.string(),
  detail: z.string(),
}) satisfies z.ZodMiniType<LayoutViolation>;

const CellPartSchema = z.object({
  cell: z.string(),
  shape: z.string(),
  setting: z.string(),
  complete: z.boolean(),
  visits: z.array(
    z.object({
      screen: z.string(),
      findings: z.array(LayoutViolationSchema),
      error: z.nullable(z.string()),
      screenshot: z.nullable(z.string()),
    }),
  ),
}) satisfies z.ZodMiniType<CellPart>;

function parsePart(text: string): CellPart {
  const part = decodeWire(CellPartSchema, JSON.parse(text));
  if (!part.ok) throw new Error("Layout matrix part is malformed.");
  return part.value;
}

function missingPart(cell: MatrixCell): CellPart {
  return { cell: cell.id, shape: cell.shape, setting: cell.setting, complete: false, visits: [] };
}
