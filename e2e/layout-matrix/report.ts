import type { MatrixEntry } from "./findings";

const MAX_ELEMENT_CHARS = 90;

export function renderMatrixSection(entries: readonly MatrixEntry[]): string[] {
  const lines = [`## Layout matrix (${entries.length})`, ""];
  if (entries.length === 0) return [...lines, "None.", ""];
  for (const [rule, group] of groupByRule(entries)) {
    lines.push(`### ${rule} (${group.length})`, "", ...group.map(renderEntry), "");
  }
  return lines;
}

export function renderMatrixShifts(shifts: readonly MatrixEntry[]): string[] {
  const lines = [
    `## Layout shifts (${shifts.length})`,
    "",
    "Informational: not counted or compared between runs.",
    "",
  ];
  if (shifts.length === 0) return [...lines, "None.", ""];
  return [...lines, ...shifts.map(renderShift), ""];
}

function groupByRule(entries: readonly MatrixEntry[]): Map<string, MatrixEntry[]> {
  const groups = new Map<string, MatrixEntry[]>();
  for (const entry of entries) {
    const group = groups.get(entry.rule) ?? [];
    group.push(entry);
    groups.set(entry.rule, group);
  }
  return groups;
}

function renderEntry(entry: MatrixEntry): string {
  return `- \`${entry.route}\` · ${oneLine(entry.element)} · shapes: ${entry.shapes.join(", ")} · settings: ${entry.settings.join(", ")}`;
}

function renderShift(entry: MatrixEntry): string {
  return `- \`${entry.route}\` · ${oneLine(entry.detail)} · shapes: ${entry.shapes.join(", ")} · settings: ${entry.settings.join(", ")}`;
}

function oneLine(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= MAX_ELEMENT_CHARS ? flat : `${flat.slice(0, MAX_ELEMENT_CHARS - 1)}…`;
}
