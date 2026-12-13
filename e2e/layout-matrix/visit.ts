import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import {
  collectLayoutFindings,
  dedupeViolations,
  readLayoutShifts,
  type LayoutViolation,
} from "../layout-checks";
import { expectRpcIdle } from "../network-idle";
import { writePart, type CellPart, type MatrixVisit } from "./findings";
import type { Screen, Visit } from "./screen";

const READY_MS = 15_000;
const RPC_QUIET_MS = 1_000;
const SETTLE_MS = 500;

export function createVisitor(
  page: Page,
  part: CellPart,
  outputDir: string,
  beforeVisit: () => Promise<void>,
): Visit {
  return async (screen) => {
    await beforeVisit();
    part.visits.push(await runVisit(page, screen, part.cell, outputDir));
    await writePart(outputDir, part);
  };
}

async function runVisit(
  page: Page,
  screen: Screen,
  cell: string,
  outputDir: string,
): Promise<MatrixVisit> {
  const visit: MatrixVisit = { screen: screen.id, findings: [], error: null, screenshot: null };
  try {
    await resetLayoutShifts(page);
    await screen.open?.();
    await screen.ready.waitFor({ state: "visible", timeout: READY_MS });
    await expectRpcIdle(page, { quietMs: RPC_QUIET_MS, timeoutMs: READY_MS });
    await page.waitForTimeout(SETTLE_MS);
    visit.findings = await measure(page, screen.id);
  } catch (error) {
    visit.error = error instanceof Error ? error.message : String(error);
  }
  if (visit.findings.length > 0 || visit.error !== null) {
    visit.screenshot = await capture(page, cell, screen.id, outputDir);
  }
  return visit;
}

async function resetLayoutShifts(page: Page): Promise<void> {
  await page.evaluate(() => {
    const shifts =
      (window as { __explorerShifts?: Record<string, unknown> }).__explorerShifts ?? {};
    for (const key of Object.keys(shifts)) delete shifts[key];
  });
}

async function measure(page: Page, screenId: string): Promise<LayoutViolation[]> {
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  const [elements, shifts] = await Promise.all([
    collectLayoutFindings(page),
    readLayoutShifts(page),
  ]);
  return dedupeViolations(
    [...elements, ...shifts].map((violation) => ({ ...violation, path: screenId })),
  );
}

async function capture(
  page: Page,
  cell: string,
  screenId: string,
  outputDir: string,
): Promise<string> {
  const directory = join(outputDir, "screenshots");
  const file = join(directory, `${cell}--${slug(screenId)}.png`);
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: file, fullPage: true });
  return file;
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
