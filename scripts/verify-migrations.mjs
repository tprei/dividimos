#!/usr/bin/env node
// Blocking CI gate for database migrations.
//
//   node scripts/verify-migrations.mjs fresh   --base <ref> --head <ref> --artifacts <dir> [--keep]
//   node scripts/verify-migrations.mjs upgrade --base <ref> --head <ref> --artifacts <dir> [--keep]
//   node scripts/verify-migrations.mjs epoch   --base <ref> --head <ref> --artifacts <dir> [--keep]
//   node scripts/verify-migrations.mjs compare --expected <catalog.json> --actual <catalog.json>
//
// `fresh` replays HEAD's migration files into a temporary local Supabase
// project and records the application catalog. `upgrade` builds the BASE
// project, seeds and observes a stable application fixture, applies only
// HEAD's new migration files with `migration up --local` (never reset or
// repair), re-observes, and requires every stable fact to be unchanged; it
// then records the catalog like `fresh`. `epoch` builds the final pre-reset
// database (base ref) and the new-epoch database (head ref) INDEPENDENTLY,
// runs the same fixture scenario in each, and requires parity: normalized
// symbolic observations (random ids collapsed through each run's identity
// map), separately validated token/ciphertext/timestamp formats, and
// COMPLETE catalog equality with no upgrade exemptions. `compare` diffs two
// catalog artifacts. Failures print `::error::<reason>` lines and exit 1.
//
// The populated fixture follows the reviewed LEDGER_TRANSITION_VERSIONS: refs
// carrying none of them keep the ordinary fixture; otherwise the base must
// carry the encrypted ledger capabilities and scripts/verify-ledger-fixture.ts
// seeds encrypted finance through real actors. When the head adds reviewed
// versions, `fresh` also upgrades such a populated base first, refuses clear
// finance before any DDL (financial_rows_present), and requires the upgraded
// catalog to equal the fresh one.
//
// `epoch` exists only for the exact manifest-authorized reset transition:
// the CLI requires --trusted-main and reads the reviewed reset manifest from
// that immutable ref, never from the PR checkout. Ordinary PRs verify with
// fresh and upgrade; a reset PR cannot carry its own authorization.
// The base tree must equal the manifest's `old` section and the head tree its
// `new` section.
//
// Every subprocess runs through execFile with argument arrays; refs, paths,
// URLs, and credentials never pass through a shell.

import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual, promisify } from "node:util";
import pg from "pg";
import { createClient } from "@supabase/supabase-js";
import { createServer } from "vite";
import {
  manifestMismatches,
  readResetManifest,
} from "./check-migration-history.mjs";
import { assertRetirementRefusals } from "./verify-financial-retirement-fixture.mjs";

const execFileP = promisify(execFile);

/** @typedef {{version: string, path: string, blobOid: string, mode: string}} MigrationFile */
/** @typedef {"schema"|"type"|"relation"|"column"|"constraint"|"index"|"function"|"trigger"|"policy"|"grant"|"defaultAcl"} CatalogKind */
/** @typedef {{kind: CatalogKind, identity: string, definition: string}} CatalogEntry */
/** @typedef {{postgresMajor: number, entries: CatalogEntry[]}} ApplicationCatalog */
/** @typedef {"alice"|"bob"|"carol"|"outsider"} FixtureActor */
/** @typedef {Record<string, string>} FixtureIdentityMap */
/** @typedef {{label: string, value: unknown}} FixtureObservation */
/** @typedef {{identities: FixtureIdentityMap, observations: FixtureObservation[]}} VerificationFixture */
/** @typedef {"token"|"ciphertext"|"timestamp"} EpochEvidenceKind */
/** @typedef {{label: string, kind: EpochEvidenceKind, format: string, value: unknown}} EpochEvidence */
/** @typedef {{catalog: ApplicationCatalog, identities: FixtureIdentityMap, observations: FixtureObservation[], evidence: EpochEvidence[]}} EpochSideResult */
/** @typedef {"fresh"|"upgrade"|"epoch"} VerificationMode */
/** @typedef {{baseRef: string, headRef: string, mode: VerificationMode, artifactDirectory: string, keep?: boolean, cwd?: string, trustedMainRef?: string, transitionVersions?: readonly string[]}} VerificationOptions */

const MIGRATIONS_DIR = "supabase/migrations";
const CONFIG_PATH = "supabase/config.toml";
const FILENAME_PATTERN = /^\d{14}_.*\.sql$/;
const APPLICATION_SCHEMAS = ["public", "guest_credentials"];
const OBSERVED_GRANTEES = ["anon", "authenticated", "PUBLIC", "service_role"];
const ACTOR_NAMES = ["alice", "bob", "carol", "outsider"];
const RECEIPT_ACCESS_KEY = "35260927654896000136550010000927651092765109";
// Epoch evidence validators. Token shapes come from the migrations that mint
// them: create_invite_link stores base64url(gen_random_bytes(24)) with padding
// trimmed (exactly 32 url-safe characters), and create_guest_claim_token
// returns "gst1_" plus base64url(gen_random_bytes(32)) with padding trimmed
// (32 bytes encode to 43 characters once the single "=" is stripped).
const INVITE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;
const CLAIM_TOKEN_PATTERN = /^gst1_[A-Za-z0-9_-]{43}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const BASE64_PART_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;
// A stored created_at is fresh by construction (both epoch databases are
// built minutes before the scenario runs): it must parse, must not be from
// before the run, and must not be in the future beyond clock skew.
const EPOCH_EVIDENCE_MAX_AGE_MS = 60 * 60 * 1000;
const EPOCH_EVIDENCE_SKEW_MS = 5 * 60 * 1000;
// Claim tokens live 7 days (20260911200000); an expiry must be future-dated
// but bounded so a far-future sentinel cannot pass as a real TTL.
const EPOCH_EVIDENCE_MAX_TTL_MS = 30 * 24 * 60 * 60 * 1000;
// The fixture seeds a fixed envelope shaped exactly like the app's
// aes-256-gcm pix wrap (iv:tag:ciphertext, src/lib/crypto.ts) so the epoch
// gate can assert the column preserves the envelope across the reset.
// Randomness of real wraps is covered by src/lib/crypto.test.ts, not here.
export const PIX_FIXTURE_CIPHERTEXT = "AAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAAAAAAAA==:AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=";

// P3b (20260913010070) closes the lookup bypass: direct authenticated
// lookup_user_by_handle flips to denial on purpose. The upgrade gate asserts
// exactly this named AFTER-state. The BEFORE-state is not pinned: a base
// revision that already carries the migration legitimately seeds as denied.
// No other privilege drift is exempt from equality.
const LOOKUP_FLIP = {
  label: "lookup:direct:authenticated",
  after: "denied",
  note: "intentional upgrade: 20260913010070 revokes browser-role execute on public.lookup_user_by_handle(text); /api/users/lookup owns the rate limit and calls it through service_role",
};
const DM_NONCANONICAL_REPAIR = {
  label: "dm:noncanonical-members",
  after: 0,
  note: "intentional upgrade: 20260913010200 deletes noncanonical DM memberships; bases predating it seed with 1 vulnerable extra member, bases carrying it never seed one",
};
const DM_MEMBER_COUNT_REPAIR = {
  label: "db:count:public.group_members",
  dropsBy: 1,
  note: "intentional upgrade: 20260913010200 deletes exactly the seeded noncanonical DM invitation; on bases that already enforce the canonical pair nothing is seeded and the count is stable",
};
const EXCLUSION_TABLE_INTRODUCED = {
  label: "db:count:public.group_member_exclusions",
  after: 0,
  note: "intentional upgrade: 20260913010250 introduces group_member_exclusions; bases predating it cannot seed the table, so its count label appears empty after the upgrade",
};
const PARTICIPANT_COPY_RETIRED = {
  label: "db:count:public.expense_participants",
  removed: true,
  note: "intentional upgrade: 20260913010800 retires the writable participant copy; participants are derived from version facts from then on",
};
const KEYLESS_LINK_PREVIEW_VERSION = "20261102048680";
const KEYLESS_LINK_PREVIEW_RETIRED = {
  label: "invite:preview",
  after: { groupName: null, memberCount: null, creatorName: null, valid: false },
  note: `intentional upgrade: ${KEYLESS_LINK_PREVIEW_VERSION} previews only links that carry a sealed keyring, so the ordinary fixture's keyless link reads as invalid`,
};
export const INTENTIONAL_UPGRADES = new Map([
  [LOOKUP_FLIP.label, LOOKUP_FLIP],
  [DM_NONCANONICAL_REPAIR.label, DM_NONCANONICAL_REPAIR],
  [DM_MEMBER_COUNT_REPAIR.label, DM_MEMBER_COUNT_REPAIR],
  [EXCLUSION_TABLE_INTRODUCED.label, EXCLUSION_TABLE_INTRODUCED],
  [PARTICIPANT_COPY_RETIRED.label, PARTICIPANT_COPY_RETIRED],
  [KEYLESS_LINK_PREVIEW_RETIRED.label, KEYLESS_LINK_PREVIEW_RETIRED],
]);
const START_ARGS = ["start", "-x", "vector,imgproxy,logflare,edge-runtime"];
// 16_rpc_push.sql exposes only claim_push_subscription, which is granted to
// service_role and explicitly revoked from authenticated clients; there is no
// authenticated push RPC to exercise, so the fixture records this fact instead
// of faking a subscription.
const PUSH_OMITTED_NOTE =
  "omitted: 16_rpc_push.sql exposes only claim_push_subscription, a service_role RPC; there is no authenticated push RPC to exercise";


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
 * @returns {Promise<string>} the pinned exact semver, e.g. "2.20.3"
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
 * Validates that head's migration history only extends base's: applied files
 * are frozen (same blob and mode), and every new file carries a unique
 * 14-digit version sorting after base's greatest.
 *
 * @param {MigrationFile[]} baseFiles
 * @param {MigrationFile[]} headFiles
 * @returns {string[]} one message per failure, empty when valid
 */
export function validateMigrationHistory(baseFiles, headFiles) {
  const failures = [];
  const baseByPath = new Map(baseFiles.map((file) => [file.path, file]));
  const headByPath = new Map(headFiles.map((file) => [file.path, file]));
  const baseMaxVersion = baseFiles.reduce((max, file) => (file.version > max ? file.version : max), "");

  for (const path of [...baseByPath.keys()].sort(compareStrings)) {
    const base = baseByPath.get(path);
    const head = headByPath.get(path);
    if (!head) {
      failures.push(`applied migration removed in head: ${path}`);
      continue;
    }
    if (head.blobOid !== base.blobOid || head.mode !== base.mode) {
      failures.push(
        `applied migration frozen but changed in head: ${path} (base blob ${base.blobOid} mode ${base.mode}, head blob ${head.blobOid} mode ${head.mode})`,
      );
    }
  }

  const headVersions = new Map();
  for (const file of headFiles) {
    if (!FILENAME_PATTERN.test(basename(file.path))) {
      failures.push(`head migration filename does not match ${FILENAME_PATTERN.source}: ${file.path}`);
      continue;
    }
    const previous = headVersions.get(file.version);
    if (previous) {
      failures.push(`duplicate head migration version ${file.version}: ${previous} and ${file.path}`);
    } else {
      headVersions.set(file.version, file.path);
    }
    if (!baseByPath.has(file.path) && file.version <= baseMaxVersion) {
      failures.push(
        `head migration backdated: ${file.path} version ${file.version} does not sort after base greatest version ${baseMaxVersion}`,
      );
    }
  }
  return failures;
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
 * ownership, security attributes, and ACLs so that an upgrade cannot silently
 * shift privileges.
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

  // A default ACL row is identified by role and namespace, but several rows
  // can share that identity (one per object type), so the definition folds
  // every row's exploded privileges behind one identity.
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
  const defaultAclRows = new Map();
  for (const row of defaultAclsResult.rows) {
    const identity = `${row.role_name}|${row.schema_name ?? "NULL"}`;
    const folded = defaultAclRows.get(identity) ?? [];
    folded.push(`${row.defacltype}:${row.grantee},${row.privilege_type}`);
    defaultAclRows.set(identity, folded);
  }
  for (const identity of [...defaultAclRows.keys()].sort(compareStrings)) {
    entries.push(
      catalogEntry("defaultAcl", identity, defaultAclRows.get(identity).sort(compareStrings).join(";")),
    );
  }

  return { postgresMajor: await serverMajor(client), entries: sortCatalogEntries(entries) };
}

async function classifyDirectLookup(client, handle) {
  const { data, error } = await client.rpc("lookup_user_by_handle", { p_handle: handle });
  if (!error && data && data.handle === handle) return "success";
  if (error && /permission denied/i.test(error.message)) return "denied";
  throw new Error(`unexpected direct lookup result: ${JSON.stringify({ data, error })}`);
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

/** @param {FixtureActor} actor */
function actorName(actor) {
  return `Verify ${actor[0].toUpperCase()}${actor.slice(1)}`;
}

async function callRpc(client, fn, args) {
  const { data, error } = await client.rpc(fn, args);
  if (error) throw new Error(`rpc ${fn} failed: ${error.message}`);
  return data;
}

// Mirrors equalSplitPayload from src/test/integration-helpers.ts so the gate
// exercises the same payload shape the app sends.
function equalSplitPayload(userIds, totalCents, payerIndex = 0) {
  const base = Math.floor(totalCents / userIds.length);
  const remainder = totalCents % userIds.length;
  const shares = userIds.map((_, index) => (index < remainder ? base + 1 : base));
  return {
    items: [],
    participants: userIds.map((userId) => ({ kind: "user", userId })),
    shares,
    payers: [{ participantIndex: payerIndex, amountCents: totalCents }],
    itemAssignments: null,
  };
}

function identityRef(identities, id) {
  for (const [name, value] of Object.entries(identities)) {
    if (value === id) return name;
  }
  return id;
}

function memberStatusEntries(snapshot, identities) {
  return snapshot.members
    .map((member) => `${identityRef(identities, member.userId)}|${member.status}`)
    .sort(compareStrings);
}

function participantRef(row, identities) {
  if (row.kind === "user" && row.user_id !== null) {
    return identityRef(identities, row.user_id);
  }
  if (row.kind === "guest" && row.display_name !== null) {
    return `guest:${row.display_name}`;
  }
  throw new Error(`unresolved expense participant: ${JSON.stringify(row)}`);
}

/**
 * Reads the stable final-state facts the upgrade gate compares. Both
 * seedVerificationFixture (after running the scenario) and
 * captureVerificationFixture (after the upgrade) call this, so both sides
 * always derive identical labels from identical state.
 *
 * @param {FixtureContext} context
 * @param {Record<string, string>} identities
 * @returns {Promise<Array<{label: string, value: unknown}>>}
 */
async function collectStableObservations(context, identities) {
  const alice = context.actors.alice;
  const groupId = identities["group:main"];
  const observations = [];

  const metadata = await callRpc(alice, "get_group_ledger_metadata", { p_group_id: groupId });
  observations.push({ label: "group:main:members", value: memberStatusEntries(metadata, identities) });
  const carolMembership = metadata.members.find(
    (member) => member.userId === identities["user:carol"],
  );
  observations.push({ label: "guest:claim:outcome", value: carolMembership?.status ?? "absent" });
  const balanceRows = await context.database.query(
    "select kind, participant_id, net_cents from public.group_balances where group_id = $1",
    [groupId],
  );
  observations.push({
    label: "balances:post-void",
    value: balanceRows.rows
      .map(
        (balance) =>
          `${balance.kind}|${identityRef(identities, balance.participant_id)}|${balance.net_cents}`,
      )
      .sort(compareStrings),
  });

  const expenseId = identities["expense:main"];
  const expenseRows = await context.database.query(
    `select e.current_version_no::int as current_version_no, e.status,
            v.total_cents::int as total_cents
       from public.expenses e
       join public.expense_versions v
         on v.expense_id = e.id and v.version_no = e.current_version_no
      where e.id = $1`,
    [expenseId],
  );
  if (expenseRows.rows.length !== 1) {
    throw new Error(`expense ${expenseId} disappeared before recapture`);
  }
  const [expense] = expenseRows.rows;
  const participantRows = await context.database.query(
    `select ep.kind, ep.user_id, gst.display_name, ep.share_cents, ep.paid_cents
       from public.expense_participants_any_status ep
       left join public.guests gst on gst.id = ep.guest_id
      where ep.expense_id = $1`,
    [expenseId],
  );
  observations.push({ label: "expense:main:version", value: expense.current_version_no });
  observations.push({ label: "expense:main:status", value: expense.status });
  observations.push({
    label: "expense:main:amounts",
    value: {
      totalCents: expense.total_cents,
      participants: participantRows.rows
        .map((row) => ({
          participant: participantRef(row, identities),
          shareCents: row.share_cents,
          paidCents: row.paid_cents,
        }))
        .sort((a, b) => compareStrings(a.participant, b.participant)),
    },
  });

  const voidedCount = await context.database.query(
    "select count(*)::int as count from settlements where group_id = $1 and status = 'voided'",
    [groupId],
  );
  observations.push({ label: "settlement:voided:count", value: voidedCount.rows[0].count });

  const conversations = new Map();
  for (const actor of ["alice", "bob"]) {
    conversations.set(
      actor,
      await callRpc(context.actors[actor], "get_ledger_conversation", { p_group_id: groupId }),
    );
  }
  const chronological = [...conversations.get("alice").messages].reverse();
  const ordinals = new Map(chronological.map((message, index) => [message.id, index + 1]));
  for (const [actor, conversation] of conversations) {
    observations.push({
      label: `conversation:${actor}:messages`,
      value: [...conversation.messages]
        .reverse()
        .map((message) => `${ordinals.get(message.id)}|${identityRef(identities, message.senderId)}|${message.content}`),
    });
    const watermark = conversation.readWatermark;
    if (watermark === null || watermark === undefined) {
      observations.push({ label: `conversation:${actor}:watermark`, value: null });
      continue;
    }
    const ordinal = ordinals.get(watermark.lastReadMessageId);
    if (ordinal === undefined) {
      throw new Error(`read watermark references a message outside the conversation: ${watermark.lastReadMessageId}`);
    }
    observations.push({ label: `conversation:${actor}:watermark`, value: ordinal });
  }

  const countedTables = await context.database.query(
    `select n.nspname as schema_name, c.relname as table_name,
            (xpath('/row/c/text()', query_to_xml(
               format('select count(*) as c from %I.%I', n.nspname, c.relname),
               false, true, '')))[1]::text::int as count
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = any($1::text[]) and c.relkind = 'r'
      order by 1, 2`,
    [APPLICATION_SCHEMAS],
  );
  for (const row of countedTables.rows) {
    observations.push({
      label: `db:count:${row.schema_name}.${row.table_name}`,
      value: row.count,
    });
  }

  const vendor = await callRpc(alice, "get_vendor_charges", {});
  observations.push({
    label: "vendor:visible",
    value: vendor.charges
      .map((charge) => `${charge.description}|${charge.amountCents}|${charge.status}`)
      .sort(compareStrings),
  });
  observations.push({
    label: "vendor:totals",
    value: {
      total: vendor.total,
      receivedCount: vendor.receivedCount,
      receivedTodayCents: vendor.receivedTodayCents,
    },
  });

  const preview = await callRpc(context.actors.outsider, "preview_invite_link", {
    p_token: identities["invite:token"],
  });
  observations.push({
    label: "invite:preview",
    value: {
      groupName: preview.groupName,
      memberCount: preview.memberCount,
      creatorName: preview.creatorName,
      valid: preview.valid,
    },
  });

  const dm = await callRpc(alice, "get_group_ledger_metadata", { p_group_id: identities["group:dm"] });
  // The canonical pair's membership state is this label's contract; any
  // noncanonical row is exactly what dm:noncanonical-members observes (and
  // what 20260913010200 deletes), so it must not leak into the pair view.
  const dmPair = await context.database.query(
    "select dm_user_a, dm_user_b from public.groups where id = $1",
    [identities["group:dm"]],
  );
  const pair = new Set([dmPair.rows[0].dm_user_a, dmPair.rows[0].dm_user_b]);
  const dmCanonical = {
    ...dm,
    members: dm.members.filter((member) => pair.has(member.userId)),
  };
  observations.push({ label: "dm:members", value: memberStatusEntries(dmCanonical, identities) });

  const noncanonical = await context.database.query(
    `select count(*)::int as count
       from public.group_members gm
       join public.groups g on g.id = gm.group_id
      where g.kind = 'dm'
        and gm.user_id is distinct from g.dm_user_a
        and gm.user_id is distinct from g.dm_user_b`,
  );
  observations.push({
    label: "dm:noncanonical-members",
    value: noncanonical.rows[0].count,
  });

  const receiptKey = await context.database.query(
    "select (chave_acesso is not null) as present from expenses where id = $1",
    [identities["expense:main"]],
  );
  if (receiptKey.rows.length !== 1) {
    throw new Error(`expense ${identities["expense:main"]} disappeared before recapture`);
  }
  observations.push({
    label: "expense:receipt:key-present",
    value: receiptKey.rows[0].present,
  });

  observations.push({
    label: LOOKUP_FLIP.label,
    value: await classifyDirectLookup(alice, "verify_bob"),
  });
  observations.push({
    label: "lookup:direct:anon",
    value: await classifyDirectLookup(context.actors.outsider, "verify_bob"),
  });

  observations.push({ label: "notes:push", value: PUSH_OMITTED_NOTE });
  return observations;
}

function sortObservations(observations) {
  return observations.sort((a, b) => compareStrings(a.label, b.label));
}

/**
 * Seeds the verification fixture through the actor clients, then records the
 * reproducible final-state observations. Encrypted pix keys and timestamps
 * never enter the observations; random ids are normalized through the
 * identities map.
 *
 * @param {FixtureContext} context
 * @returns {Promise<{identities: Record<string, string>, observations: Array<{label: string, value: unknown}>}>}
 */
export async function seedVerificationFixture(context) {
  const identities = {};
  for (const actor of ACTOR_NAMES) {
    const email = `${actor}@verify.dividimos.local`;
    const password = `${actor}-verify-${randomUUID()}`;
    const created = await context.admin.auth.admin.createUser({
      email,
      email_confirm: true,
      password,
    });
    if (created.error) throw new Error(`createUser ${actor} failed: ${created.error.message}`);
    identities[`user:${actor}`] = created.data.user.id;
    const signedIn = await context.actors[actor].auth.signInWithPassword({ email, password });
    if (signedIn.error) throw new Error(`signInWithPassword ${actor} failed: ${signedIn.error.message}`);
    await callRpc(context.actors[actor], "complete_onboarding", {
      p_handle: `verify_${actor}`,
      p_name: actorName(actor),
      // Epoch evidence asserts the stored pix wrap keeps the app envelope
      // shape; observations never read this column, so upgrades are unaffected.
      p_pix_key_encrypted: PIX_FIXTURE_CIPHERTEXT,
      p_pix_key_hint: "hint",
      p_pix_key_type: "cpf",
    });
  }

  const alice = context.actors.alice;
  const bob = context.actors.bob;
  const carol = context.actors.carol;
  const aliceId = identities["user:alice"];
  const bobId = identities["user:bob"];
  const carolId = identities["user:carol"];

  // Identity resolution stays off the lookup RPC entirely: browser roles
  // lost direct execution in 20260913010070 and service_role only gained it
  // there, so any RPC-based resolution would break one side of an upgrade.
  // The seeded profile is asserted at the schema level instead, and the
  // observation classifier below records the browser-role flip.
  const bobProfileRow = await context.database.query(
    "select handle from public.users where id = $1",
    [bobId],
  );
  if (bobProfileRow.rows[0]?.handle !== "verify_bob") {
    throw new Error(`seeded bob profile missing: ${JSON.stringify(bobProfileRow.rows)}`);
  }

  const group = await callRpc(alice, "create_group", { p_name: "Verify Group", p_member_ids: [] });
  identities["group:main"] = group.groupId;
  await callRpc(alice, "invite_member", { p_group_id: group.groupId, p_user_id: bobId });
  await callRpc(bob, "accept_invitation", { p_group_id: group.groupId });

  const mainSplit = equalSplitPayload([aliceId, bobId], 10000);
  const expense = await callRpc(alice, "create_expense", {
    p_client_id: randomUUID(),
    p_group_id: group.groupId,
    p_occurred_on: "2026-09-13",
    p_title: "Verify Expense",
    p_merchant_name: null,
    p_expense_type: "single_amount",
    p_total_cents: 10000,
    p_service_fee_bps: 0,
    p_fixed_fee_cents: 0,
    p_chave_acesso: RECEIPT_ACCESS_KEY,
    p_payload: mainSplit,
  });
  identities["expense:main"] = expense.expenseId;
  const edited = await callRpc(alice, "edit_expense", {
    p_expense_id: expense.expenseId,
    p_expected_version_no: 1,
    p_occurred_on: "2026-09-13",
    p_title: "Verify Expense Edited",
    p_merchant_name: null,
    p_expense_type: "single_amount",
    p_total_cents: 10000,
    p_service_fee_bps: 0,
    p_fixed_fee_cents: 0,
    p_payload: mainSplit,
  });
  if (edited.versionNo !== 2) {
    throw new Error(`edit_expense produced version ${edited.versionNo}, expected 2`);
  }

  const guestExpense = await callRpc(alice, "create_expense", {
    p_client_id: randomUUID(),
    p_group_id: group.groupId,
    p_occurred_on: "2026-09-13",
    p_title: "Verify Guest Expense",
    p_merchant_name: null,
    p_expense_type: "single_amount",
    p_total_cents: 10000,
    p_service_fee_bps: 0,
    p_fixed_fee_cents: 0,
    p_chave_acesso: null,
    p_payload: {
      items: [],
      participants: [
        { kind: "user", userId: aliceId },
        { kind: "guest", displayName: "Verify Guest" },
      ],
      shares: [5000, 5000],
      payers: [{ participantIndex: 0, amountCents: 10000 }],
      itemAssignments: null,
    },
  });
  identities["expense:guest"] = guestExpense.expenseId;
  const guestRows = await context.database.query(
    `select ep.guest_id as id
       from public.expense_participants_any_status ep
       join public.guests gst on gst.id = ep.guest_id
      where ep.expense_id = $1 and ep.kind = 'guest'
      order by ep.participant_index
      limit 1`,
    [guestExpense.expenseId],
  );
  if (guestRows.rows.length !== 1) {
    throw new Error("guest participant missing after create_expense");
  }
  identities["guest:main"] = guestRows.rows[0].id;

  const claim = await callRpc(alice, "create_guest_claim_token", {
    p_guest_id: identities["guest:main"],
  });
  const resolved = await callRpc(carol, "resolve_guest_claim_token", { p_token: claim.token });
  if (resolved.status !== "ready") {
    throw new Error(`resolve_guest_claim_token returned status ${resolved.status}, expected ready`);
  }
  await callRpc(carol, "claim_guest", { p_token: claim.token });
  // The consumed claim token's row persists as an immutable fact; epoch
  // evidence validates the minted format from this identity. Normalization
  // collapses only uuid-shaped identity values, never raw tokens.
  identities["guest:claim:token"] = claim.token;

  const settlement = await callRpc(bob, "record_settlement", {
    p_operation_id: randomUUID(),
    p_group_id: group.groupId,
    p_from_user_id: bobId,
    p_to_user_id: aliceId,
    p_amount_cents: 4000,
  });
  identities["settlement:main"] = settlement.settlementId;
  await callRpc(alice, "void_settlement", { p_settlement_id: settlement.settlementId });

  const aliceFirst = await callRpc(alice, "send_message", {
    p_client_id: randomUUID(),
    p_group_id: group.groupId,
    p_content: "verify-alice-1",
  });
  const aliceSecond = await callRpc(alice, "send_message", {
    p_client_id: randomUUID(),
    p_group_id: group.groupId,
    p_content: "verify-alice-2",
  });
  await callRpc(bob, "send_message", {
    p_client_id: randomUUID(),
    p_group_id: group.groupId,
    p_content: "verify-bob-1",
  });
  await callRpc(bob, "mark_read", {
    p_group_id: group.groupId,
    p_last_read_message_id: aliceSecond.id,
  });
  if (!aliceFirst.id || !aliceSecond.id) {
    throw new Error("send_message returned no message id");
  }

  const receivedCharge = await callRpc(alice, "record_vendor_charge", {
    p_amount_cents: 2500,
    p_description: "verify-received",
  });
  await callRpc(alice, "confirm_vendor_charge", { p_charge_id: receivedCharge.id });
  const cancelledCharge = await callRpc(alice, "record_vendor_charge", {
    p_amount_cents: 700,
    p_description: "verify-cancelled",
  });
  await callRpc(alice, "cancel_vendor_charge", { p_charge_id: cancelledCharge.id });

  const invite = await callRpc(alice, "create_invite_link", { p_group_id: group.groupId });
  identities["invite:token"] = invite.token;

  const dm = await callRpc(alice, "get_or_create_dm", { p_user_id: carolId });
  identities["group:dm"] = dm.groupId;
  await callRpc(alice, "send_message", {
    p_client_id: randomUUID(),
    p_group_id: dm.groupId,
    p_content: "verify-dm-1",
  });


  // Seed the vulnerable A/B/C state THROUGH the RPC: inviting a third user
  // into the DM succeeds exactly on bases that predate 20260913010200 and
  // fails with invalid_operation on bases that already enforce the canonical
  // pair, so the fixture reproduces the pre-repair state only where it could
  // really exist, and the upgrade's repair deletes exactly that invitation.
  identities["dm:vulnerable"] = "no";
  try {
    await callRpc(alice, "invite_member", {
      p_group_id: dm.groupId,
      p_user_id: identities["user:outsider"],
    });
    identities["dm:vulnerable"] = "yes";
  } catch (error) {
    if (!/invalid_operation/.test(String(error?.message ?? error))) {
      throw error;
    }
  }

  // preview_invite_link is granted to anon as well as authenticated; signing
  // the outsider out makes the preview exercise the anon-reachable path.
  await context.actors.outsider.auth.signOut();
  const preview = await callRpc(context.actors.outsider, "preview_invite_link", {
    p_token: invite.token,
  });
  const { rows: [applied] } = await context.database.query(
    "SELECT EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations WHERE version = $1) AS keyed_only",
    [KEYLESS_LINK_PREVIEW_VERSION],
  );
  if (preview.valid !== !applied.keyed_only) {
    throw new Error(`preview_invite_link answered the fresh keyless token with ${JSON.stringify(preview)}`);
  }

  return { identities, observations: sortObservations(await collectStableObservations(context, identities)) };
}

/**
 * Re-reads the fixture's observable state after an upgrade without re-running
 * the scenario, producing exactly the labels seedVerificationFixture records.
 *
 * @param {FixtureContext} context
 * @param {Record<string, string>} identities identities returned by the seed
 * @returns {Promise<Array<{label: string, value: unknown}>>} sorted by label
 */
export async function captureVerificationFixture(context, identities) {
  return sortObservations(await collectStableObservations(context, identities));
}

/**
 * Compares seed observations against recaptured ones by label.
 *
 * @param {Array<{label: string, value: unknown}>} expected
 * @param {Array<{label: string, value: unknown}>} actual
 * @returns {string[]} one message per difference, empty when identical
 */
export function compareFixtureObservations(expected, actual) {
  const failures = [];
  const expectedByLabel = new Map(expected.map((observation) => [observation.label, observation.value]));
  const actualByLabel = new Map(actual.map((observation) => [observation.label, observation.value]));
  for (const [label, value] of expectedByLabel) {
    if (!actualByLabel.has(label)) {
      // A reviewed migration may retire an observable that cannot exist
      // after the upgrade (a dropped projection table's count).
      if (INTENTIONAL_UPGRADES.get(label)?.removed === true) continue;
      failures.push(`${label}: before=${JSON.stringify(value)} after=missing`);
    }
  }
  for (const [label, value] of actualByLabel) {
    if (!expectedByLabel.has(label)) {
      // A reviewed migration may introduce an observable that cannot exist
      // on the base (a new table's count); the entry pins the only value
      // the upgrade may surface for it.
      const upgrade = INTENTIONAL_UPGRADES.get(label);
      if (upgrade !== undefined && isDeepStrictEqual(value, upgrade.after)) continue;
      failures.push(`${label}: unexpected after upgrade, after=${JSON.stringify(value)}`);
    }
  }
  for (const [label, expectedValue] of expectedByLabel) {
    if (INTENTIONAL_UPGRADES.has(label)) continue;
    const actualValue = actualByLabel.get(label);
    if (actualValue === undefined || isDeepStrictEqual(expectedValue, actualValue)) continue;
    failures.push(`${label}: before=${JSON.stringify(expectedValue)} after=${JSON.stringify(actualValue)}`);
  }
  for (const [label, upgrade] of INTENTIONAL_UPGRADES) {
    const before = expectedByLabel.get(label);
    const after = actualByLabel.get(label);
    if (before === undefined && after === undefined) continue;
    if (upgrade.dropsBy !== undefined) {
      if (before === after) continue;
      if (typeof before === "number" && typeof after === "number" && before - after === upgrade.dropsBy) {
        continue;
      }
      failures.push(`${label}: repair should delete exactly ${upgrade.dropsBy} row(s), observed before=${JSON.stringify(before)} after=${JSON.stringify(after)} (${upgrade.note})`);
      continue;
    }
    if (!isDeepStrictEqual(after, upgrade.after)) {
      failures.push(`${label}: upgrade should be ${JSON.stringify(upgrade.after)}, observed after=${JSON.stringify(after)} (${upgrade.note})`);
    }
  }
  return failures.sort(compareStrings);
}

// Reviewed retirement versions of the encrypted ledger cutover (range
// 20261102049000-20261102049499). Each retirement PR appends its own versions;
// a pair whose refs carry none of them keeps the ordinary fixture.
export const LEDGER_TRANSITION_VERSIONS = Object.freeze(["20261102049000", "20261102049010", "20261102049020", "20261102049040", "20261102049050"]);
// Additive schema versions whose RPCs the ledger fixture calls; a transition base
// that lacks any of them cannot be verified and fails instead of skipping.
export const LEDGER_FIXTURE_CAPABILITIES = Object.freeze([
  "20261102030000", "20261102030400", "20261102040000", "20261102040050", "20261102040100",
  "20261102040300", "20261102040500", "20261102040600", "20261102041000", "20261102041100",
  "20261102041200", "20261102041300", "20261102044000", "20261102044100", "20261102044200",
  "20261102047000", "20261102047100", "20261102047200", "20261102047300",
]);
// The only observations a reviewed transition may remove: the retired clear
// finance tables and the clear Pix columns, each empty before the drop.
export const LEDGER_RETIRED_LABELS = Object.freeze([
  "db:count:guest_credentials.claim_tokens",
  "db:count:public.expense_versions",
  "db:count:public.expenses",
  "db:count:public.group_balances",
  "db:count:public.guests",
  "db:count:public.settlements",
  "db:clear-pix:public.users.pix_key_encrypted",
  "db:clear-pix:public.users.pix_key_hint",
  "db:clear-pix:public.users.pix_key_type",
]);
// Only the storage retirement may remove the retired observations above; the guard may not.
const STORAGE_RETIREMENT = "20261102049300";

/**
 * Chooses the populated fixture from the reviewed transition versions the two
 * refs carry. `retiring` lists the reviewed versions only the head carries.
 *
 * @param {MigrationFile[]} baseFiles
 * @param {MigrationFile[]} headFiles
 * @param {readonly string[]} [transitionVersions]
 * @returns {{fixture: "ordinary"|"ledger", retiring: string[], baseSupportsClearRefusalFixture?: boolean}}
 */
export function selectVerificationFixture(baseFiles, headFiles, transitionVersions = LEDGER_TRANSITION_VERSIONS) {
  const baseVersions = new Set(baseFiles.map((file) => file.version));
  const headVersions = new Set(headFiles.map((file) => file.version));
  if (!transitionVersions.some((version) => baseVersions.has(version) || headVersions.has(version))) {
    return { fixture: "ordinary", retiring: [] };
  }
  const missing = LEDGER_FIXTURE_CAPABILITIES.filter((version) => !baseVersions.has(version));
  if (missing.length > 0) {
    throw new Error(
      `the base lacks the encrypted ledger capabilities ${missing.join(", ")}; the reviewed ledger transition cannot be verified from it`,
    );
  }
  // Clear-refusal evidence needs the guard in base and none of the later retirements 49190, 49200, 49210 already applied in base.
  const baseSupportsClearRefusalFixture = baseVersions.has("20261102049000")
    && !["20261102049190", "20261102049200", "20261102049210"].some((version) => baseVersions.has(version));
  return {
    fixture: "ledger",
    retiring: transitionVersions.filter((version) => headVersions.has(version) && !baseVersions.has(version)),
    baseSupportsClearRefusalFixture,
  };
}

/**
 * Compares ledger fixture observations across an upgrade. Every retained
 * fold, authority answer and table count must be unchanged; only the storage
 * retirement may remove a retired-object observation, and only an empty one.
 *
 * @param {FixtureObservation[]} expected
 * @param {FixtureObservation[]} actual
 * @param {{retiring: readonly string[]}} plan
 * @returns {string[]} one message per difference, empty when retained
 */
export function compareLedgerObservations(expected, actual, { retiring }) {
  const failures = [];
  const before = new Map(expected.map((observation) => [observation.label, observation.value]));
  const after = new Map(actual.map((observation) => [observation.label, observation.value]));
  const removable = new Set(retiring.includes(STORAGE_RETIREMENT) ? LEDGER_RETIRED_LABELS : []);
  for (const [label, value] of before) {
    if (after.has(label)) {
      if (!isDeepStrictEqual(value, after.get(label))) {
        failures.push(`${label}: before=${JSON.stringify(value)} after=${JSON.stringify(after.get(label))}`);
      }
    } else if (!removable.has(label)) {
      failures.push(`${label}: before=${JSON.stringify(value)} after=missing`);
    } else if (value !== 0) {
      failures.push(`${label}: the transition dropped an object holding ${JSON.stringify(value)} row(s); only empty retired objects may disappear`);
    }
  }
  for (const [label, value] of after) {
    if (!before.has(label)) failures.push(`${label}: unexpected after upgrade, after=${JSON.stringify(value)}`);
  }
  return failures.sort(compareStrings);
}

// Shared with the retirement SQL: it takes these locks, then runs this body
// as public.assert_financial_retirement_empty() before its first DDL.
export const FINANCIAL_RETIREMENT_LOCKS =
  "LOCK TABLE public.expenses, public.expense_versions, public.settlements, public.guests, " +
  "public.group_balances, guest_credentials.claim_tokens, public.assignment_rooms, public.group_events, " +
  "public.users IN ACCESS EXCLUSIVE MODE";
export const FINANCIAL_RETIREMENT_GUARD = `
DECLARE
  v_present text[] := array_remove(ARRAY[
    CASE WHEN EXISTS (SELECT 1 FROM public.expenses) THEN 'public.expenses' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.expense_versions) THEN 'public.expense_versions' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.settlements) THEN 'public.settlements' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.guests) THEN 'public.guests' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.group_balances) THEN 'public.group_balances' END,
    CASE WHEN EXISTS (SELECT 1 FROM guest_credentials.claim_tokens) THEN 'guest_credentials.claim_tokens' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.assignment_rooms WHERE expense_id IS NOT NULL AND ledger_expense_id IS NULL)
      THEN 'public.assignment_rooms.expense_id' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.group_events WHERE expense_id IS NOT NULL AND ledger_expense_id IS NULL)
      THEN 'public.group_events.expense_id' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.group_events WHERE settlement_id IS NOT NULL AND ledger_settlement_id IS NULL)
      THEN 'public.group_events.settlement_id' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.users WHERE pix_key_encrypted IS NOT NULL) THEN 'public.users.pix_key_encrypted' END
  ]::text[], NULL);
BEGIN
  IF cardinality(v_present) > 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'financial_rows_present', DETAIL = array_to_string(v_present, ', ');
  END IF;
END
`;

/**
 * Runs the retirement guard against a disposable database under the same
 * fixed-order locks, then releases them without changing anything.
 *
 * @param {pg.Client} database
 * @throws {Error} `financial_rows_present: <objects>` when clear finance remains
 */
export async function assertFinancialRetirementEmpty(database) {
  await database.query("BEGIN");
  try {
    await database.query("SET LOCAL lock_timeout = '5s'");
    await database.query(FINANCIAL_RETIREMENT_LOCKS);
    await database.query(`DO $guard$${FINANCIAL_RETIREMENT_GUARD}$guard$`);
  } catch (error) {
    if (error?.message !== "financial_rows_present") throw error;
    throw new Error(`financial_rows_present: ${error.detail}; the reviewed transition would drop clear finance`);
  } finally {
    await database.query("ROLLBACK");
  }
}
/**
 * Reads the reviewed reset manifest from the immutable trusted-main ref.
 * Reading from the checkout would let the reset PR authorize its own
 * migration replacement.
 *
 * @param {string | undefined} trustedMainRef
 * @param {{cwd?: string}} [options]
 * @returns {{old: Record<string, {blob: string, mode: string}>, new: Record<string, {blob: string, mode: string}>}}
 */
export function readTrustedResetManifest(trustedMainRef, options = {}) {
  const { manifest, failures } = readResetManifest(trustedMainRef, { cwd: options.cwd });
  if (failures.length > 0 || manifest === undefined) {
    throw new Error(failures.join("\n"));
  }
  return manifest;
}

/**
 * Binds an epoch base/head pair to the reviewed manifest: the pre-reset base
 * tree must equal `old` and the new-epoch head tree `new`, by blob and mode,
 * with no missing or extra files. History-extension rules cannot apply to a
 * pair the reset intentionally disconnects, so this replaces them.
 *
 * @param {{old: Record<string, {blob: string, mode: string}>, new: Record<string, {blob: string, mode: string}>}} manifest shape-checked by readTreeResetManifest
 * @param {MigrationFile[]} baseFiles
 * @param {MigrationFile[]} headFiles
 * @returns {string[]} one message per drift, empty when authorized
 */
export function epochAuthorizationFailures(manifest, baseFiles, headFiles) {
  const treeMap = (files) =>
    new Map(files.map((file) => [file.path, { blob: file.blobOid, mode: file.mode }]));
  return [
    ...manifestMismatches("the pre-reset base", treeMap(baseFiles), manifest.old),
    ...manifestMismatches("the new-epoch head", treeMap(headFiles), manifest.new),
  ];
}

/**
 * True when every file the manifest's `new` section authorizes is present in
 * the tree with the same blob and mode. Files appended after the reset landed
 * are allowed: they are what append-only history checks exist for. Only a
 * missing or altered reviewed file means the tree predates the reset.
 *
 * @param {Map<string, {blob: string, mode: string}>} treeMap
 * @param {Record<string, {blob: string, mode: string}>} newSection
 */
export function carriesEpoch(treeMap, newSection) {
  return Object.entries(newSection).every(([path, entry]) => {
    const found = treeMap.get(path);
    return found !== undefined && found.blob === entry.blob && found.mode === entry.mode;
  });
}

/**
 * Decides whether an epoch invocation faces the reviewed reset transition or a
 * PR stacked on top of a base that already carries the new epoch. The reset is
 * a single transition: once the base tree carries the manifest's `new` section
 * there is no pre-reset database left to compare, and the pair is an ordinary
 * append-only extension that `fresh` and the history gate already cover.
 *
 * @param {{baseRef: string, headRef: string, trustedMainRef?: string, cwd?: string}} options
 * @returns {Promise<string[] | null>} null when the reset transition applies,
 *   otherwise the append-only failures of the extension (empty when clean)
 */
export async function epochExtensionFailures({ baseRef, headRef, trustedMainRef, cwd }) {
  const manifest = readTrustedResetManifest(trustedMainRef, { cwd });
  const baseFiles = await readMigrationFiles(baseRef, { cwd });
  const baseMap = new Map(
    baseFiles.map((file) => [file.path, { blob: file.blobOid, mode: file.mode }]),
  );
  if (!carriesEpoch(baseMap, manifest.new)) return null;
  const headFiles = await readMigrationFiles(headRef, { cwd });
  return validateMigrationHistory(baseFiles, headFiles);
}

function checkInviteToken(value) {
  return typeof value === "string" && INVITE_TOKEN_PATTERN.test(value)
    ? null
    : `expected a 32-character url-safe invite token, found ${JSON.stringify(value)}`;
}

function checkClaimToken(value) {
  return typeof value === "string" && CLAIM_TOKEN_PATTERN.test(value)
    ? null
    : `expected a gst1_ claim token, found ${JSON.stringify(value)}`;
}

// The app wraps pix keys as iv:tag:ciphertext (src/lib/crypto.ts); the shape
// check pins the 12-byte IV and 16-byte auth tag so a truncated or re-encoded
// column cannot pass as the same wrap.
function checkPixEnvelope(value) {
  if (typeof value !== "string") {
    return `expected an iv:tag:ciphertext pix envelope, found ${JSON.stringify(value)}`;
  }
  const parts = value.split(":");
  if (parts.length !== 3 || parts.some((part) => part === "" || !BASE64_PART_PATTERN.test(part))) {
    return `expected an iv:tag:ciphertext pix envelope, found ${JSON.stringify(value)}`;
  }
  const [iv, tag, payload] = parts.map((part) => Buffer.from(part, "base64"));
  if (iv.length !== 12) return `pix envelope iv decodes to ${iv.length} bytes, expected 12`;
  if (tag.length !== 16) return `pix envelope auth tag decodes to ${tag.length} bytes, expected 16`;
  if (payload.length === 0) return "pix envelope carries an empty ciphertext";
  return null;
}

function epochTimestampMs(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string" || typeof value === "number") return new Date(value).getTime();
  return NaN;
}

function checkCreatedAt(value, now) {
  const ms = epochTimestampMs(value);
  if (!Number.isFinite(ms)) return `expected a parseable timestamp, found ${JSON.stringify(value)}`;
  if (ms > now + EPOCH_EVIDENCE_SKEW_MS) return "created_at is dated after the epoch run";
  if (ms < now - EPOCH_EVIDENCE_MAX_AGE_MS) return "created_at predates the epoch run";
  return null;
}

function checkExpiresAt(value, now) {
  const ms = epochTimestampMs(value);
  if (!Number.isFinite(ms)) return `expected a parseable timestamp, found ${JSON.stringify(value)}`;
  if (ms <= now) return "claim token already expired at capture";
  if (ms > now + EPOCH_EVIDENCE_MAX_TTL_MS) return "claim token expiry exceeds the maximum TTL";
  return null;
}

const EPOCH_EVIDENCE_CHECKS = {
  "invite-token": (value) => checkInviteToken(value),
  "claim-token": (value) => checkClaimToken(value),
  "pix-envelope": (value) => checkPixEnvelope(value),
  "created-at": (value, now) => checkCreatedAt(value, now),
  "expires-at": (value, now) => checkExpiresAt(value, now),
};
/**
 * Validates nondeterministic epoch evidence for format and security
 * properties on one side. Evidence values are never compared across sides;
 * only these checks run, independently per side.
 *
 * @param {EpochEvidence[]} evidence
 * @param {number} [now] reference time in epoch milliseconds
 * @returns {string[]} one message per failure, empty when valid
 */
export function validateEpochEvidence(evidence, now = Date.now()) {
  const failures = [];
  for (const entry of evidence) {
    const check = EPOCH_EVIDENCE_CHECKS[entry?.format];
    if (!check) {
      failures.push(
        `${entry?.label ?? "unknown"}: unknown epoch evidence format ${JSON.stringify(entry?.format)}`,
      );
      continue;
    }
    const reason = check(entry.value, now);
    if (reason !== null) failures.push(`${entry.label}: ${reason}`);
  }
  return failures.sort(compareStrings);
}
const EPOCH_EVIDENCE_SPEC = [
  { label: "invite:token", kind: "token", format: "invite-token" },
  { label: "guest:claim:token", kind: "token", format: "claim-token" },
  { label: "user:alice:pix", kind: "ciphertext", format: "pix-envelope" },
  { label: "group:main:created-at", kind: "timestamp", format: "created-at" },
  { label: "guest:claim:expires-at", kind: "timestamp", format: "expires-at" },
];
const EPOCH_EVIDENCE_BY_LABEL = new Map(
  EPOCH_EVIDENCE_SPEC.map((entry) => [entry.label, entry]),
);

function epochEvidenceShapeFailures(evidence) {
  const failures = [];
  const seen = new Set();
  for (const entry of evidence) {
    const label = entry?.label;
    if (typeof label !== "string") {
      failures.push(`unknown evidence entry: missing label`);
      continue;
    }
    if (seen.has(label)) {
      failures.push(`${label}: duplicate epoch evidence label`);
      continue;
    }
    seen.add(label);
    const expected = EPOCH_EVIDENCE_BY_LABEL.get(label);
    if (expected === undefined) {
      failures.push(`${label}: unexpected epoch evidence label`);
      continue;
    }
    if (entry.kind !== expected.kind) {
      failures.push(`${label}: expected evidence kind ${expected.kind}, found ${String(entry.kind)}`);
    }
    if (entry.format !== expected.format) {
      failures.push(`${label}: expected evidence format ${expected.format}, found ${String(entry.format)}`);
    }
  }
  for (const expected of EPOCH_EVIDENCE_SPEC) {
    if (!seen.has(expected.label)) failures.push(`${expected.label}: missing epoch evidence`);
  }
  return failures.sort(compareStrings);
}

function epochIdentityNames(identities) {
  const names = new Map();
  for (const [name, value] of Object.entries(identities ?? {})) {
    if (typeof value === "string" && UUID_PATTERN.test(value) && !names.has(value)) {
      names.set(value, name);
    }
  }
  return names;
}

// Collapses random ids to symbolic names through one side's identity map. A
// uuid-shaped string with no mapping fails loudly: silently passing it
// through would compare base randomness against head randomness.
function normalizeEpochValue(value, names, label) {
  if (typeof value === "string") {
    const name = names.get(value);
    if (name !== undefined) return name;
    if (UUID_PATTERN.test(value)) {
      throw new Error(`${label}: unmapped uuid ${value} leaks randomness into a compared observation`);
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeEpochValue(item, names, label));
  }
  if (value !== null && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, normalizeEpochValue(item, names, label)]),
    );
  }
  return value;
}

function normalizeEpochObservations(observations, identities) {
  const names = epochIdentityNames(identities);
  return sortObservations(
    observations.map((observation) => ({
      label: observation.label,
      value: normalizeEpochValue(observation.value, names, observation.label),
    })),
  );
}

/**
 * Compares two independently seeded epoch sides label by label after
 * normalizing each through its own identity map. Unlike the upgrade
 * comparison this consults no intentional-upgrade exemptions: the pre-reset
 * tip already carries every fix, so any normalized difference is a parity
 * failure.
 *
 * @param {VerificationFixture} expected pre-reset side
 * @param {VerificationFixture} actual new-epoch side
 * @returns {string[]} one message per difference, empty when identical
 */
export function compareEpochObservations(expected, actual) {
  const failures = [];
  const expectedByLabel = new Map(expected.observations.map((observation) => [observation.label, observation]));
  const actualByLabel = new Map(actual.observations.map((observation) => [observation.label, observation]));
  for (const [label, observation] of expectedByLabel) {
    if (!actualByLabel.has(label)) {
      failures.push(`${label}: base=${JSON.stringify(observation.value)} head=missing`);
    }
  }
  for (const [label, observation] of actualByLabel) {
    if (!expectedByLabel.has(label)) {
      failures.push(`${label}: unexpected in head, head=${JSON.stringify(observation.value)}`);
    }
  }
  for (const [label, before] of expectedByLabel) {
    const after = actualByLabel.get(label);
    if (!after) continue;
    let beforeValue;
    let afterValue;
    try {
      beforeValue = normalizeEpochValue(before.value, epochIdentityNames(expected.identities), `base ${label}`);
      afterValue = normalizeEpochValue(after.value, epochIdentityNames(actual.identities), `head ${label}`);
    } catch (error) {
      failures.push(error.message);
      continue;
    }
    if (!isDeepStrictEqual(beforeValue, afterValue)) {
      failures.push(`${label}: base=${JSON.stringify(beforeValue)} head=${JSON.stringify(afterValue)}`);
    }
  }
  return failures.sort(compareStrings);
}

/**
 * Full epoch parity verdict for one pre-reset side against one new-epoch
 * side: evidence formats valid on both sides, observations identical after
 * normalization, catalogs completely equal.
 *
 * @param {EpochSideResult} base pre-reset side
 * @param {EpochSideResult} head new-epoch side
 * @param {{now?: number}} [options] reference time in epoch milliseconds
 * @returns {string[]} one message per failure, empty on parity
 */
export function compareEpochResults(base, head, options = {}) {
  const now = options.now ?? Date.now();
  return [
    ...epochEvidenceShapeFailures(base.evidence ?? []).map((failure) => `base evidence: ${failure}`),
    ...epochEvidenceShapeFailures(head.evidence ?? []).map((failure) => `head evidence: ${failure}`),
    ...validateEpochEvidence(base.evidence ?? [], now).map((failure) => `base evidence: ${failure}`),
    ...validateEpochEvidence(head.evidence ?? [], now).map((failure) => `head evidence: ${failure}`),
    ...compareEpochObservations(base, head),
    ...compareApplicationCatalogs(base.catalog, head.catalog),
  ].sort(compareStrings);
}

async function epochSingleRow(database, label, sql, params) {
  const result = await database.query(sql, params);
  if (result.rows.length !== 1) {
    throw new Error(`epoch evidence ${label}: expected one row, found ${result.rows.length}`);
  }
  return result.rows[0];
}

/**
 * Captures the nondeterministic values epoch validates but never compares:
 * the minted tokens, the stored pix wrap, and the run timestamps.
 *
 * @param {FixtureContext} context
 * @param {FixtureIdentityMap} identities
 * @returns {Promise<EpochEvidence[]>}
 */
async function collectEpochEvidence(context, identities) {
  const pix = await epochSingleRow(
    context.database,
    "user:alice:pix",
    "select pix_key_encrypted from public.users where id = $1",
    [identities["user:alice"]],
  );
  const group = await epochSingleRow(
    context.database,
    "group:main:created-at",
    "select created_at from public.groups where id = $1",
    [identities["group:main"]],
  );
  const claim = await epochSingleRow(
    context.database,
    "guest:claim:expires-at",
    `select expires_at from guest_credentials.claim_tokens where guest_id = $1
      order by created_at desc limit 1`,
    [identities["guest:main"]],
  );
  return [
    { label: "invite:token", kind: "token", format: "invite-token", value: identities["invite:token"] },
    { label: "guest:claim:token", kind: "token", format: "claim-token", value: identities["guest:claim:token"] },
    { label: "user:alice:pix", kind: "ciphertext", format: "pix-envelope", value: pix.pix_key_encrypted },
    { label: "group:main:created-at", kind: "timestamp", format: "created-at", value: group.created_at },
    { label: "guest:claim:expires-at", kind: "timestamp", format: "expires-at", value: claim.expires_at },
  ];
}

function isolateProjectConfig(config, projectId) {
  const projectIdLine = /^project_id[ \t]*=[ \t]*"[^"\r\n]*"[ \t]*$/m;
  const replacement = `project_id = "${projectId}"`;
  if (projectIdLine.test(config)) return config.replace(projectIdLine, replacement);
  return `${replacement}\n${config}`;
}

/**
 * Builds one epoch side on its own: full replay of that ref's chain in a
 * throwaway project, the shared fixture scenario, normalized observations,
 * evidence, and the application catalog.
 */
async function buildEpochSide(bin, { ref, files, role, expectedMajor, keep, artifactDirectory, cwd }) {
  const config = await gitOut(["cat-file", "blob", `${ref}:${CONFIG_PATH}`], cwd);
  const projectDir = await mkdtemp(join(tmpdir(), `verify-migrations-epoch-${role}-`));
  try {
    const migrationsDir = join(projectDir, "supabase", "migrations");
    await mkdir(migrationsDir, { recursive: true });
    await writeFile(
      join(projectDir, "supabase", "config.toml"),
      isolateProjectConfig(config, `verify-epoch-${role}-${basename(projectDir).slice(-6)}`),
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
            `the epoch ${role} server runs PostgreSQL ${actualServerMajor} but the refs declare ${expectedMajor}; a major version change needs its own tested toolchain PR`,
          );
        }
      }
      const context = buildFixtureContext(env, database);
      const seed = await seedVerificationFixture(context);
      return {
        catalog: await captureApplicationCatalog(database),
        identities: seed.identities,
        observations: normalizeEpochObservations(seed.observations, seed.identities),
        evidence: await collectEpochEvidence(context, seed.identities),
      };
    } finally {
      await database.end();
    }
  } finally {
    if (keep) {
      await writeFile(join(artifactDirectory, `project-dir-epoch-${role}.txt`), `${projectDir}\n`);
    } else {
      await run(bin, ["stop", "--no-backup"], { cwd: projectDir }).catch((error) => {
        console.error(`verify-migrations: supabase stop failed: ${error.message}`);
      });
      await rm(projectDir, { recursive: true, force: true });
    }
  }
}

/**
 * Runs the epoch transition check end to end and writes per-side catalog,
 * observation, and evidence artifacts.
 */
async function runEpochVerification({ bin, baseRef, headRef, baseFiles, headFiles, baseMajor, headMajor, artifactDirectory, keep, cwd }) {
  const base = await buildEpochSide(bin, {
    ref: baseRef, files: baseFiles, role: "base", expectedMajor: baseMajor, keep: false, artifactDirectory, cwd,
  });
  const head = await buildEpochSide(bin, {
    ref: headRef, files: headFiles, role: "head", expectedMajor: headMajor, keep, artifactDirectory, cwd,
  });
  for (const [role, side] of [["base", base], ["head", head]]) {
    await writeFile(
      join(artifactDirectory, `catalog-epoch-${role}.json`),
      `${JSON.stringify({ postgresMajor: side.catalog.postgresMajor, entries: side.catalog.entries }, null, 2)}\n`,
    );
    await writeFile(
      join(artifactDirectory, `observations-epoch-${role}.json`),
      `${JSON.stringify(side.observations, null, 2)}\n`,
    );
    await writeFile(
      join(artifactDirectory, `evidence-epoch-${role}.json`),
      `${JSON.stringify(side.evidence, null, 2)}\n`,
    );
  }
  const failures = compareEpochResults(base, head);
  if (failures.length > 0) throw new Error(failures.join("\n"));
  return { ...head.catalog, observations: head.observations };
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

async function applyHeadMigrations(bin, projectDir, cwd, baseFiles, headFiles, headRef) {
  const baseMaxVersion = baseFiles.reduce((max, file) => (file.version > max ? file.version : max), "");
  await writeMigrationBlobs(
    headRef,
    headFiles.filter((file) => file.version > baseMaxVersion),
    join(projectDir, "supabase", "migrations"),
    cwd,
  );
  try {
    await run(bin, ["migration", "up", "--local"], { cwd: projectDir });
  } catch (error) {
    throw new Error(`supabase migration up failed\n${error.stdout ?? ""}${error.stderr ?? ""}`);
  }
}

function buildFixtureContext(env, database) {
  const auth = { autoRefreshToken: false, persistSession: false };
  return {
    database,
    admin: createClient(env.api_url, env.service_role_key, { auth }),
    actors: {
      alice: createClient(env.api_url, env.anon_key, { auth }),
      bob: createClient(env.api_url, env.anon_key, { auth }),
      carol: createClient(env.api_url, env.anon_key, { auth }),
      outsider: createClient(env.api_url, env.anon_key, { auth }),
    },
  };
}

async function withLedgerFixture(body) {
  const server = await createServer({
    configFile: false,
    root: SCRIPT_ROOT,
    logLevel: "error",
    appType: "custom",
    resolve: { alias: { "@": join(SCRIPT_ROOT, "src") } },
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    return await body(await server.ssrLoadModule("/scripts/verify-ledger-fixture.ts"));
  } finally {
    await server.close();
  }
}

/**
 * Builds one throwaway project from a ref's own config and versioned SQL files,
 * hands its live database to `body`, and stops it unless `keep` asks the
 * caller's later CI steps to reuse it.
 */
async function withVerificationProject(
  { bin, ref, files, label, headMajor, keep, writeEnv, artifactDirectory, cwd },
  body,
) {
  const config = await gitOut(["cat-file", "blob", `${ref}:${CONFIG_PATH}`], cwd);
  const projectDir = await mkdtemp(join(tmpdir(), "verify-migrations-"));
  try {
    // The temp project carries only config.toml and the migration files; the
    // declarative schemas under supabase/schemas/ are intentionally absent,
    // the gate replays the frozen migration history.
    const migrationsDir = join(projectDir, "supabase", "migrations");
    await mkdir(migrationsDir, { recursive: true });
    await writeFile(
      join(projectDir, "supabase", "config.toml"),
      isolateProjectConfig(config, `verify-${label}-${basename(projectDir).slice(-6)}`),
    );
    await writeMigrationBlobs(ref, files, migrationsDir, cwd);

    await startProject(bin, projectDir);
    const env = await readProjectEnv(bin, projectDir);
    if (writeEnv) {
      await writeFile(join(artifactDirectory, "env.json"), `${JSON.stringify(env, null, 2)}\n`);
    }

    const database = new pg.Client({ connectionString: env.db_url });
    await database.connect();
    try {
      const actualServerMajor = await serverMajor(database);
      if (headMajor !== null && actualServerMajor !== headMajor) {
        throw new Error(
          `the replayed server runs PostgreSQL ${actualServerMajor} but the head declares ${headMajor}; a major version change needs its own tested toolchain PR`,
        );
      }
      return await body({ projectDir, env, database });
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

/**
 * Seeds the selected fixture into a base project, applies only the head's new
 * files, recaptures, and returns the upgraded catalog. At the reviewed ledger
 * transition the retirement guard runs first, so populated clear finance
 * stops the upgrade before any of the head's DDL.
 */
async function populatedUpgrade({ project, plan, apply, artifactDirectory }) {
  const context = buildFixtureContext(project.env, project.database);
  const upgrade = async (fixture) => {
    const seed = await fixture.seed(context);
    await writeFile(
      join(artifactDirectory, "observations.json"),
      `${JSON.stringify(seed.observations, null, 2)}\n`,
    );
    if (plan.baseSupportsClearRefusalFixture && plan.retiring.length > 0) {
      await assertRetirementRefusals(project.database, seed.identities["user:alice"], {
        locks: FINANCIAL_RETIREMENT_LOCKS,
        body: FINANCIAL_RETIREMENT_GUARD,
        pixCiphertext: PIX_FIXTURE_CIPHERTEXT,
      });
    }
    if (plan.retiring.length > 0) await assertFinancialRetirementEmpty(project.database);
    await apply(project.projectDir);
    const recaptured = await fixture.capture(context, seed.identities);
    const failures = fixture.compare(seed.observations, recaptured);
    if (failures.length > 0) throw new Error(failures.join("\n"));
    const catalog = await captureApplicationCatalog(project.database);
    catalog.observations = recaptured;
    return catalog;
  };
  if (plan.fixture === "ordinary") {
    return upgrade({
      seed: seedVerificationFixture,
      capture: captureVerificationFixture,
      compare: compareFixtureObservations,
    });
  }
  return withLedgerFixture((module) => upgrade({
    seed: module.seedLedgerVerificationFixture,
    capture: module.captureLedgerVerificationFixture,
    compare: (expected, actual) => compareLedgerObservations(expected, actual, plan),
  }));
}

/**
 * Runs one full verification mode and writes the artifacts.
 *
 * @param {VerificationOptions} options
 *   cwd scopes git operations and defaults to the process working directory
 * @returns {Promise<ApplicationCatalog & {observations?: Array<{label: string, value: unknown}>}>}
 * @throws {Error} with every accumulated failure message
 */
export async function verifyMigrations(options) {
  const { baseRef, headRef, mode, artifactDirectory, keep = false, trustedMainRef } = options;
  const cwd = options.cwd ?? process.cwd();
  if (mode !== "fresh" && mode !== "upgrade" && mode !== "epoch") {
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
  // A reset disconnects base from head on purpose, so append-only rules
  // cannot judge that one pair; it authorizes against the reviewed manifest
  // in immutable trusted main instead, never against a manifest the reset PR
  // supplies for itself. A caller that passes --trusted-main on a base which
  // already carries the new epoch is an ordinary extension, so the
  // append-only rules still apply to it.
  const manifest =
    mode === "epoch" || trustedMainRef !== undefined
      ? readTrustedResetManifest(trustedMainRef, { cwd })
      : null;
  const baseMap = new Map(
    baseFiles.map((file) => [file.path, { blob: file.blobOid, mode: file.mode }]),
  );
  const resetTransition = manifest !== null && !carriesEpoch(baseMap, manifest.new);
  const failures = resetTransition
    ? epochAuthorizationFailures(manifest, baseFiles, headFiles)
    : validateMigrationHistory(baseFiles, headFiles);
  const baseMajor = await postgresMajor(baseRef, { cwd });
  const headMajor = await postgresMajor(headRef, { cwd });
  if (baseMajor !== null && headMajor !== null && baseMajor !== headMajor) {
    failures.push(
      `a major version change needs its own tested toolchain PR: ${baseRef} has major_version ${baseMajor}, ${headRef} has ${headMajor}`,
    );
  }
  if (failures.length > 0) throw new Error(failures.join("\n"));
  const plan = mode === "epoch" ? null : selectVerificationFixture(baseFiles, headFiles, options.transitionVersions);
  bin = await pinnedSupabaseCli();

  if (mode === "epoch") {
    bin = await pinnedSupabaseCli();
    await mkdir(artifactDirectory, { recursive: true });
    return runEpochVerification({
      bin, baseRef, headRef, baseFiles, headFiles, baseMajor, headMajor,
      artifactDirectory, keep, cwd,
    });
  }
  await mkdir(artifactDirectory, { recursive: true });
  const project = { bin, headMajor, artifactDirectory, cwd };
  const apply = (projectDir) => applyHeadMigrations(bin, projectDir, cwd, baseFiles, headFiles, headRef);
  // At the reviewed transition the fresh gate also upgrades a populated base;
  // that project stops before the fresh one starts on the same ports.
  const upgraded = mode === "fresh" && plan.retiring.length > 0
    ? await withVerificationProject(
      { ...project, ref: baseRef, files: baseFiles, label: "transition", keep: false, writeEnv: false },
      (base) => populatedUpgrade({ project: base, plan, apply, artifactDirectory }),
    )
    : null;
  return withVerificationProject(
    {
      ...project,
      ref: mode === "fresh" ? headRef : baseRef,
      files: mode === "fresh" ? headFiles : baseFiles,
      label: mode,
      keep,
      writeEnv: true,
    },
    async (built) => {
      const catalog = mode === "fresh"
        ? await captureApplicationCatalog(built.database)
        : await populatedUpgrade({ project: built, plan, apply, artifactDirectory });
      // Artifact contract: the catalog keeps the major the live server
      // reported (never the configured one), so compare catches a stack
      // replayed on the wrong PostgreSQL release.
      await writeFile(
        join(artifactDirectory, "catalog.json"),
        `${JSON.stringify({ postgresMajor: catalog.postgresMajor, entries: catalog.entries }, null, 2)}\n`,
      );
      if (upgraded !== null) {
        const drift = compareApplicationCatalogs(catalog, upgraded);
        if (drift.length > 0) {
          throw new Error(drift.map((failure) => `fresh vs upgraded transition catalog: ${failure}`).join("\n"));
        }
      }
      return catalog;
    },
  );
}

const USAGE = `usage:
  node scripts/verify-migrations.mjs fresh   --base <ref> --head <ref> --artifacts <dir> [--keep]
  node scripts/verify-migrations.mjs upgrade --base <ref> --head <ref> --artifacts <dir> [--keep]
  node scripts/verify-migrations.mjs epoch   --base <ref> --head <ref> --trusted-main <ref> --artifacts <dir> [--keep]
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
  if (mode !== "fresh" && mode !== "upgrade" && mode !== "epoch" && mode !== "compare") {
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
    const flags = parseArgs(rest, ["base", "head", "artifacts", "trusted-main"], ["keep"]);
    const baseRef = flags.get("base");
    const headRef = flags.get("head");
    const trustedMainRef = flags.get("trusted-main");
    const artifactDirectory = flags.get("artifacts");
    if (!baseRef || !headRef || !artifactDirectory) {
      throw new Error("fresh, upgrade, and epoch require --base, --head, and --artifacts");
    }
    if (mode === "epoch") {
      const extension = await epochExtensionFailures({
        baseRef,
        headRef,
        trustedMainRef,
      });
      if (extension !== null) {
        if (extension.length > 0) throw new Error(extension.join("\n"));
        console.log(
          "OK: the base already carries the reviewed epoch and head only extends it; " +
            "the reset transition was verified on the reset PR",
        );
        return 0;
      }
    }
    const artifacts = resolve(artifactDirectory);
    await verifyMigrations({
      baseRef,
      headRef,
      trustedMainRef,
      mode,
      artifactDirectory: artifacts,
      keep: flags.has("keep"),
    });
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
