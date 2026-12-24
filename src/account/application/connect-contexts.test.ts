import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const RUNTIME_IMPORT = /(?:^|\n)(?:import|export)\s+(?!type\b)(?:[^;"]*?from\s+)?"([^"]+)"/g;
const WIRING = path.resolve("src/account/application/connect-contexts.ts");
const PAGE_FRAMES = ["layout.tsx", "template.tsx", "error.tsx", "loading.tsx"];

function resolveImport(from: string, specifier: string): string | undefined {
  const base = specifier.startsWith("@/")
    ? path.resolve("src", specifier.slice(2))
    : path.resolve(path.dirname(from), specifier);
  return [`${base}.ts`, `${base}.tsx`].find((file) => existsSync(file));
}

function filesLoadedBy(page: string): Set<string> {
  const entries = [page];
  for (let folder = path.dirname(page); folder.startsWith(path.resolve("src/app")); folder = path.dirname(folder)) {
    entries.push(...PAGE_FRAMES.map((name) => path.join(folder, name)).filter((file) => existsSync(file)));
  }
  const loaded = new Set(entries);
  for (const file of loaded) {
    for (const [, specifier] of readFileSync(file, "utf8").matchAll(RUNTIME_IMPORT)) {
      const target = resolveImport(file, specifier);
      if (target) loaded.add(target);
    }
  }
  return loaded;
}

describe("connect-contexts", () => {
  const pagesWithConnections = readdirSync("src/app", { recursive: true, encoding: "utf8" })
    .filter((file) => path.basename(file) === "page.tsx" && !file.startsWith("design"))
    .map((page) => ({ page, loaded: filesLoadedBy(path.resolve("src/app", page)) }))
    .filter(({ loaded }) => [...loaded].some((file) => /= connection[<(]/.test(readFileSync(file, "utf8"))));

  it("is loaded by every page that can call a connection, including pages outside the signed-in area", () => {
    expect(pagesWithConnections.map(({ page }) => page)).toContain("u/[handle]/page.tsx");
    expect(pagesWithConnections.filter(({ loaded }) => !loaded.has(WIRING)).map(({ page }) => page)).toEqual([]);
  });
});
