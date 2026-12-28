import { strict as assert } from "node:assert";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { checksFor } from "./ci-scope.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(ROOT, "scripts/ci-scope.mjs");
const ALL = ["ci", "integration", "synthetic", "design", "webkit"];

function pullRequestRepo(t, { base, pr }) {
  const dir = mkdtempSync(join(tmpdir(), "ci-scope-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });
  const write = (files) => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), content);
    }
  };
  git("init", "--quiet", "--initial-branch=main");
  git("config", "user.email", "ci-scope@example.test");
  git("config", "user.name", "ci-scope");
  git("config", "core.hooksPath", "/dev/null");
  write(base);
  git("add", "--all");
  git("commit", "--quiet", "--message", "base");
  git("switch", "--quiet", "--create", "pr");
  pr({ git, write });
  git("switch", "--quiet", "main");
  write({ "src/shared/kernel/landed-on-main.ts": "export {};\n" });
  git("add", "--all");
  git("commit", "--quiet", "--message", "main moved on");
  git("merge", "--quiet", "--no-ff", "--message", "merge", "pr");
  return dir;
}

function scope(dir, check, { base = "main", script = SCRIPT } = {}) {
  return spawnSync(process.execPath, [script, check], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, GITHUB_BASE_REF: base },
  });
}

const outputs = (dir, options) => Object.fromEntries(ALL.map((check) => [check, scope(dir, check, options).stdout]));

function docsOnlyRepo(t) {
  return pullRequestRepo(t, {
    base: { "README.md": "old\n" },
    pr: ({ git, write }) => {
      write({ "README.md": "new\n" });
      git("commit", "--quiet", "--all", "--message", "docs");
    },
  });
}

function filesUnder(dir, matches) {
  return readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && matches(entry.name))
    .map((entry) => join(entry.parentPath, entry.name));
}

function reachedFiles(entries) {
  const { config } = ts.readConfigFile(join(ROOT, "tsconfig.json"), ts.sys.readFile);
  const { options } = ts.convertCompilerOptionsFromJson(config.compilerOptions, ROOT);
  const seen = new Set();
  const queue = [...entries];
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    for (const { fileName } of ts.preProcessFile(readFileSync(file, "utf8"), true, true).importedFiles) {
      const { resolvedModule } = ts.resolveModuleName(fileName, file, options, ts.sys);
      if (resolvedModule && !resolvedModule.isExternalLibraryImport) queue.push(resolvedModule.resolvedFileName);
    }
  }
  return [...seen].map((file) => relative(ROOT, file));
}

const CASES = [
  ["README.md", []],
  [".github/readme/telas/pix-dark.webp", []],
  ["agent-guidance/VISUAL_CHANGES.md", []],
  ["formal/WriteProtocol.tla", []],
  ["agent-guidance/example.ts", ALL],
  ["formal/trace.mjs", ALL],
  [".github/workflows/explorer.yml", []],
  ["TESTING.md", ["ci"]],
  ["eslint-rules/dividimos.mjs", ["ci"]],
  ["scripts/check-migration-safety.mjs", ["ci"]],
  ["scripts/install-playwright-deps.sh", ["ci", "synthetic", "design"]],
  ["android/app/build.gradle", ["ci"]],
  ["src/ledger/domain/fold.test.ts", ["ci"]],
  ["e2e/feature-map.test.ts", ["ci"]],
  [".github/workflows/ci.yml", ["ci"]],
  [".github/workflows/integration.yml", ["ci", "integration"]],
  [".github/workflows/synthetic.yml", ["ci", "synthetic"]],
  [".github/workflows/design.yml", ["ci", "design"]],
  [".github/workflows/webkit-crypto.yml", ["ci", "webkit"]],
  ["src/app/api/notify/route.integration.test.ts", ["ci", "integration"]],
  ["e2e/synthetic/rooms.spec.ts", ["ci", "synthetic"]],
  ["e2e/layout-matrix/settings.ts", ["ci", "design"]],
  ["src/shared/ui/button.examples.tsx", ["ci", "design"]],
  ["src/rooms/ui/room-board.tsx", ["ci", "synthetic", "design"]],
  ["src/app/globals.css", ["ci", "synthetic", "design"]],
  ["supabase/migrations/20261225000000_add_room_flag.sql", ["ci", "integration", "synthetic"]],
  ["src/app/api/notify/route.ts", ALL],
  ["src/keys/infrastructure/encryption.ts", ALL],
  ["e2e/seed-helper.ts", ALL],
  ["package.json", ALL],
  ["public/sw.js", ALL],
  ["scripts/ci-scope.mjs", ALL],
  [".github/actions/setup/action.yml", ALL],
  ["a-new-folder/file.ts", ALL],
];

for (const [file, expected] of CASES) {
  test(`${file} runs ${expected.join(", ") || "nothing"}`, () => {
    assert.deepEqual(checksFor(file), expected);
  });
}

const WORKFLOWS = {
  ci: "ci.yml",
  integration: "integration.yml",
  synthetic: "synthetic.yml",
  design: "design.yml",
  webkit: "webkit-crypto.yml",
};

test("a workflow or action that a job calls from this repository runs that job", () => {
  const calls = Object.entries(WORKFLOWS).flatMap(([check, file]) => {
    const source = readFileSync(join(ROOT, ".github/workflows", file), "utf8");
    return [...source.matchAll(/uses: \.\/(\S+)/g)].map(([, called]) => ({ check, called }));
  });
  assert.ok(calls.length > 0, "found no call to a workflow in this repository");
  assert.deepEqual(
    calls.filter(({ check, called }) => !checksFor(called).includes(check)),
    [],
  );
});

const isCode = (name) => /\.tsx?$/.test(name);

const ENTRIES = {
  integration: () => [
    ...filesUnder("src", (name) => name.endsWith(".integration.test.ts")),
    join(ROOT, "src/test/integration-setup.ts"),
    join(ROOT, "vitest.integration.config.mts"),
  ],
  synthetic: () => filesUnder("e2e/synthetic", isCode),
  design: () => [
    ...filesUnder("e2e/design", isCode),
    ...filesUnder("src/app/design", (name) => isCode(name) && !name.includes(".test.")),
    ...filesUnder("src", (name) => name.endsWith(".examples.tsx")),
  ],
  webkit: () => filesUnder("e2e/webkit-crypto", isCode),
};

for (const [check, entries] of Object.entries(ENTRIES)) {
  test(`every file the ${check} tests import runs ${check}`, () => {
    const roots = entries();
    const reached = reachedFiles(roots);
    assert.ok(reached.length > roots.length, "the import walk followed no import");
    assert.deepEqual(
      reached.filter((file) => !checksFor(file).includes(check)),
      [],
      `scripts/ci-scope.mjs skips ${check} for these files, but its tests import them`,
    );
  });
}

test("a docs-only pull request skips every job, whatever landed on main meanwhile", (t) => {
  assert.deepEqual(outputs(docsOnlyRepo(t)), {
    ci: "run=false\n",
    integration: "run=false\n",
    synthetic: "run=false\n",
    design: "run=false\n",
    webkit: "run=false\n",
  });
});

test("one source file among docs runs the jobs that file needs", (t) => {
  const dir = pullRequestRepo(t, {
    base: { "README.md": "old\n" },
    pr: ({ git, write }) => {
      write({ "README.md": "new\n", "src/rooms/ui/salão.tsx": "export {};\n" });
      git("add", "--all");
      git("commit", "--quiet", "--message", "docs and ui");
    },
  });
  assert.deepEqual(outputs(dir), {
    ci: "run=true\n",
    integration: "run=false\n",
    synthetic: "run=true\n",
    design: "run=true\n",
    webkit: "run=false\n",
  });
});

test("moving a source file into a docs folder still counts as a source change", (t) => {
  const dir = pullRequestRepo(t, {
    base: { "src/keys/infrastructure/signing.ts": "export const sign = 1;\n", "agent-guidance/a.md": "a\n" },
    pr: ({ git }) => {
      git("mv", "src/keys/infrastructure/signing.ts", "agent-guidance/signing.ts");
      git("commit", "--quiet", "--message", "move");
    },
  });
  assert.equal(scope(dir, "webkit").stdout, "run=true\n");
});

test("a pull request with an empty diff runs", (t) => {
  const dir = pullRequestRepo(t, {
    base: { "README.md": "old\n" },
    pr: ({ git }) => git("commit", "--quiet", "--allow-empty", "--message", "empty"),
  });
  assert.equal(scope(dir, "ci").stdout, "run=true\n");
});

test("a push, which has no base branch, always runs", (t) => {
  assert.equal(scope(docsOnlyRepo(t), "synthetic", { base: "" }).stdout, "run=true\n");
});

test("a docs-only pull request stacked on another branch runs every job", (t) => {
  assert.deepEqual(outputs(docsOnlyRepo(t), { base: "dividimos/parent" }), {
    ci: "run=true\n",
    integration: "run=true\n",
    synthetic: "run=true\n",
    design: "run=true\n",
    webkit: "run=true\n",
  });
});

test("the script still answers when it is started through a symlink", (t) => {
  const dir = docsOnlyRepo(t);
  symlinkSync(join(ROOT, "scripts"), join(dir, "linked-scripts"));
  assert.equal(scope(dir, "ci", { script: join(dir, "linked-scripts/ci-scope.mjs") }).stdout, "run=false\n");
});

test("an unknown check and a missing base commit fail without printing an answer", (t) => {
  const dir = docsOnlyRepo(t);
  const unknown = scope(dir, "sinthetic");
  assert.equal(unknown.status, 2);
  assert.equal(unknown.stdout, "");

  execFileSync("git", ["checkout", "--quiet", "--orphan", "no-parent"], { cwd: dir });
  execFileSync("git", ["commit", "--quiet", "--message", "root"], { cwd: dir });
  const noBase = scope(dir, "ci");
  assert.notEqual(noBase.status, 0);
  assert.equal(noBase.stdout, "");
});
