#!/usr/bin/env node
// Evidence gate for database migrations.
//
//   node scripts/verify-migrations.mjs fresh   --base <ref> --head <ref> --artifacts <dir> [--keep]
//   node scripts/verify-migrations.mjs replacement --base <ref> --head <ref> --artifacts <dir> [--keep]
//   node scripts/verify-migrations.mjs compare --expected <catalog.json> --actual <catalog.json>
//
// `fresh` replays HEAD's migration files into a temporary local Supabase
// project and records the application catalog. `compare` diffs two catalog
// artifacts. Failures print `::error::<reason>` lines and exit 1.
//
// `replacement` is evidence, never authorization: when head keeps every base
// migration file it prints "not a replacement" and exits 0; otherwise it
// replays the BASE and HEAD migration chains INDEPENDENTLY in throwaway
// projects and requires complete application-catalog and managed-overlay
// equality. The reviewed reset pin is
// owned by scripts/check-migration-history.mjs, which reads it only from
// immutable trusted main, so a replacement PR cannot authorize itself.
//
// Every subprocess runs through execFile with argument arrays; refs, paths,
// URLs, and credentials never pass through a shell.

import { execFile } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import pg from "pg";

const execFileP = promisify(execFile);

/** @typedef {{version: string, path: string, blobOid: string, mode: string}} MigrationFile */
/** @typedef {"schema"|"type"|"relation"|"column"|"constraint"|"index"|"function"|"trigger"|"policy"|"grant"|"defaultAcl"|"extension"|"publication"|"bucket"|"schemaAcl"} CatalogKind */
/** @typedef {{kind: CatalogKind, identity: string, definition: string}} CatalogEntry */
/** @typedef {{postgresMajor: number, entries: CatalogEntry[]}} ApplicationCatalog */
/** @typedef {"fresh"|"replacement"} VerificationMode */
/** @typedef {{baseRef: string, headRef: string, mode: VerificationMode, artifactDirectory: string, keep?: boolean, cwd?: string}} VerificationOptions */

const MIGRATIONS_DIR = "supabase/migrations";
const CONFIG_PATH = "supabase/config.toml";
const APPLICATION_SCHEMAS = ["public", "guest_credentials"];
const OBSERVED_GRANTEES = ["anon", "authenticated", "PUBLIC", "service_role"];

const START_ARGS = ["start", "-x", "vector,imgproxy,logflare,edge-runtime"];


const SCRIPT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const EXEC_FILE_OPTIONS = { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 };

async function run(executable, args, options = {}) {
  return execFileP(executable, args, { ...EXEC_FILE_OPTIONS, ...options });
}
async function hasGitMetadata(cwd) {
  try {
    await access(join(cwd, ".git"));
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

async function gitOut(args, cwd) {
  const { stdout } = await run("git", args, { cwd });
  return stdout;
}

/**
 * Reads the pinned Supabase CLI version from package.json devDependencies,
 * the single pin source shared with supabase/setup-cli in CI and
 * scripts/dev-setup.sh.
 *
 * @returns {Promise<string>} the pinned exact semver, e.g. "2.122.1"
 */
async function pinnedSupabaseCliVersion() {
  let pkg;
  try {
    pkg = JSON.parse(await readFile(join(SCRIPT_ROOT, "package.json"), "utf8"));
  } catch (error) {
    throw new Error(`cannot read package.json for the pinned supabase CLI: ${error.message}`);
  }
  const pinned = pkg.devDependencies?.supabase;
  if (typeof pinned !== "string" || !/^\d+\.\d+\.\d+$/.test(pinned)) {
    throw new Error(
      `package.json devDependencies.supabase must pin an exact version, found ${pinned ?? "nothing"}`,
    );
  }
  return pinned;
}

/**
 * Resolves the repo-pinned Supabase CLI and refuses to run on any other
 * version: project layout and flag behavior drift between CLI releases.
 * CI installs the pinned release on PATH via supabase/setup-cli and
 * `npm ci --ignore-scripts` may not install the devDependency executable,
 * so PATH wins when it carries the pin; the checkout-local binary is only
 * a fallback.
 *
 * @returns {Promise<string>} executable that prints the pinned version
 */
async function pinnedSupabaseCli() {
  const pinned = await pinnedSupabaseCliVersion();
  const candidates = [
    ["supabase on PATH", "supabase"],
    [
      "checkout-local node_modules/.bin/supabase",
      join(process.cwd(), "node_modules", ".bin", "supabase"),
    ],
  ];
  const attempts = [];
  for (const [label, bin] of candidates) {
    let printed = null;
    try {
      const { stdout } = await run(bin, ["--version"]);
      printed =
        stdout
          .split("\n")
          .map((line) => line.trim().replace(/^v/, ""))
          .find((line) => /^\d+\.\d+\.\d+$/.test(line)) ?? null;
    } catch {
      printed = null;
    }
    if (printed === pinned) return bin;
    attempts.push(`${label} ${printed === null ? "is not runnable" : `printed ${printed}`}`);
  }
  throw new Error(`pinned supabase CLI ${pinned} required; ${attempts.join("; ")}`);
}

/**
 * Lists the migration files recorded in a git ref's tree.
 *
 * @param {string} ref
 * @param {{cwd?: string}} [options] cwd defaults to the process working directory
 * @returns {Promise<MigrationFile[]>} sorted by version
 */
export async function readMigrationFiles(ref, options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const listing = await gitOut(["ls-tree", "-r", ref, "--", MIGRATIONS_DIR], cwd);
  const files = [];
  for (const line of listing.split("\n")) {
    if (line === "") continue;
    const match = /^(\d{6})\s+(\w+)\s+([0-9a-f]{40})\t(.+)$/u.exec(line);
    if (!match) throw new Error(`unparseable git ls-tree output line: ${line}`);
    const [, mode, objectType, blobOid, path] = match;
    // Submodule entries (mode 160000, type "commit") are not files the
    // database could ever replay.
    if (objectType !== "blob") continue;
    files.push({ version: basename(path).slice(0, 14), path, blobOid, mode });
  }
  return files.sort(
    (a, b) => compareStrings(a.version, b.version) || compareStrings(a.path, b.path),
  );
}

function compareStrings(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Decides whether a base/head pair is a replacement at all: the deployed
 * database replays files by filename, so a head that keeps every base
 * migration file (same blob and mode) is an append-only extension that the
 * history gate already covers, whatever new files it adds.
 *
 * @param {MigrationFile[]} baseFiles
 * @param {MigrationFile[]} headFiles
 * @returns {"append-only"|"replacement"} "append-only" when every base file survives
 */
export function replacementScope(baseFiles, headFiles) {
  const headByPath = new Map(headFiles.map((file) => [file.path, file]));
  const kept = baseFiles.every(
    (file) =>
      headByPath.get(file.path)?.blobOid === file.blobOid &&
      headByPath.get(file.path)?.mode === file.mode,
  );
  return kept ? "append-only" : "replacement";
}

/**
 * Reads the configured postgres major version from a ref's config.toml.
 *
 * @param {string} ref
 * @param {{cwd?: string}} [options] cwd defaults to the process working directory
 * @returns {Promise<number|null>} null when the file or the key is absent
 */
export async function postgresMajor(ref, options = {}) {
  const cwd = options.cwd ?? process.cwd();
  let config;
  try {
    config = await gitOut(["cat-file", "blob", `${ref}:${CONFIG_PATH}`], cwd);
  } catch {
    return null;
  }
  const match = /^\s*major_version\s*=\s*(\d+)\s*$/mu.exec(config);
  return match ? Number(match[1]) : null;
}

function catalogEntry(kind, identity, definition) {
  return { kind, identity, definition: definition.trim() };
}

function sortCatalogEntries(entries) {
  return entries.sort(
    (a, b) => compareStrings(a.kind, b.kind) || compareStrings(a.identity, b.identity),
  );
}

/**
 * Reads the PostgreSQL major version the connected server actually runs.
 *
 * @param {pg.Client} client connected pg client
 * @returns {Promise<number>} e.g. 15 for server_version_num 150001
 */
async function serverMajor(client) {
  const { rows } = await client.query(
    "select current_setting('server_version_num')::int as version_num",
  );
  return Math.trunc(rows[0].version_num / 10000);
}

/**
 * Captures every application object in the `public` and `guest_credentials`
 * schemas of a live database as a comparable catalog. Definitions carry
 * ownership, security attributes, and ACLs so that privileges cannot
 * silently shift.
 *
 * @param {pg.Client} client connected pg client
 * @returns {Promise<ApplicationCatalog>}
 */
export async function captureApplicationCatalog(client) {
  const schemas = APPLICATION_SCHEMAS;
  const entries = [];

  const schemasResult = await client.query(
    "select nspname from pg_namespace where nspname = any($1)",
    [schemas],
  );
  for (const row of schemasResult.rows) {
    entries.push(catalogEntry("schema", row.nspname, row.nspname));
  }

  const typesResult = await client.query(
    `select n.nspname as schema_name, t.typname as type_name,
            (select string_agg(e.enumlabel, ',' order by e.enumsortorder)
               from pg_enum e where e.enumtypid = t.oid) as labels
       from pg_type t
       join pg_namespace n on n.oid = t.typnamespace
      where n.nspname = any($1) and t.typtype = 'e'`,
    [schemas],
  );
  for (const row of typesResult.rows) {
    entries.push(catalogEntry("type", `${row.schema_name}.${row.type_name}`, row.labels));
  }

  const relationsResult = await client.query(
    `select n.nspname as schema_name, r.relname as relname, r.relkind,
            r.relrowsecurity, r.relforcerowsecurity,
            pg_get_viewdef(r.oid, true) as viewdef
       from pg_class r
       join pg_namespace n on n.oid = r.relnamespace
      where n.nspname = any($1) and r.relkind in ('r', 'v', 'S')`,
    [schemas],
  );
  for (const row of relationsResult.rows) {
    const parts = [row.relkind];
    if (row.relkind === "v") parts.push(row.viewdef);
    parts.push(String(row.relrowsecurity), String(row.relforcerowsecurity));
    entries.push(
      catalogEntry("relation", `${row.schema_name}.${row.relname}`, parts.join("|")),
    );
  }

  const columnsResult = await client.query(
    `select table_schema, table_name, column_name, data_type, is_nullable, column_default
       from information_schema.columns
      where table_schema = any($1)`,
    [schemas],
  );
  for (const row of columnsResult.rows) {
    entries.push(
      catalogEntry(
        "column",
        `${row.table_schema}.${row.table_name}.${row.column_name}`,
        `${row.data_type}|${row.is_nullable}|${row.column_default === null ? "NULL" : row.column_default}`,
      ),
    );
  }

  const constraintsResult = await client.query(
    `select n.nspname as schema_name, c.relname as table_name, k.conname,
            pg_get_constraintdef(k.oid) as constraintdef
       from pg_constraint k
       join pg_class c on c.oid = k.conrelid
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = any($1)`,
    [schemas],
  );
  for (const row of constraintsResult.rows) {
    entries.push(
      catalogEntry(
        "constraint",
        `${row.schema_name}.${row.table_name}.${row.conname}`,
        row.constraintdef,
      ),
    );
  }

  const indexesResult = await client.query(
    `select schemaname, tablename, indexname, indexdef
       from pg_indexes
      where schemaname = any($1)`,
    [schemas],
  );
  for (const row of indexesResult.rows) {
    entries.push(
      catalogEntry(
        "index",
        `${row.schemaname}.${row.tablename}.${row.indexname}`,
        row.indexdef,
      ),
    );
  }

  const functionsResult = await client.query(
    `select n.nspname as schema_name, p.proname as function_name,
            pg_get_function_identity_arguments(p.oid) as identity_arguments,
            pg_get_functiondef(p.oid) as functiondef,
            p.prosecdef, p.proconfig, p.proacl::text as proacl,
            pg_get_userbyid(p.proowner) as owner
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = any($1)`,
    [schemas],
  );
  for (const row of functionsResult.rows) {
    const proconfig =
      row.proconfig === null ? "NULL" : [...row.proconfig].sort(compareStrings).join(",");
    entries.push(
      catalogEntry(
        "function",
        `${row.schema_name}.${row.function_name}(${row.identity_arguments})`,
        `${row.functiondef}|prosecdef=${row.prosecdef}|proconfig=${proconfig}|proacl=${row.proacl ?? "NULL"}|owner=${row.owner}`,
      ),
    );
  }

  const triggersResult = await client.query(
    `select n.nspname as schema_name, c.relname as table_name, t.tgname,
            pg_get_triggerdef(t.oid) as triggerdef
       from pg_trigger t
       join pg_class c on c.oid = t.tgrelid
       join pg_namespace n on n.oid = c.relnamespace
      where not t.tgisinternal and n.nspname = any($1)`,
    [schemas],
  );
  for (const row of triggersResult.rows) {
    entries.push(
      catalogEntry(
        "trigger",
        `${row.schema_name}.${row.table_name}.${row.tgname}`,
        row.triggerdef,
      ),
    );
  }

  const policiesResult = await client.query(
    `select schemaname, tablename, policyname, cmd, roles, qual, with_check
       from pg_policies
      where schemaname = any($1)`,
    [schemas],
  );
  for (const row of policiesResult.rows) {
    entries.push(
      catalogEntry(
        "policy",
        `${row.schemaname}.${row.tablename}.${row.policyname}`,
        `${row.cmd}|${[...row.roles].sort(compareStrings).join(",")}|${row.qual ?? "NULL"}|${row.with_check ?? "NULL"}`,
      ),
    );
  }

  // Effective privileges, not role_table_grants: grants through inherited
  // roles or at column level are invisible in information_schema.
  const grantsResult = await client.query(
    `select n.nspname as schema_name,
            c.relname as object_name,
            r.rolname as grantee,
            (select array_to_string(array_agg(p order by p), ',')
               from unnest(array[
                 case when has_table_privilege(r.oid, c.oid, 'SELECT') then 'SELECT' end,
                 case when has_table_privilege(r.oid, c.oid, 'INSERT') then 'INSERT' end,
                 case when has_table_privilege(r.oid, c.oid, 'UPDATE') then 'UPDATE' end,
                 case when has_table_privilege(r.oid, c.oid, 'DELETE') then 'DELETE' end,
                 case when has_any_column_privilege(r.oid, c.oid, 'SELECT')
                       or has_any_column_privilege(r.oid, c.oid, 'INSERT')
                       or has_any_column_privilege(r.oid, c.oid, 'UPDATE')
                      then 'COLUMN' end
               ]) as p where p is not null) as privileges
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       cross join pg_roles r
      where n.nspname = any($1::text[])
        and c.relkind in ('r', 'v')
        and r.rolname = any($2::text[])
        and (has_table_privilege(r.oid, c.oid, 'SELECT')
             or has_table_privilege(r.oid, c.oid, 'INSERT')
             or has_table_privilege(r.oid, c.oid, 'UPDATE')
             or has_table_privilege(r.oid, c.oid, 'DELETE')
             or has_any_column_privilege(r.oid, c.oid, 'SELECT')
             or has_any_column_privilege(r.oid, c.oid, 'INSERT')
             or has_any_column_privilege(r.oid, c.oid, 'UPDATE'))
      order by 1, 2, 3`,
    [schemas, OBSERVED_GRANTEES],
  );
  for (const row of grantsResult.rows) {
    entries.push(
      catalogEntry(
        "grant",
        `${row.schema_name}.${row.object_name}.${row.grantee}`,
        row.privileges,
      ),
    );
  }
  const sequenceGrantsResult = await client.query(
    `select n.nspname as schema_name,
            c.relname as object_name,
            r.rolname as grantee,
            (select array_to_string(array_agg(p order by p), ',')
               from unnest(array[
                 case when has_sequence_privilege(r.oid, c.oid, 'SELECT') then 'SELECT' end,
                 case when has_sequence_privilege(r.oid, c.oid, 'USAGE') then 'USAGE' end,
                 case when has_sequence_privilege(r.oid, c.oid, 'UPDATE') then 'UPDATE' end
               ]) as p where p is not null) as privileges
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       cross join pg_roles r
      where n.nspname = any($1::text[])
        and c.relkind = 'S'
        and r.rolname = any($2::text[])
        and (has_sequence_privilege(r.oid, c.oid, 'SELECT')
             or has_sequence_privilege(r.oid, c.oid, 'USAGE')
             or has_sequence_privilege(r.oid, c.oid, 'UPDATE'))
      order by 1, 2, 3`,
    [schemas, OBSERVED_GRANTEES],
  );
  for (const row of sequenceGrantsResult.rows) {
    entries.push(
      catalogEntry(
        "grant",
        `${row.schema_name}.${row.object_name}.${row.grantee}`,
        row.privileges,
      ),
    );
  }

  const defaultAclsResult = await client.query(
    `select pg_get_userbyid(d.defaclrole) as role_name,
            n.nspname as schema_name, d.defaclobjtype as defacltype,
            case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end as grantee,
            a.privilege_type
       from pg_default_acl d
       left join pg_namespace n on n.oid = d.defaclnamespace
       cross join lateral aclexplode(d.defaclacl) as a
      where n.nspname is null or n.nspname = any($1)`,
    [schemas],
  );
  entries.push(...defaultAclEntries(defaultAclsResult.rows));

  return { postgresMajor: await serverMajor(client), entries: sortCatalogEntries(entries) };
}

// A default ACL row is identified by role and namespace, but several rows
// can share that identity (one per object type), so the definition folds
// every row's exploded privileges behind one identity. The application
// catalog and the managed overlay fold through this one helper.
function defaultAclEntries(rows) {
  const folded = new Map();
  for (const row of rows) {
    const identity = `${row.role_name}|${row.schema_name ?? "NULL"}`;
    const parts = folded.get(identity) ?? [];
    parts.push(`${row.defacltype}:${row.grantee},${row.privilege_type}`);
    folded.set(identity, parts);
  }
  return [...folded.keys()]
    .sort(compareStrings)
    .map((identity) =>
      catalogEntry("defaultAcl", identity, folded.get(identity).sort(compareStrings).join(";")),
    );
}

/**
 * Captures the platform-managed overlay a migration replay cannot be trusted
 * to own alone: the auth hook trigger, the realtime authorization policies,
 * the realtime publication membership, installed extensions, storage buckets,
 * and the schema and default ACLs of the application schemas. Replacement
 * evidence compares this overlay between two independent replays, so a
 * platform difference the migration files cannot carry still fails.
 *
 * @param {pg.Client} client connected pg client
 * @returns {Promise<CatalogEntry[]>}
 */
export async function captureManagedOverlay(client) {
  const entries = [];

  const triggersResult = await client.query(
    `select t.tgname, pg_get_triggerdef(t.oid) as triggerdef
       from pg_trigger t
       join pg_class c on c.oid = t.tgrelid
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'auth' and c.relname = 'users' and not t.tgisinternal
      order by t.tgname`,
  );
  for (const row of triggersResult.rows) {
    entries.push(catalogEntry("trigger", `auth.users.${row.tgname}`, row.triggerdef));
  }

  const policiesResult = await client.query(
    `select p.polname, p.polpermissive, p.polcmd,
            coalesce((select string_agg(case when r.oid = 0 then 'PUBLIC' else r.rolname end, ',' order by r.rolname)
                       from pg_roles r where r.oid = any(p.polroles)), 'PUBLIC') as roles,
            pg_get_expr(p.polqual, p.polrelid) as qual,
            pg_get_expr(p.polwithcheck, p.polrelid) as with_check
       from pg_policy p
       join pg_class c on c.oid = p.polrelid
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'realtime' and c.relname = 'messages'
      order by p.polname`,
  );
  for (const row of policiesResult.rows) {
    entries.push(
      catalogEntry(
        "policy",
        `realtime.messages.${row.polname}`,
        `${row.polpermissive}|${row.polcmd}|${row.roles}|${row.qual ?? "NULL"}|${row.with_check ?? "NULL"}`,
      ),
    );
  }

  const publicationResult = await client.query(
    `select n.nspname as schema_name, c.relname as table_name
       from pg_publication_rel pr
       join pg_publication pub on pub.oid = pr.prpubid
       join pg_class c on c.oid = pr.prrelid
       join pg_namespace n on n.oid = c.relnamespace
      where pub.pubname = 'supabase_realtime'
      order by n.nspname, c.relname`,
  );
  for (const row of publicationResult.rows) {
    entries.push(
      catalogEntry("publication", `supabase_realtime:${row.schema_name}.${row.table_name}`, "member"),
    );
  }

  const extensionsResult = await client.query(
    `select e.extname, n.nspname as schema_name
       from pg_extension e
       join pg_namespace n on n.oid = e.extnamespace
      order by e.extname`,
  );
  for (const row of extensionsResult.rows) {
    entries.push(catalogEntry("extension", row.extname, row.schema_name));
  }

  const bucketsResult = await client.query(
    `select b.id, b.public, b.file_size_limit::text as file_size_limit,
            coalesce(array_to_string(b.allowed_mime_types, ','), '') as mimes
       from storage.buckets b
      order by b.id`,
  );
  for (const row of bucketsResult.rows) {
    entries.push(
      catalogEntry("bucket", row.id, `${row.public}|${row.file_size_limit ?? "NULL"}|${row.mimes}`),
    );
  }

  const schemaAclsResult = await client.query(
    `select nspname, coalesce(array_to_string(nspacl, ','), 'NULL') as acl
       from pg_namespace
      where nspname = any($1)
      order by nspname`,
    [APPLICATION_SCHEMAS],
  );
  for (const row of schemaAclsResult.rows) {
    entries.push(catalogEntry("schemaAcl", row.nspname, row.acl));
  }

  const defaultAclsResult = await client.query(
    `select pg_get_userbyid(d.defaclrole) as role_name,
            n.nspname as schema_name, d.defaclobjtype as defacltype,
            case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end as grantee,
            a.privilege_type
       from pg_default_acl d
       join pg_namespace n on n.oid = d.defaclnamespace
      cross join lateral aclexplode(d.defaclacl) as a
      where n.nspname = any($1)`,
    [APPLICATION_SCHEMAS],
  );
  entries.push(...defaultAclEntries(defaultAclsResult.rows));

  return sortCatalogEntries(entries);
}

/**
 * @param {ApplicationCatalog} expected
 * @param {ApplicationCatalog} actual
 * @returns {string[]} one message per difference, empty when identical
 */
export function compareApplicationCatalogs(expected, actual) {
  const failures = [];
  if (expected.postgresMajor !== actual.postgresMajor) {
    failures.push(
      `postgresMajor: expected ${expected.postgresMajor} actual ${actual.postgresMajor}`,
    );
  }
  const keyOf = (entry) => `${entry.kind}\u0000${entry.identity}`;
  const actualByKey = new Map(actual.entries.map((entry) => [keyOf(entry), entry]));
  const expectedByKey = new Map(expected.entries.map((entry) => [keyOf(entry), entry]));
  for (const [key, entry] of expectedByKey) {
    const found = actualByKey.get(key);
    if (!found) failures.push(`${entry.kind}: missing ${entry.identity}`);
    else if (found.definition !== entry.definition) {
      failures.push(`${entry.kind}: definition changed ${entry.identity}`);
    }
  }
  for (const [key, entry] of actualByKey) {
    if (!expectedByKey.has(key)) failures.push(`${entry.kind}: extra ${entry.identity}`);
  }
  return failures.sort(compareStrings);
}

/**
 * Full replacement parity verdict for one independently replayed base side
 * against one independently replayed head side: the application catalogs
 * must be completely equal, and so must the platform-managed overlays: a
 * replacement head redefines the whole history, so any difference is drift.
 *
 * @param {{catalog: ApplicationCatalog, overlay: CatalogEntry[]}} base
 * @param {{catalog: ApplicationCatalog, overlay: CatalogEntry[]}} head
 * @returns {string[]} one message per failure, empty on parity
 */
export function compareReplacementEvidence(base, head) {
  return [
    ...compareApplicationCatalogs(base.catalog, head.catalog),
    ...compareApplicationCatalogs(
      { postgresMajor: base.catalog.postgresMajor, entries: base.overlay },
      { postgresMajor: head.catalog.postgresMajor, entries: head.overlay },
    ),
  ].sort(compareStrings);
}

function isolateProjectConfig(config, projectId) {
  const projectIdLine = /^project_id[ \t]*=[ \t]*"[^"\r\n]*"[ \t]*$/m;
  const replacement = `project_id = "${projectId}"`;
  if (projectIdLine.test(config)) return config.replace(projectIdLine, replacement);
  return `${replacement}\n${config}`;
}

/**
 * Builds one replacement side on its own: full replay of that ref's chain in
 * a throwaway project, then the application catalog and the managed overlay.
 * A side built without --keep is stopped and deleted before the next side
 * starts, so the two replays never share a server, a port, or a database,
 * and neither ever touches a project the caller did not create here.
 */
async function buildReplacementSide(bin, { ref, files, role, expectedMajor, keep, artifactDirectory, cwd }) {
  const config = await gitOut(["cat-file", "blob", `${ref}:${CONFIG_PATH}`], cwd);
  const projectDir = await mkdtemp(join(tmpdir(), `verify-migrations-replacement-${role}-`));
  try {
    const migrationsDir = join(projectDir, "supabase", "migrations");
    await mkdir(migrationsDir, { recursive: true });
    await writeFile(
      join(projectDir, "supabase", "config.toml"),
      isolateProjectConfig(config, `verify-replacement-${role}-${basename(projectDir).slice(-6)}`),
    );
    await writeMigrationBlobs(ref, files, migrationsDir, cwd);
    await startProject(bin, projectDir);
    const env = await readProjectEnv(bin, projectDir);
    const database = new pg.Client({ connectionString: env.db_url });
    await database.connect();
    try {
      if (expectedMajor !== null) {
        const actualServerMajor = await serverMajor(database);
        if (actualServerMajor !== expectedMajor) {
          throw new Error(
            `the replacement ${role} server runs PostgreSQL ${actualServerMajor} but the ref declares ${expectedMajor}; a major version change needs its own tested toolchain PR`,
          );
        }
      }
      return {
        catalog: await captureApplicationCatalog(database),
        overlay: await captureManagedOverlay(database),
      };
    } finally {
      await database.end();
    }
  } finally {
    if (keep) {
      await writeFile(join(artifactDirectory, `project-dir-replacement-${role}.txt`), `${projectDir}\n`);
    } else {
      await run(bin, ["stop", "--no-backup"], { cwd: projectDir }).catch((error) => {
        console.error(`verify-migrations: supabase stop failed: ${error.message}`);
      });
      await rm(projectDir, { recursive: true, force: true });
    }
  }
}

/**
 * Runs the replacement evidence end to end and writes per-side catalog and
 * overlay artifacts.
 */
async function runReplacementVerification({ bin, baseRef, headRef, baseFiles, headFiles, baseMajor, headMajor, artifactDirectory, keep, cwd }) {
  const base = await buildReplacementSide(bin, {
    ref: baseRef, files: baseFiles, role: "base", expectedMajor: baseMajor, keep: false, artifactDirectory, cwd,
  });
  const head = await buildReplacementSide(bin, {
    ref: headRef, files: headFiles, role: "head", expectedMajor: headMajor, keep, artifactDirectory, cwd,
  });
  for (const [role, side] of [["base", base], ["head", head]]) {
    await writeFile(
      join(artifactDirectory, `catalog-replacement-${role}.json`),
      `${JSON.stringify({ postgresMajor: side.catalog.postgresMajor, entries: side.catalog.entries }, null, 2)}\n`,
    );
    await writeFile(
      join(artifactDirectory, `overlay-replacement-${role}.json`),
      `${JSON.stringify({ postgresMajor: side.catalog.postgresMajor, entries: side.overlay }, null, 2)}\n`,
    );
  }
  const failures = compareReplacementEvidence(base, head);
  if (failures.length > 0) throw new Error(failures.join("\n"));
  return { ...head.catalog, overlay: head.overlay };
}

async function startProject(bin, projectDir) {
  try {
    await run(bin, START_ARGS, { cwd: projectDir });
  } catch (first) {
    await run(bin, ["stop", "--no-backup"], { cwd: projectDir }).catch(() => {});
    try {
      await run(bin, START_ARGS, { cwd: projectDir });
    } catch (second) {
      throw new Error(
        `supabase start failed twice\nfirst attempt:\n${first.stdout ?? ""}${first.stderr ?? ""}\nsecond attempt:\n${second.stdout ?? ""}${second.stderr ?? ""}`,
      );
    }
  }
}

async function readProjectEnv(bin, projectDir) {
  const { stdout } = await run(bin, ["status", "--output", "json"], { cwd: projectDir });
  const status = JSON.parse(stdout);
  const mapping = {
    api_url: "API_URL",
    anon_key: "ANON_KEY",
    service_role_key: "SERVICE_ROLE_KEY",
    db_url: "DB_URL",
  };
  const env = {};
  const missing = [];
  for (const [key, source] of Object.entries(mapping)) {
    if (typeof status[source] !== "string" || status[source] === "") missing.push(source);
    else env[key] = status[source];
  }
  if (missing.length > 0) {
    throw new Error(`supabase status output is missing ${missing.join(", ")}`);
  }
  return env;
}

async function writeMigrationBlobs(gitRef, files, migrationsDir, cwd) {
  for (const file of files) {
    const blob = await gitOut(["cat-file", "blob", `${gitRef}:${file.path}`], cwd);
    await writeFile(join(migrationsDir, basename(file.path)), blob);
  }
}

/**
 * Runs one full verification mode and writes the artifacts.
 *
 * @param {VerificationOptions} options
 *   cwd scopes git operations and defaults to the process working directory
 * @returns {Promise<ApplicationCatalog & {overlay?: CatalogEntry[], replacementSkipped?: boolean}>}
 *   replacementSkipped marks the append-only pair that never replays
 * @throws {Error} with every accumulated failure message
 */
export async function verifyMigrations(options) {
  const { baseRef, headRef, mode, artifactDirectory, keep = false } = options;
  const cwd = options.cwd ?? process.cwd();
  if (mode !== "fresh" && mode !== "replacement") {
    throw new Error(`unknown mode: ${String(mode)}`);
  }
  if (!baseRef) throw new Error("a --base revision is required");
  if (!headRef) throw new Error("a --head revision is required");
  if (!artifactDirectory) throw new Error("an --artifacts directory is required");

  let bin;
  if (!(await hasGitMetadata(cwd))) {
    bin = await pinnedSupabaseCli();
  }

  const baseFiles = await readMigrationFiles(baseRef, { cwd });
  const headFiles = await readMigrationFiles(headRef, { cwd });
  const baseMajor = await postgresMajor(baseRef, { cwd });
  const headMajor = await postgresMajor(headRef, { cwd });
  if (baseMajor !== null && headMajor !== null && baseMajor !== headMajor) {
    const migrationChanges = await gitOut(["diff", "--name-only", baseRef, headRef, "--", MIGRATIONS_DIR], cwd);
    if (migrationChanges !== "") {
      throw new Error(
        `a major version change needs its own tested toolchain PR with no migration changes: ${baseRef} has major_version ${baseMajor}, ${headRef} has ${headMajor}`,
      );
    }
  }
  // `fresh` and `replacement` are evidence only: the append-only rules and
  // the reset pin belong to scripts/check-migration-history.mjs, which reads
  // them only from trusted main.
  if (mode === "replacement" && replacementScope(baseFiles, headFiles) === "append-only") {
    return { replacementSkipped: true };
  }
  bin = await pinnedSupabaseCli();

  if (mode === "replacement") {
    await mkdir(artifactDirectory, { recursive: true });
    return runReplacementVerification({
      bin, baseRef, headRef, baseFiles, headFiles, baseMajor, headMajor,
      artifactDirectory, keep, cwd,
    });
  }

  const config = await gitOut(["cat-file", "blob", `${headRef}:${CONFIG_PATH}`], cwd);
  await mkdir(artifactDirectory, { recursive: true });

  const projectDir = await mkdtemp(join(tmpdir(), "verify-migrations-"));
  try {
    // The temp project carries only config.toml and the migration files; the gate
    // replays the frozen migration history.
    const migrationsDir = join(projectDir, "supabase", "migrations");
    await mkdir(migrationsDir, { recursive: true });
    await writeFile(
      join(projectDir, "supabase", "config.toml"),
      isolateProjectConfig(config, `verify-fresh-${basename(projectDir).slice(-6)}`),
    );
    await writeMigrationBlobs(headRef, headFiles, migrationsDir, cwd);

    await startProject(bin, projectDir);
    const env = await readProjectEnv(bin, projectDir);
    await writeFile(join(artifactDirectory, "env.json"), `${JSON.stringify(env, null, 2)}\n`);

    const database = new pg.Client({ connectionString: env.db_url });
    await database.connect();
    try {
      const actualServerMajor = await serverMajor(database);
      if (headMajor !== null && actualServerMajor !== headMajor) {
        throw new Error(
          `the replayed server runs PostgreSQL ${actualServerMajor} but the head declares ${headMajor}; a major version change needs its own tested toolchain PR`,
        );
      }
      const catalog = await captureApplicationCatalog(database);
      const overlay = await captureManagedOverlay(database);
      // Artifact contract: the catalog keeps the major the live server
      // reported (never the configured one), so compare catches a stack
      // replayed on the wrong PostgreSQL release.
      await writeFile(
        join(artifactDirectory, "catalog.json"),
        `${JSON.stringify({ postgresMajor: catalog.postgresMajor, entries: catalog.entries }, null, 2)}\n`,
      );
      await writeFile(
        join(artifactDirectory, "overlay.json"),
        `${JSON.stringify({ postgresMajor: catalog.postgresMajor, entries: overlay }, null, 2)}\n`,
      );
      return catalog;
    } finally {
      await database.end();
    }
  } finally {
    if (keep) {
      await writeFile(join(artifactDirectory, "project-dir.txt"), `${projectDir}\n`);
    } else {
      // Cleanup is best-effort: a failed stop must never mask the primary
      // failure with a cleanup error.
      await run(bin, ["stop", "--no-backup"], { cwd: projectDir }).catch((error) => {
        console.error(`verify-migrations: supabase stop failed: ${error.message}`);
      });
      await rm(projectDir, { recursive: true, force: true });
    }
  }
}

const USAGE = `usage:
  node scripts/verify-migrations.mjs fresh   --base <ref> --head <ref> --artifacts <dir> [--keep]
  node scripts/verify-migrations.mjs replacement --base <ref> --head <ref> --artifacts <dir> [--keep]
  node scripts/verify-migrations.mjs compare --expected <catalog.json> --actual <catalog.json>`;

function parseArgs(argv, valueFlags, booleanFlags) {
  const flags = new Map();
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (!arg.startsWith("--")) throw new Error(`unexpected argument: ${arg}`);
    const name = arg.slice(2);
    if (flags.has(name)) throw new Error(`duplicate flag: ${arg}`);
    if (booleanFlags.includes(name)) {
      flags.set(name, "true");
      continue;
    }
    if (!valueFlags.includes(name)) throw new Error(`unknown flag: ${arg}`);
    if (index + 1 >= argv.length) throw new Error(`missing value for ${arg}`);
    flags.set(name, argv[index + 1]);
    index++;
  }
  return flags;
}

async function readCatalogFile(path) {
  let parsed;
  try {
    parsed = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    throw new Error(`catalog ${path} is not readable JSON: ${error.message}`);
  }
  if (typeof parsed?.postgresMajor !== "number" || !Array.isArray(parsed?.entries)) {
    throw new Error(`catalog ${path} is not an application catalog`);
  }
  for (const entry of parsed.entries) {
    if (
      typeof entry?.kind !== "string" ||
      typeof entry?.identity !== "string" ||
      typeof entry?.definition !== "string"
    ) {
      throw new Error(`catalog ${path} has a malformed entry: ${JSON.stringify(entry)}`);
    }
  }
  return parsed;
}

/**
 * @returns {Promise<number>} process exit code
 */
async function main(argv) {
  const [mode, ...rest] = argv;
  if (mode !== "fresh" && mode !== "replacement" && mode !== "compare") {
    console.error(USAGE);
    for (const line of [mode ? `unknown mode: ${mode}` : "missing mode"]) {
      console.error(`::error::${line}`);
    }
    return 1;
  }
  try {
    if (mode === "compare") {
      const flags = parseArgs(rest, ["expected", "actual"], []);
      const expectedPath = flags.get("expected");
      const actualPath = flags.get("actual");
      if (!expectedPath || !actualPath) {
        throw new Error("compare requires --expected and --actual");
      }
      const failures = compareApplicationCatalogs(
        await readCatalogFile(expectedPath),
        await readCatalogFile(actualPath),
      );
      if (failures.length === 0) {
        console.log("OK: catalogs identical");
        return 0;
      }
      for (const failure of failures) console.error(`::error::${failure}`);
      console.error(`compare failed with ${failures.length} difference(s)`);
      return 1;
    }
    const flags = parseArgs(rest, ["base", "head", "artifacts"], ["keep"]);
    const baseRef = flags.get("base");
    const headRef = flags.get("head");
    const artifactDirectory = flags.get("artifacts");
    if (!baseRef || !headRef || !artifactDirectory) {
      throw new Error("fresh and replacement require --base, --head, and --artifacts");
    }
    const artifacts = resolve(artifactDirectory);
    const result = await verifyMigrations({
      baseRef,
      headRef,
      mode,
      artifactDirectory: artifacts,
      keep: flags.has("keep"),
    });
    if (result?.replacementSkipped === true) {
      console.log("OK: not a replacement; head keeps every base migration file");
      return 0;
    }
    console.log(`OK: ${mode} verification passed; artifacts in ${artifacts}`);
    return 0;
  } catch (error) {
    for (const line of String(error?.message ?? error).split("\n")) {
      console.error(`::error::${line}`);
    }
    console.error(`${mode} verification failed`);
    return 1;
  }
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? "")).href) {
  process.exit(await main(process.argv.slice(2)));
}
