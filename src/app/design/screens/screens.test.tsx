import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as ts from "typescript";
import { describe, expect, it } from "vitest";
import { CATALOG } from "../catalog";
import { FLOWS } from "./flows";
import { findScreen, PAGES } from "./pages";
import { screenEntries } from "./screen";
import { SERVER_PAGES } from "./server-pages";

const ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const WITHOUT_PREVIEW: Record<string, string> = {
  "src/account/ui/intro/table-preload.tsx": "Asks the browser for the first picture early and shows nothing.",
  "src/shell/ui/frame/app-shell.tsx": "Signs the person in and loads the account around the pages, which previews replace with sample data.",
  "src/shell/ui/frame/boot-splash.tsx": "Covers the native app only until its first paint.",
  "src/shell/ui/frame/native-version-gate.tsx": "Asks the native app for its version, which a browser does not have.",
  "src/shell/ui/frame/register-sw.tsx": "Registers the service worker and shows nothing.",
  "src/shell/ui/frame/theme-sync.tsx": "Applies the saved theme and shows nothing.",
  "src/marketing/ui/near-section.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/prop.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/stretch.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/warm-app.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/demo-phone.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/demo-stage.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/demo-waiting.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/app-header.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/chat-screen.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/explained-amount.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/invite-demo.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/join-screen.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/pix-sheet.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/room-demo.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/room-flow.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/room-row.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/room-screen.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/scan-screen.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/debt-graph.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/group-demo.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/group-screen.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/spoken-bill-demo.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/voice-screen.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/demos.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/key-demo.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/vault-section.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/invite-section.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/questions-section.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/voice-section.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/hero-sea.tsx": "The new landing page shows it once it replaces the current one.",
  "src/marketing/ui/hero-words.tsx": "The new landing page shows it once it replaces the current one.",
};

const files = readdirSync("src", { encoding: "utf8", recursive: true }).map((entry) => `src/${entry}`);

const pagesOnDisk = files.filter((file) => /^src\/app\/(?!design\/)(.+\/)?page\.tsx$/.test(file));

const NEXT_FILES = /\/(page|layout|loading|error|global-error|not-found)\.tsx$/;

const appComponents = files.filter(
  (file) =>
    (/^src\/(?!shared\/|app\/)[^/]+\/ui\/.+\.tsx$/.test(file) || /^src\/app\/(?!design\/|api\/).+\.tsx$/.test(file)) &&
    !/\.(examples|test)\.tsx$/.test(file) &&
    !NEXT_FILES.test(file),
);

function resolveModule(from: string, specifier: string): string | undefined {
  const base = specifier.startsWith("@/") ? join("src", specifier.slice(2)) : join(dirname(from), specifier);
  return [`${base}.tsx`, `${base}.ts`].find((candidate) => existsSync(candidate));
}

function importsOnlyTypes({ importClause }: ts.ImportDeclaration): boolean {
  if (importClause === undefined) return false;
  if (importClause.isTypeOnly) return true;
  const { name, namedBindings } = importClause;
  return (
    name === undefined &&
    namedBindings !== undefined &&
    ts.isNamedImports(namedBindings) &&
    namedBindings.elements.every((element) => element.isTypeOnly)
  );
}

function importsOf(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
  const specifiers: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && !importsOnlyTypes(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      specifiers.push(node.moduleSpecifier.text);
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [specifier] = node.arguments;
      if (specifier && ts.isStringLiteral(specifier)) specifiers.push(specifier.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return specifiers
    .filter((specifier) => specifier.startsWith("@/") || specifier.startsWith("."))
    .flatMap((specifier) => resolveModule(file, specifier) ?? []);
}

function filesReachedFrom(starts: readonly string[]): Set<string> {
  const reached = new Set<string>();
  const pending = [...starts];
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    if (reached.has(file)) continue;
    reached.add(file);
    pending.push(...importsOf(file));
  }
  return reached;
}

describe("page previews", () => {
  it("cover every page of the app", () => {
    expect(PAGES.map(({ page }) => page).sort()).toEqual([...pagesOnDisk].sort());
  });

  it("say why a page has no filled, empty or loading state", () => {
    const unexplained = PAGES.flatMap(({ slug, states }) =>
      Object.entries(states).flatMap(([id, state]) =>
        typeof state !== "string" && !/^[A-Z].+\.$/.test(state.none) ? [`${slug}/${id}`] : [],
      ),
    );
    expect(unexplained).toEqual([]);
  });

  it("show at least one state of every page", () => {
    expect(PAGES.filter((page) => screenEntries(page).length === 0).map(({ slug }) => slug)).toEqual([]);
  });

  it("use slugs and ids that are safe in URLs and never repeat", () => {
    const refs = PAGES.flatMap(screenEntries).map(({ ref }) => ref);
    expect(refs.flatMap((ref) => ref.split("/")).filter((part) => !ID_PATTERN.test(part))).toEqual([]);
    expect(refs.filter((ref, index) => refs.indexOf(ref) !== index)).toEqual([]);
  });

  it.each(PAGES)("draw exactly the states listed for $slug", async (page) => {
    const drawn =
      page.kind === "server"
        ? [...SERVER_PAGES.keys()].filter((ref) => ref.startsWith(`${page.slug}/`))
        : Object.keys((await page.load()).screens).map((id) => `${page.slug}/${id}`);
    expect(drawn.sort()).toEqual(screenEntries(page).map(({ ref }) => ref).sort());
  });

  it("only build flows out of screens that exist", () => {
    expect(FLOWS.flatMap(({ screens }) => screens).filter((ref) => findScreen(ref) === null)).toEqual([]);
  });

  it("import every component of the app, or say why not", () => {
    const previews = files.filter((file) => /^src\/app\/design\/screens\/pages\/[^/]+\.tsx$/.test(file));
    const frames = ["server-pages", "screen-preview"].map((name) => `src/app/design/screens/${name}.tsx`);
    const examples = CATALOG.map(({ source }) => source.replace(/\.tsx$/, ".examples.tsx"));
    const reached = filesReachedFrom([...previews, ...frames, ...examples]);
    const unused = appComponents.filter((component) => !reached.has(component));
    expect(unused.sort()).toEqual(Object.keys(WITHOUT_PREVIEW).sort());
  });
});
