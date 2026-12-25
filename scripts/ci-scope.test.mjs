import { strict as assert } from "node:assert";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checksFor } from "./ci-scope.mjs";

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "ci-scope.mjs");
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

function scope(dir, check, event = "pull_request") {
  return spawnSync(process.execPath, [SCRIPT, check], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, GITHUB_EVENT_NAME: event },
  });
}

const outputs = (dir, event) => Object.fromEntries(ALL.map((check) => [check, scope(dir, check, event).stdout]));

const CASES = [
  ["README.md", []],
  [".github/readme/telas/pix-dark.webp", []],
  ["agent-guidance/VISUAL_CHANGES.md", []],
  ["formal/WriteProtocol.tla", []],
  [".github/workflows/explorer.yml", []],
  ["TESTING.md", ["ci"]],
  ["eslint-rules/dividimos.mjs", ["ci"]],
  ["scripts/check-migration-safety.mjs", ["ci"]],
  ["android/app/build.gradle", ["ci"]],
  ["src/ledger/domain/fold.test.ts", ["ci"]],
  ["e2e/feature-map.test.ts", ["ci"]],
  [".github/workflows/design.yml", ["design"]],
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

test("a docs-only pull request skips every job, whatever landed on main meanwhile", (t) => {
  const dir = pullRequestRepo(t, {
    base: { "README.md": "old\n" },
    pr: ({ git, write }) => {
      write({ "README.md": "new\n" });
      git("commit", "--quiet", "--all", "--message", "docs");
    },
  });
  assert.deepEqual(outputs(dir), {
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

test("a push to main always runs", (t) => {
  const dir = pullRequestRepo(t, {
    base: { "README.md": "old\n" },
    pr: ({ git, write }) => {
      write({ "README.md": "new\n" });
      git("commit", "--quiet", "--all", "--message", "docs");
    },
  });
  assert.equal(scope(dir, "synthetic", "push").stdout, "run=true\n");
});

test("an unknown check and a missing base commit fail without printing an answer", (t) => {
  const dir = pullRequestRepo(t, {
    base: { "README.md": "old\n" },
    pr: ({ git, write }) => {
      write({ "README.md": "new\n" });
      git("commit", "--quiet", "--all", "--message", "docs");
    },
  });
  const unknown = scope(dir, "sinthetic");
  assert.equal(unknown.status, 2);
  assert.equal(unknown.stdout, "");

  execFileSync("git", ["checkout", "--quiet", "--orphan", "no-parent"], { cwd: dir });
  execFileSync("git", ["commit", "--quiet", "--message", "root"], { cwd: dir });
  const noBase = scope(dir, "ci");
  assert.notEqual(noBase.status, 0);
  assert.equal(noBase.stdout, "");
});
