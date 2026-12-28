#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const CHECKS = ["ci", "integration", "synthetic", "design", "webkit"];

const RULES = [
  { path: /^scripts\/ci-scope\.mjs$/, checks: CHECKS },
  { path: /^TESTING\.md$/, checks: ["ci"] },
  { path: /^([^/]+\.md|LICENSE|offload\.toml)$/, checks: [] },
  { path: /^(agent-guidance|formal|\.github\/readme)\/(?!.*\.[cm]?[jt]sx?$)/, checks: [] },
  { path: /^\.github\/banner\.svg$/, checks: [] },
  { path: /^\.github\/workflows\/ci\.yml$/, checks: ["ci"] },
  { path: /^\.github\/workflows\/integration\.yml$/, checks: ["ci", "integration"] },
  { path: /^\.github\/workflows\/synthetic\.yml$/, checks: ["ci", "synthetic"] },
  { path: /^\.github\/workflows\/design\.yml$/, checks: ["ci", "design"] },
  { path: /^\.github\/workflows\/webkit-crypto\.yml$/, checks: ["ci", "webkit"] },
  { path: /^\.github\/workflows\/stack-position\.yml$/, checks: ["integration", "synthetic", "design", "webkit"] },
  { path: /^\.github\/workflows\/[^/]+\.yml$/, checks: [] },
  { path: /^scripts\/install-playwright-deps\.sh$/, checks: ["ci", "synthetic", "design"] },
  { path: /^(ambient|android|eslint-rules|ios|native-shell|scripts)\//, checks: ["ci"] },
  { path: /^(eslint\.config\.mjs|capacitor\.config\.ts)$/, checks: ["ci"] },
  { path: /^(vitest\.ambient\.config\.mts|playwright\.ambient\.config\.ts)$/, checks: ["ci"] },
  { path: /^src\/.+\.integration\.test\.ts$/, checks: ["ci", "integration"] },
  { path: /^(src|e2e)\/.+\.test\.tsx?$/, checks: ["ci"] },
  { path: /^e2e\/(feature-map\.ts$|explorer\/)/, checks: ["ci"] },
  { path: /^e2e\/synthetic\//, checks: ["ci", "synthetic"] },
  { path: /^e2e\/(design|layout-matrix)\//, checks: ["ci", "design"] },
  { path: /^e2e\/webkit-crypto\//, checks: ["ci", "webkit"] },
  { path: /^src\/app\/design\//, checks: ["ci", "design"] },
  { path: /^src\/.+\.examples\.tsx$/, checks: ["ci", "design"] },
  { path: /^src\/([^/]+\/ui\/|app\/(?!api\/))/, checks: ["ci", "synthetic", "design"] },
  { path: /^supabase\//, checks: ["ci", "integration", "synthetic"] },
];

export function checksFor(file) {
  return RULES.find((rule) => rule.path.test(file))?.checks ?? CHECKS;
}

function changedFiles() {
  const output = execFileSync("git", ["diff", "--name-only", "--no-renames", "-z", "HEAD^1", "HEAD"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return output.split("\0").filter(Boolean);
}

function findReasonToRun(check) {
  if (process.env.GITHUB_BASE_REF !== "main") return "only a pull request into main may skip";
  const files = changedFiles();
  if (files.length === 0) return "the diff is empty";
  return files.find((file) => checksFor(file).includes(check)) ?? null;
}

function main() {
  const check = process.argv[2];
  if (!CHECKS.includes(check)) {
    console.error(`usage: node scripts/ci-scope.mjs <${CHECKS.join("|")}>`);
    process.exit(2);
  }
  const reason = findReasonToRun(check);
  console.error(reason === null ? `Skipping ${check}: no changed file affects it` : `Running ${check}: ${reason}`);
  console.log(`run=${reason !== null}`);
}

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) main();
