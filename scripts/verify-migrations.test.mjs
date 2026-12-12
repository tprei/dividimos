// Tests for scripts/verify-migrations.mjs: the pure logic and the CLI
// compare and replacement-guard modes. Nothing here starts containers or
// touches the network; the fresh and replacement database builds run only
// in CI against real Supabase projects.

import { strict as assert } from "node:assert";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  compareApplicationCatalogs,
  compareReplacementEvidence,
  postgresMajor,
  readMigrationFiles,
  replacementScope,
  verifyMigrations,
} from "./verify-migrations.mjs";

const SCRIPT = join(
  dirname(fileURLToPath(import.meta.url)),
  "verify-migrations.mjs",
);

function pinnedCliVersion() {
  return JSON.parse(readFileSync(join(dirname(SCRIPT), "..", "package.json"), "utf8")).devDependencies.supabase;
}

let repoCounter = 0;

function initRepo() {
  const dir = mkdtempSync(join(tmpdir(), `verify-migrations-test-${++repoCounter}-`));
  const run = (args, options = {}) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: "pipe", ...options });
  run(["init", "--quiet", "--initial-branch=main"]);
  run(["config", "user.email", "test@test.dividimos.local"]);
  run(["config", "user.name", "Test"]);
  run(["config", "maintenance.auto", "false"]);
  return {
    dir,
    blobOf: (ref, path) => run(["rev-parse", `${ref}:${path}`]).trim(),
    commit(files, message) {
      for (const [path, content] of Object.entries(files)) {
        mkdirSync(join(dir, dirname(path)), { recursive: true });
        writeFileSync(join(dir, path), content);
      }
      run(["add", "-A"]);
      run(["commit", "--quiet", "--allow-empty", "-m", message ?? "fixture"]);
      return run(["rev-parse", "HEAD"]).trim();
    },
    commitIndex(message) {
      run(["commit", "--quiet", "-m", message]);
      return run(["rev-parse", "HEAD"]).trim();
    },
    run,
    dispose() {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

const M_A = "supabase/migrations/20260912000000_first_change.sql";
const M_B = "supabase/migrations/20260912100000_second_change.sql";
const M_C = "supabase/migrations/20260913000000_third_change.sql";
const OID_A = "a".repeat(40);
const OID_B = "b".repeat(40);
const OID_C = "c".repeat(40);

function migrationFile(version, path, blobOid, mode = "100644") {
  return { version, path, blobOid, mode };
}

const BASE_FILES = [
  migrationFile("20260912000000", M_A, OID_A),
  migrationFile("20260912100000", M_B, OID_B),
];

function catalogEntry(kind, identity, definition) {
  return { kind, identity, definition };
}

test("readMigrationFiles lists blob migrations with versions, paths, and modes", async () => {
  const repo = initRepo();
  try {
    repo.commit({
      [M_A]: "select 1;\n",
      [M_B]: "select 2;\n",
      [M_C]: "select 3;\n",
      "supabase/config.toml": 'project_id = "fixture"\n',
    }, "base");
    const gitlinkOid = "0123456789abcdef0123456789abcdef01234567";
    repo.run([
      "update-index", "--add", "--cacheinfo",
      `160000,${gitlinkOid},supabase/migrations/20260913100000_submodule`,
    ]);
    const head = repo.commitIndex("submodule entry");

    const files = await readMigrationFiles(head, { cwd: repo.dir });
    assert.deepEqual(
      files.map((file) => file.version),
      ["20260912000000", "20260912100000", "20260913000000"],
    );
    assert.deepEqual(files.map((file) => file.path), [M_A, M_B, M_C]);
    assert.deepEqual(files.map((file) => file.mode), ["100644", "100644", "100644"]);
    assert.equal(files[0].blobOid, repo.blobOf(head, M_A));
    assert.equal(files[2].blobOid, repo.blobOf(head, M_C));
    assert.ok(files.every((file) => file.mode !== "160000"));
  } finally {
    repo.dispose();
  }
});

test("replacementScope keeps an append-only pair out of the replay", () => {
  const head = [...BASE_FILES, migrationFile("20260913000000", M_C, OID_C)];
  assert.equal(replacementScope(BASE_FILES, head), "append-only");
});

test("replacementScope keeps an unchanged pair append-only", () => {
  assert.equal(replacementScope(BASE_FILES, [migrationFile("20260912000000", M_A, OID_A), migrationFile("20260912100000", M_B, OID_B)]), "append-only");
});

test("replacementScope flags a removed base migration as the replacement", () => {
  assert.equal(replacementScope(BASE_FILES, [BASE_FILES[1]]), "replacement");
});

test("replacementScope flags an edited base blob as the replacement", () => {
  const head = [migrationFile("20260912000000", M_A, "d".repeat(40)), BASE_FILES[1]];
  assert.equal(replacementScope(BASE_FILES, head), "replacement");
});

test("replacementScope flags a mode change on a base migration as the replacement", () => {
  const head = [migrationFile("20260912000000", M_A, OID_A, "100755"), BASE_FILES[1]];
  assert.equal(replacementScope(BASE_FILES, head), "replacement");
});

test("postgresMajor reads major_version from the ref's config.toml", async () => {
  const repo = initRepo();
  try {
    const withMajor = repo.commit({
      "supabase/config.toml": 'project_id = "fixture"\n[db]\nport = 54322\nmajor_version = 15\n',
    }, "config");
    assert.equal(await postgresMajor(withMajor, { cwd: repo.dir }), 15);
    const withoutMajor = repo.commit({
      "supabase/config.toml": 'project_id = "fixture"\n',
    }, "no major");
    assert.equal(await postgresMajor(withoutMajor, { cwd: repo.dir }), null);
  } finally {
    repo.dispose();
  }
});

test("postgresMajor returns null when the ref has no config.toml", async () => {
  const repo = initRepo();
  try {
    const ref = repo.commit({ "README.md": "# fixture\n" }, "empty");
    assert.equal(await postgresMajor(ref, { cwd: repo.dir }), null);
  } finally {
    repo.dispose();
  }
});

test("compareApplicationCatalogs accepts identical catalogs", () => {
  const entries = [
    catalogEntry("schema", "public", "public"),
    catalogEntry("function", "public.get_group(p_group_id uuid)", "CREATE FUNCTION public.get_group(p_group_id uuid)"),
  ];
  const expected = { postgresMajor: 15, entries };
  const actual = { postgresMajor: 15, entries: entries.map((entry) => ({ ...entry })) };
  assert.deepEqual(compareApplicationCatalogs(expected, actual), []);
});

test("compareApplicationCatalogs reports a changed function definition naming the identity", () => {
  const expected = {
    postgresMajor: 15,
    entries: [catalogEntry("function", "public.get_group(p_group_id uuid)", "definition v1")],
  };
  const actual = {
    postgresMajor: 15,
    entries: [catalogEntry("function", "public.get_group(p_group_id uuid)", "definition v2")],
  };
  const failures = compareApplicationCatalogs(expected, actual);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /public\.get_group\(p_group_id uuid\)/);
});

test("compareApplicationCatalogs reports a missing column entry", () => {
  const column = catalogEntry("column", "public.expenses.total_cents", "integer|NO|NULL");
  const failures = compareApplicationCatalogs(
    { postgresMajor: 15, entries: [column, catalogEntry("schema", "public", "public")] },
    { postgresMajor: 15, entries: [catalogEntry("schema", "public", "public")] },
  );
  assert.equal(failures.length, 1);
  assert.match(failures[0], /column/);
  assert.match(failures[0], /public\.expenses\.total_cents/);
});

test("compareApplicationCatalogs reports an extra grant entry", () => {
  const grant = catalogEntry("grant", "public.expenses.anon.SELECT", "SELECT");
  const failures = compareApplicationCatalogs(
    { postgresMajor: 15, entries: [catalogEntry("schema", "public", "public")] },
    { postgresMajor: 15, entries: [catalogEntry("schema", "public", "public"), grant] },
  );
  assert.equal(failures.length, 1);
  assert.match(failures[0], /grant/);
  assert.match(failures[0], /anon\.SELECT/);
});

test("compareApplicationCatalogs reports a postgres major mismatch", () => {
  const failures = compareApplicationCatalogs(
    { postgresMajor: 15, entries: [] },
    { postgresMajor: 16, entries: [] },
  );
  assert.equal(failures.length, 1);
  assert.match(failures[0], /postgresMajor/);
  assert.match(failures[0], /15/);
  assert.match(failures[0], /16/);
});

const REPLACEMENT_CATALOG = [
  catalogEntry("schema", "public", "public"),
  catalogEntry("column", "public.expenses.total_cents", "integer|NO|NULL"),
  catalogEntry("grant", "public.expenses.authenticated", "SELECT"),
];

const REPLACEMENT_OVERLAY = [
  catalogEntry(
    "trigger",
    "auth.users.on_auth_user_created",
    "CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user()",
  ),
  catalogEntry(
    "policy",
    "realtime.messages.group_broadcast_authz",
    "true|r|authenticated|((rec.group_id = auth.group_id()))::text|NULL",
  ),
  catalogEntry("publication", "supabase_realtime:public.groups", "member"),
  catalogEntry("extension", "pgcrypto", "extensions"),
  catalogEntry("bucket", "receipts", "false|NULL|"),
  catalogEntry("schemaAcl", "public", "{pg_database_owner=UC/pg_database_owner,public=U/pg_database_owner}"),
  catalogEntry("defaultAcl", "postgres|public", "r:authenticated,SELECT"),
];

function replacementSide({ catalog = REPLACEMENT_CATALOG, overlay = REPLACEMENT_OVERLAY, postgresMajor = 15 } = {}) {
  return {
    catalog: { postgresMajor, entries: catalog.map((entry) => ({ ...entry })) },
    overlay: overlay.map((entry) => ({ ...entry })),
  };
}

test("compareReplacementEvidence accepts equal catalogs and overlays", () => {
  assert.deepEqual(compareReplacementEvidence(replacementSide(), replacementSide()), []);
});

test("compareReplacementEvidence fails on a tampered auth trigger overlay", () => {
  const head = replacementSide({
    overlay: [
      catalogEntry(
        "trigger",
        "auth.users.on_auth_user_created",
        "CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_other_user()",
      ),
      ...REPLACEMENT_OVERLAY.slice(1),
    ],
  });
  const failures = compareReplacementEvidence(replacementSide(), head);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /trigger: definition changed auth\.users\.on_auth_user_created/);
});

test("compareReplacementEvidence fails on a tampered realtime policy permissive flag", () => {
  const head = replacementSide({
    overlay: [
      REPLACEMENT_OVERLAY[0],
      catalogEntry(
        "policy",
        "realtime.messages.group_broadcast_authz",
        "false|r|authenticated|((rec.group_id = auth.group_id()))::text|NULL",
      ),
      ...REPLACEMENT_OVERLAY.slice(2),
    ],
  });
  const failures = compareReplacementEvidence(replacementSide(), head);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /policy: definition changed realtime\.messages\.group_broadcast_authz/);
});

test("compareReplacementEvidence fails on an extra realtime publication member", () => {
  const head = replacementSide({
    overlay: [
      REPLACEMENT_OVERLAY[0],
      REPLACEMENT_OVERLAY[1],
      catalogEntry("publication", "supabase_realtime:public.expenses", "member"),
      ...REPLACEMENT_OVERLAY.slice(2),
    ],
  });
  const failures = compareReplacementEvidence(replacementSide(), head);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /publication: extra supabase_realtime:public\.expenses/);
});

test("compareReplacementEvidence fails on a missing extension overlay entry", () => {
  const head = replacementSide({
    overlay: [...REPLACEMENT_OVERLAY.slice(0, 3), ...REPLACEMENT_OVERLAY.slice(4)],
  });
  const failures = compareReplacementEvidence(replacementSide(), head);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /extension: missing pgcrypto/);
});

test("compareReplacementEvidence fails on a tampered storage bucket overlay", () => {
  const head = replacementSide({
    overlay: [
      ...REPLACEMENT_OVERLAY.slice(0, 4),
      catalogEntry("bucket", "receipts", "true|1048576|image/jpeg"),
      ...REPLACEMENT_OVERLAY.slice(5),
    ],
  });
  const failures = compareReplacementEvidence(replacementSide(), head);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /bucket: definition changed receipts/);
});

test("compareReplacementEvidence fails on a tampered schema ACL overlay", () => {
  const head = replacementSide({
    overlay: [
      ...REPLACEMENT_OVERLAY.slice(0, 5),
      catalogEntry("schemaAcl", "public", "{pg_database_owner=UC/pg_database_owner}"),
      ...REPLACEMENT_OVERLAY.slice(6),
    ],
  });
  const failures = compareReplacementEvidence(replacementSide(), head);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /schemaAcl: definition changed public/);
});

test("compareReplacementEvidence fails on a tampered default ACL overlay", () => {
  const head = replacementSide({
    overlay: [
      ...REPLACEMENT_OVERLAY.slice(0, 6),
      catalogEntry("defaultAcl", "postgres|public", "r:authenticated,SELECT;r:anon,SELECT"),
    ],
  });
  const failures = compareReplacementEvidence(replacementSide(), head);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /defaultAcl: definition changed postgres\|public/);
});

test("compareReplacementEvidence reports a missing application object", () => {
  const head = replacementSide({ catalog: [REPLACEMENT_CATALOG[0], REPLACEMENT_CATALOG[2]] });
  const failures = compareReplacementEvidence(replacementSide(), head);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /column: missing public\.expenses\.total_cents/);
});

test("compareReplacementEvidence reports an extra application object", () => {
  const head = replacementSide({
    catalog: [...REPLACEMENT_CATALOG, catalogEntry("grant", "public.expenses.anon", "SELECT")],
  });
  const failures = compareReplacementEvidence(replacementSide(), head);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /grant: extra public\.expenses\.anon/);
});

test("compareReplacementEvidence reports a postgres major drift on both compares", () => {
  const failures = compareReplacementEvidence(replacementSide(), replacementSide({ postgresMajor: 16 }));
  assert.equal(failures.length, 2);
  for (const failure of failures) {
    assert.match(failure, /postgresMajor: expected 15 actual 16/);
  }
});

test("the CLI compare mode exits 0 for identical catalogs", () => {
  const dir = mkdtempSync(join(tmpdir(), "verify-migrations-cli-"));
  try {
    const payload = {
      postgresMajor: 15,
      entries: [{ kind: "schema", identity: "public", definition: "public" }],
    };
    const expectedPath = join(dir, "expected.json");
    const actualPath = join(dir, "actual.json");
    writeFileSync(expectedPath, `${JSON.stringify(payload, null, 2)}\n`);
    writeFileSync(actualPath, `${JSON.stringify(payload, null, 2)}\n`);
    const result = spawnSync(
      process.execPath,
      [SCRIPT, "compare", "--expected", expectedPath, "--actual", actualPath],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
    assert.match(result.stdout, /OK: catalogs identical/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the CLI compare mode exits 1 and names the differing identity", () => {
  const dir = mkdtempSync(join(tmpdir(), "verify-migrations-cli-"));
  try {
    const expectedPath = join(dir, "expected.json");
    const actualPath = join(dir, "actual.json");
    writeFileSync(expectedPath, `${JSON.stringify({
      postgresMajor: 15,
      entries: [{ kind: "function", identity: "public.get_group(p_group_id uuid)", definition: "v1" }],
    }, null, 2)}\n`);
    writeFileSync(actualPath, `${JSON.stringify({
      postgresMajor: 15,
      entries: [{ kind: "function", identity: "public.get_group(p_group_id uuid)", definition: "v2" }],
    }, null, 2)}\n`);
    const result = spawnSync(
      process.execPath,
      [SCRIPT, "compare", "--expected", expectedPath, "--actual", actualPath],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 1);
    const output = `${result.stdout}${result.stderr}`;
    assert.match(output, /public\.get_group\(p_group_id uuid\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the CLI replacement mode exits 0 for an append-only head", () => {
  const repo = initRepo();
  try {
    const base = repo.commit({ [M_A]: "select 1;\n" }, "base");
    const head = repo.commit({ [M_B]: "select 2;\n" }, "appends a migration");
    const parent = mkdtempSync(join(tmpdir(), "verify-migrations-replacement-cli-"));
    const artifacts = join(parent, "artifacts");
    try {
      const result = spawnSync(
        process.execPath,
        [SCRIPT, "replacement", "--base", base, "--head", head, "--artifacts", artifacts],
        { cwd: repo.dir, encoding: "utf8" },
      );
      assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
      assert.match(result.stdout, /OK: not a replacement; head keeps every base migration file/);
      assert.equal(existsSync(artifacts), false);
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  } finally {
    repo.dispose();
  }
});

// The fake CLI shadows any real one on PATH; the host PATH stays behind it so
// git still resolves, since the verifier reads git refs before its pinned-CLI check.
test("the CLI replacement mode fails closed at the pinned CLI on a real replacement", () => {
  const repo = initRepo();
  try {
    const base = repo.commit({
      [M_A]: "select 1;\n",
      "supabase/config.toml": 'project_id = "fixture"\n[db]\nmajor_version = 15\n',
    }, "base");
    repo.run(["rm", "--quiet", M_A]);
    const head = repo.commit({ [M_B]: "select 2;\n" }, "replaces the history");
    const dir = mkdtempSync(join(tmpdir(), "verify-migrations-replacement-cli-"));
    const binDir = join(dir, "bin");
    mkdirSync(binDir, { recursive: true });
    const wrong = join(binDir, "supabase");
    writeFileSync(wrong, "#!/bin/sh\necho '1.2.3'\n");
    chmodSync(wrong, 0o755);
    try {
      const result = spawnSync(
        process.execPath,
        [
          SCRIPT,
          "replacement",
          "--base",
          base,
          "--head",
          head,
          "--artifacts",
          join(dir, "artifacts"),
        ],
        { cwd: repo.dir, env: { ...process.env, PATH: [binDir, process.env.PATH].join(delimiter) }, encoding: "utf8" },
      );
      assert.equal(result.status, 1);
      const output = `${result.stdout}${result.stderr}`;
      assert.doesNotMatch(output, /not a replacement/);
      assert.match(output, /::error::pinned supabase CLI/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } finally {
    repo.dispose();
  }
});

test("the CLI fresh mode needs no reset manifest to reach the replay stage", () => {
  const repo = initRepo();
  try {
    const base = repo.commit({
      [M_A]: "select 1;\n",
      "supabase/config.toml": 'project_id = "fixture"\n[db]\nmajor_version = 15\n',
    }, "base without a manifest");
    const head = repo.commit({ [M_B]: "select 2;\n" }, "appends a migration");
    const dir = mkdtempSync(join(tmpdir(), "verify-migrations-fresh-cli-"));
    const binDir = join(dir, "bin");
    mkdirSync(binDir, { recursive: true });
    const wrong = join(binDir, "supabase");
    writeFileSync(wrong, "#!/bin/sh\necho '1.2.3'\n");
    chmodSync(wrong, 0o755);
    try {
      const result = spawnSync(
        process.execPath,
        [
          SCRIPT,
          "fresh",
          "--base",
          base,
          "--head",
          head,
          "--artifacts",
          join(dir, "artifacts"),
        ],
        { cwd: repo.dir, env: { ...process.env, PATH: [binDir, process.env.PATH].join(delimiter) }, encoding: "utf8" },
      );
      assert.equal(result.status, 1);
      const output = `${result.stdout}${result.stderr}`;
      assert.match(output, /::error::pinned supabase CLI/);
      assert.doesNotMatch(output, /manifest/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } finally {
    repo.dispose();
  }
});

test("the CLI compare mode exits 1 when the recorded server majors differ", () => {
  const dir = mkdtempSync(join(tmpdir(), "verify-migrations-cli-"));
  try {
    const entries = [{ kind: "schema", identity: "public", definition: "public" }];
    const expectedPath = join(dir, "expected.json");
    const actualPath = join(dir, "actual.json");
    writeFileSync(expectedPath, `${JSON.stringify({ postgresMajor: 15, entries }, null, 2)}\n`);
    writeFileSync(actualPath, `${JSON.stringify({ postgresMajor: 16, entries }, null, 2)}\n`);
    const result = spawnSync(
      process.execPath,
      [SCRIPT, "compare", "--expected", expectedPath, "--actual", actualPath],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 1);
    const output = `${result.stdout}${result.stderr}`;
    assert.match(output, /::error::postgresMajor: expected 15 actual 16/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verifyMigrations replacement resolves the append-only skip without containers", async () => {
  const repo = initRepo();
  try {
    const base = repo.commit({ [M_A]: "select 1;\n" }, "base");
    const head = repo.commit({ [M_B]: "select 2;\n" }, "appends a migration");
    const parent = mkdtempSync(join(tmpdir(), "verify-migrations-replacement-"));
    const artifacts = join(parent, "artifacts");
    try {
      const result = await verifyMigrations({
        baseRef: base,
        headRef: head,
        mode: "replacement",
        artifactDirectory: artifacts,
        cwd: repo.dir,
      });
      assert.deepEqual(result, { replacementSkipped: true });
      assert.equal(existsSync(artifacts), false);
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  } finally {
    repo.dispose();
  }
});

test("verifyMigrations rejects a postgres major version change that ships migration changes", async () => {
  const repo = initRepo();
  try {
    const base = repo.commit({
      [M_A]: "select 1;\n",
      "supabase/config.toml": 'project_id = "fixture"\n[db]\nmajor_version = 15\n',
    }, "base");
    const head = repo.commit({
      [M_A]: "select 2;\n",
      "supabase/config.toml": 'project_id = "fixture"\n[db]\nmajor_version = 16\n',
    }, "bumps major and edits a migration");
    const artifacts = mkdtempSync(join(tmpdir(), "verify-migrations-artifacts-"));
    try {
      await assert.rejects(
        verifyMigrations({
          baseRef: base,
          headRef: head,
          mode: "fresh",
          artifactDirectory: artifacts,
          cwd: repo.dir,
        }),
        /major version change needs its own tested toolchain PR/,
      );
    } finally {
      rmSync(artifacts, { recursive: true, force: true });
    }
  } finally {
    repo.dispose();
  }
});

test("verifyMigrations starts the replay for a major change without migration changes", () => {
  const repo = initRepo();
  const binDir = mkdtempSync(join(tmpdir(), "verify-migrations-fake-cli-"));
  try {
    const base = repo.commit({
      [M_A]: "select 1;\n",
      "supabase/config.toml": 'project_id = "fixture"\n[db]\nmajor_version = 15\n',
    }, "base");
    const head = repo.commit({
      "supabase/config.toml": 'project_id = "fixture"\n[db]\nmajor_version = 17\n',
    }, "bumps major only");
    // The fake CLI fails `start` with a marker: reaching it proves the major
    // change passed the guard, while the refusal would never reach the CLI.
    const cli = join(binDir, "supabase");
    writeFileSync(cli, `#!/bin/sh\ncase "$1" in\n  --version) echo '${pinnedCliVersion()}' ;;\n  stop) exit 0 ;;\n  *) echo 'fake start reached' >&2; exit 1 ;;\nesac\n`);
    chmodSync(cli, 0o755);

    const result = spawnSync(
      process.execPath,
      [SCRIPT, "fresh", "--base", base, "--head", head, "--artifacts", join(binDir, "artifacts")],
      { cwd: repo.dir, env: { ...process.env, PATH: `${binDir}${delimiter}${process.env.PATH}` }, encoding: "utf8" },
    );
    const output = `${result.stdout}${result.stderr}`;
    assert.equal(result.status, 1);
    assert.match(output, /fake start reached/);
    assert.doesNotMatch(output, /major version change/);
  } finally {
    repo.dispose();
    rmSync(binDir, { recursive: true, force: true });
  }
});

test("verifyMigrations refuses to start without the pinned supabase CLI anywhere", () => {
  const dir = mkdtempSync(join(tmpdir(), "verify-migrations-cli-"));
  const pinned = pinnedCliVersion();
  try {
    // Neither PATH nor <cwd>/node_modules/.bin carries the pinned CLI, so
    // the gate must fail closed before touching git or containers. The
    // wrong-version fixture proves the version assertion itself, so the
    // plain unit job (which installs no CLI at all) still exercises the
    // failure shape hermetically.
    const binDir = join(dir, "bin");
    mkdirSync(binDir, { recursive: true });
    const wrong = join(binDir, "supabase");
    writeFileSync(wrong, "#!/bin/sh\necho '1.2.3'\n");
    chmodSync(wrong, 0o755);

    const result = spawnSync(
      process.execPath,
      [
        SCRIPT,
        "fresh",
        "--base",
        "HEAD",
        "--head",
        "HEAD",
        "--artifacts",
        join(dir, "artifacts"),
      ],
      { cwd: dir, env: { ...process.env, PATH: binDir }, encoding: "utf8" },
    );
    assert.equal(result.status, 1);
    const output = `${result.stdout}${result.stderr}`;
    assert.match(output, new RegExp(`::error::pinned supabase CLI ${pinned} required`));
    assert.match(output, /supabase on PATH printed 1\.2\.3/);
    assert.match(output, /checkout-local node_modules\/\.bin\/supabase is not runnable/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
