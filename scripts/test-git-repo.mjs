import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/**
 * Creates a throwaway git repository that is removed when the test ends.
 *
 * @param {import("node:test").TestContext} t
 * @param {string} [script] absolute path of the checker that `run` executes
 */
export function initRepo(t, script) {
  const dir = mkdtempSync(join(tmpdir(), "migration-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (args, options = {}) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: "pipe", ...options });
  git(["init", "--quiet", "--initial-branch=main"]);
  git(["config", "user.email", "test@test.dividimos.local"]);
  git(["config", "user.name", "Test"]);
  git(["config", "maintenance.auto", "false"]);
  const rev = (ref) => git(["rev-parse", ref]).trim();
  const writeUncommitted = (path, content) => {
    mkdirSync(join(dir, dirname(path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  };
  const commitIndex = (message) => {
    git(["commit", "--quiet", "-m", message]);
    return rev("HEAD");
  };
  return {
    dir,
    git,
    rev,
    blobOf: (ref, path) => rev(`${ref}:${path}`),
    hashContent: (content) => git(["hash-object", "--stdin"], { input: content }).trim(),
    writeUncommitted,
    commit(files, message) {
      for (const [path, content] of Object.entries(files)) writeUncommitted(path, content);
      git(["add", "-A"]);
      git(["commit", "--quiet", "--allow-empty", "-m", message ?? "fixture"]);
      return rev("HEAD");
    },
    commitIndex,
    chmod(path, mode) {
      chmodSync(join(dir, path), mode);
      git(["add", "-A"]);
      return commitIndex(`chmod ${path}`);
    },
    rm(paths) {
      for (const path of paths) git(["rm", "--quiet", path]);
      return commitIndex(`remove ${paths.join(",")}`);
    },
    run(args) {
      return spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: "utf8" });
    },
  };
}
