import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import * as ts from "typescript";
import { describe, expect, test } from "vitest";
import { features, notFeatures, type Proof } from "./feature-map";

const root = fileURLToPath(new URL("..", import.meta.url));

function pageRoutes(): string[] {
  const routes: string[] = [];
  for (const path of readdirSync(join(root, "src", "app"), { recursive: true, encoding: "utf8" })) {
    const segments = path.split(sep);
    if (segments.pop() !== "page.tsx") continue;
    const visible = segments.filter((segment) => !(segment.startsWith("(") && segment.endsWith(")")));
    routes.push(`/${visible.join("/")}`);
  }
  return routes.sort();
}

const testCallees: Record<string, true> = { test: true, it: true, describe: true };
const inertModifiers: Record<string, true> = { skip: true, todo: true, fixme: true, step: true };

function declaresTests(callee: ts.Expression): boolean {
  if (ts.isIdentifier(callee)) return testCallees[callee.text] === true;
  if (ts.isPropertyAccessExpression(callee)) return inertModifiers[callee.name.text] !== true && declaresTests(callee.expression);
  if (ts.isCallExpression(callee)) return declaresTests(callee.expression);
  return false;
}

function testTitles(file: string, text: string): Set<string> {
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, kind);
  const titles = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && declaresTests(node.expression)) {
      const [title] = node.arguments;
      if (title && ts.isStringLiteralLike(title)) titles.add(title.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return titles;
}

function markdownHeadings(text: string): Set<string> {
  const headings = new Set<string>();
  let fenced = false;
  for (const line of text.split("\n")) {
    if (line.startsWith("```")) {
      fenced = !fenced;
      continue;
    }
    const heading = /^#{1,6} (.+?)\s*$/.exec(line);
    if (!fenced && heading) headings.add(heading[1]);
  }
  return headings;
}

const titlesByFile = new Map<string, Set<string>>();

function titlesIn(file: string): Set<string> {
  const cached = titlesByFile.get(file);
  if (cached) return cached;
  const text = readFileSync(join(root, file), "utf8");
  const titles = file.endsWith(".md") ? markdownHeadings(text) : testTitles(file, text);
  titlesByFile.set(file, titles);
  return titles;
}

function proofProblem(proof: Proof): string | null {
  if (!existsSync(join(root, proof.file))) return `${proof.file} does not exist`;
  if (!titlesIn(proof.file).has(proof.title)) return `${proof.file} has no test or heading titled "${proof.title}"`;
  return null;
}

const routes = pageRoutes();
const reached = new Set(features.flatMap((feature) => feature.reach.map((entry) => entry.route)));
const excluded = new Set(notFeatures.map((entry) => entry.route));

describe("feature map", () => {
  test("every page is reached by a feature or declared a non-feature", () => {
    const unmapped = routes.filter((route) => !reached.has(route) && !excluded.has(route));
    expect(
      unmapped,
      "Add each page to the reach of the feature it serves in e2e/feature-map.ts, or to notFeatures with the reason users never act on it",
    ).toEqual([]);
  });

  test("every mapped route is a page that exists", () => {
    const pages = new Set(routes);
    const stale = [...reached, ...excluded].filter((route) => !pages.has(route));
    expect(
      stale,
      "These routes match no src/app/**/page.tsx: use the page's path with (group) segments dropped and [params] kept, or remove the entry",
    ).toEqual([]);
  });

  test("no page is both a feature and a non-feature", () => {
    const both = [...excluded].filter((route) => reached.has(route));
    expect(both, "A page that some feature reaches is not a non-feature: remove it from notFeatures").toEqual([]);
  });

  test("every feature says how users reach it", () => {
    const unreachable = features.filter((feature) => feature.reach.length === 0).map((feature) => feature.id);
    expect(unreachable, "Give each feature at least one { route, controls } entry").toEqual([]);
  });

  test("feature ids are unique", () => {
    const ids = features.map((feature) => feature.id);
    const repeated = ids.filter((id, index) => ids.indexOf(id) !== index);
    expect(repeated, "Rename the repeated feature ids").toEqual([]);
  });

  for (const feature of features) {
    if (feature.proofs.length === 0) {
      test.todo(`no proof: ${feature.id}`);
      continue;
    }
    test(`${feature.id} proofs name real tests`, () => {
      const problems = feature.proofs.map(proofProblem).filter((problem) => problem !== null);
      expect(
        problems,
        "Point each proof at an existing file and the exact title of a test or describe block in it, or of a TESTING.md heading without its # marks",
      ).toEqual([]);
    });
  }
});
