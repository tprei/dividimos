# Contributing

This project values small, reviewable changes. The goal is not just to make code work, but to keep the codebase understandable enough that humans can stay in charge of it.

## Branches And Pull Requests

- `main` is protected.
- Changes enter `main` only through pull requests.
- Pushing non-`main` branches is fine.
- Every PR must be human reviewed before merge.
- AI review automation is welcome, but it never replaces human review.
- PRs must pass CI before merge.

## PR Size

The lines a person has to review should stay under 1,000 per PR. The limit protects the review of business logic, so changes nobody reviews line by line don't count:

- Generated code, lockfiles and snapshots.
- Files that moved or were renamed without other edits.
- Import paths and symbol names rewritten because of a move or rename.

A PR made mostly of those changes may be any size. Its description says which part is mechanical, how it was produced, and which check covers it, so the reviewer knows what to read and what to skip.

If the part people review would exceed the limit, split it into several PRs. Prefer stacked PRs when the changes naturally depend on each other.

## Stacked Diffs

Stacked diffs are encouraged for larger work because they preserve review quality while still letting us move quickly.

Use the standard workflow in `agent-guidance/writing/STACKED_DIFFS.md`. The GitHub-visible PR structure is the standard. Graphite CLI is the preferred helper when available, especially for coding agents, but plain Git is fine when it produces the same branch shape, PR titles, and PR descriptions.

Merging and cleanup follow "Merging And Branch Cleanup" in `agent-guidance/writing/STACKED_DIFFS.md`: merges are human-authorized, one PR at a time from the bottom up; never `gh pr merge --delete-branch`/`-d` — deleting a base branch auto-closes the child PRs targeting it; after each merge, restack, resubmit, and verify the remaining PR bases before the next merge; and query GitHub for open PRs targeting a branch before deleting it.

## CI

CI is the main feedback loop for preventing regressions. Most checks run on every pull request and on every push to `main`. On pull requests, a new push cancels the earlier runs that are still queued or running (`concurrency` grouped by workflow and PR number). Pushes to `main` are never cancelled.

On pull requests, `ci.yml`, `integration.yml`, `synthetic.yml`, `design.yml` and `webkit-crypto.yml` start by running `scripts/ci-scope.mjs`, which reads the changed files and decides whether the job can be affected. When it can't, the remaining steps are skipped and the job passes, so the required check passes too. A file no rule in that script matches runs every job, and so do pushes to `main`. On a PR stacked on another branch the script skips nothing, because the PR keeps its checks when it is retargeted to `main`; only the mid-stack rule in the list below applies there. The two rules worth remembering: docs run nothing (except `TESTING.md`, which a unit test reads), and changes under `src/*/ui` skip the integration and WebKit crypto jobs. `scripts/ci-scope.test.mjs` fails when a job's tests import a file its rules would skip. Docs can only run nothing because `globals.css` limits Tailwind to scanning `src/`; without that, a class name in a Markdown file reaches the build.

Draft PRs skip `integration.yml` and `synthetic.yml`. Marking the PR ready for review starts both. On a draft neither workflow reports its required check name (`integration`, `synthetic`), so GitHub keeps the merge blocked until the runs on the ready PR pass. That is why the name of each summary job is an expression: a skipped job that reports the required name counts as a pass.

CI currently runs:

- `npm run lint` — ESLint with `--max-warnings 0` (`.github/workflows/ci.yml`).
- `npm run format:check` — Prettier on the TypeScript in `src/` (`.github/workflows/ci.yml`).
- `npm test` — unit tests via Vitest: `*.test.ts` under `node`, `*.test.tsx` under happy-dom (`.github/workflows/ci.yml`).
- `npx tsc --noEmit` — type check (`.github/workflows/ci.yml`).
- Script tests (`.github/workflows/ci.yml`): `node --test` runs the Node tests for the migration checks, the ambient reporter and Telegram sink, the push-preview worker build script, and the rules in `scripts/ci-scope.mjs`.
- `npm run test:integration` — integration tests against a fresh local Supabase instance, verifying the ledger RPC layer: membership checks, stale-version rejection, and constraints. Two jobs split the files (`.github/workflows/integration.yml`).
- The synthetic, integration and design suites are split across jobs, and each workflow ends in one job (`synthetic`, `integration`, `Design catalog examples`) that passes only when every split passed. Those are the names the `main` ruleset requires, so the number of splits can change without touching the ruleset.
- In a stack, those three suites and WebKit crypto run only on the PR based on `main` and on the top PR, which holds every change in the stack (`.github/workflows/stack-position.yml`). On the PRs in between they are skipped, and GitHub shows a skipped check as passed.
- `npm run test:synthetic`: Playwright synthetic E2E tests against local Supabase and a production build of the app (`npm run build` + `npm run start`), on PRs and on `main` alike. Two jobs share the Desktop Chrome and Pixel 5 projects and three share iPhone 13 (WebKit), whose tests take over twice as long. Each job asserts `/api/dev/login` answers 404 on that production server, so dev login can never be what makes the suite pass (`.github/workflows/synthetic.yml`).
- Migration verification (`.github/workflows/migrations.yml`): `scripts/verify-migrations.mjs` replays the complete migration directory on independent fresh databases, compares the catalog and managed overlay of a baseline replacement, regenerates `src/shared/backend/database.ts` from the resulting catalog, runs the integration contract suite, and checks database security invariants. Its Node tests live in `scripts/verify-migrations.test.mjs`.
- Nightly, `npm run test:soak` and `npm run test:soak:integration` replay the property-based ledger tests at high run counts with the run id as the fast-check seed, and a failure opens a `soak-failure` issue carrying that seed (`.github/workflows/soak.yml`). Pull requests run the same properties at a fixed seed and low run count, so they stay deterministic.
- Database security invariants (`scripts/check-database-invariants.mjs`, run by the replay job): after the migrations replay, the effective schema is read back and the check fails, naming the object, if an application table has RLS off, carries a policy, grants anything to `anon`, `authenticated` or `PUBLIC`, or if a `SECURITY DEFINER` function lacks a pinned `search_path` or has an unreviewed owner. Exceptions live in `supabase/security-allowlist.json`; deleting that file fails the check rather than skipping it.
- Migration history (`.github/workflows/migration-history.yml`): any migration already present on the base branch is frozen, so editing, deleting, renaming or chmod-ing one fails. New migration files need a unique 14-digit timestamp that sorts after the base's greatest version; duplicate versions (even with different suffixes), backdated additions and nonconforming names all fail. Replacing applied history wholesale is authorized only by an exact path/blob manifest at `supabase/migrations-reset-manifest.json` read from the pinned trusted `main` commit, introduced by a maintainer-reviewed gate PR; nothing a PR head can write authorizes a reset. The workflow and the checker are checked out from an explicitly pinned `main` commit, never from the PR's base branch, which for a stacked PR is an unmerged parent, and the PR head is read as git data only, so a PR cannot alter the gate that judges it.
- A PR that changes `.github/workflows/`, `scripts/ci-scope.mjs`, `scripts/check-migration-history.mjs`, `supabase/config.toml`, or `supabase/migrations-reset-manifest.json` fails that gate until a maintainer reviews it and adds the `trusted-ci-change` label.
- New migration safety (`scripts/check-migration-safety.mjs`, run by the `migration-safety` job before the replay jobs spend forty minutes): every file added under `supabase/migrations/` is read as text and checked for a descriptive two-word slug, DDL kept out of backfill files, no volatile default on `ADD COLUMN`, constraints added `NOT VALID`, `SET NOT NULL` behind a validated check, a `lock_timeout` preamble on any file carrying table DDL, and a `-- supersedes: <signature> introduced <version>` directive on any `DROP FUNCTION` or destructive column change, naming a version already applied on the base branch. Files already present in the base tree are never reported, so the frozen history stays frozen. Function bodies are masked by dollar-quote tag before any rule runs, so a body that contains `UPDATE` or `ALTER` is not mistaken for DDL. Tests live in `scripts/check-migration-safety.test.mjs`. There is no exception file and no suppression comment: a rule that fires has a safe formulation, and an author who cannot find one escalates instead of silencing it.
- `npm run build` — production build on every PR, since `tsc` accepts code the build rejects (`.github/workflows/ci.yml`).
- Android compile on every PR that touches `android/**`, `native-shell/`, `capacitor.config.ts`, `package.json`, `package-lock.json`, or the workflow: `cap sync android` plus a debug assemble, with no signing secrets. Other PRs skip it, since the app loads the web build from production and the bundled `native-shell/` only holds the fallback page. The signed release AAB still builds on every push to `main` (`.github/workflows/android.yml`).
- iOS compile on every PR that touches `ios/**`, `native-shell/`, `capacitor.config.ts`, `package.json`, `package-lock.json`, `scripts/ios-verify-app.sh`, `scripts/ios-verify-release.sh`, or the workflow: `npm run lint:swift` (`swift-format lint --strict` with the pinned Xcode 26.6 toolchain and `ios/.swift-format`), `cap sync ios` with the pinned Xcode and CocoaPods, a failure if that sync changes the committed Podfile, Podfile.lock, or Xcode project, then an unsigned Release simulator build checked by `scripts/ios-verify-app.sh`. The same workflow's `release` job signs, verifies, and uploads to TestFlight only when a maintainer dispatches it from `main` and the `ios-release` environment's required reviewers approve. The runbook is under "iOS release" in "Mobile builds and releases" (`.github/workflows/ios.yml`).
- `ambient.yml` runs the synthetic probes against production every 6 hours. See "Ambient Tests (production canaries)" in `TESTING.md`.
- `retarget-stack.yml` runs when a PR merges and points the child PRs of its stack at the base of the merged PR.

Prettier lays out the TypeScript in `src/`, at 120 columns. Run `npm run format` after editing it. If CI still rejects a file, run it again, because a few files settle on the second pass.

The lint step rejects hand-rolled object shape guards in TypeScript. Decode outside data with a boundary schema; use typed discriminants or concrete class checks inside the app.

Do not merge failing CI because "it is probably unrelated" without a clear human decision recorded on the PR.

## Tests

Tests should prove behavior, not decorate coverage reports. Dividimos has three test layers — unit, integration, and synthetic (E2E). `TESTING.md` is the source of truth for what each layer covers, how to run it, and the fixtures and helpers available. Do not duplicate coverage across layers.

Good tests:

- Assert user-visible or domain-visible behavior.
- Use clear arrange/act/assert structure.
- Avoid depending on execution order.
- Avoid shared mutable state between tests.
- Prefer a few high-value tests over many brittle tests.

Avoid tests that only verify mocks, implementation details, or framework wiring without proving product behavior.

Choose the highest test layer needed to prove the product risk before opening a PR:

- Unit tests (`*.test.ts` / `*.test.tsx`, run with `npm test`) for pure logic and component rendering — currency math, debt simplification, Pix EMV encoding, store logic.
- Integration tests (`src/test/database/**/*.integration.test.ts` for the database, and `*.integration.test.ts` beside the module for client code, run with `npm run test:integration` against local Supabase after `supabase db reset`) for database behavior — RPC functions (`append_expense_version`, `append_settlement`, `append_settlement_void`, `bootstrap_ledger`, `get_ledger_since`), stale-version rejection (`stale_version`), zero-policy RLS (tables reject direct access), and constraints. Wrap them in `describe.skipIf(!isIntegrationTestReady)` so they skip when env vars are absent.
- Synthetic tests (`e2e/synthetic/*.spec.ts`, run with `npm run test:synthetic`) for end-to-end user journeys through the real UI, API routes, auth, and database, seeded per-test via `SeedHelper`.

**Migration changes with semantic logic must be covered by integration tests.** Any new or changed RPC, realtime topic, trigger, or constraint in `supabase/migrations/` needs behavior coverage in `*.integration.test.ts` — happy path, denial for non-members, and the edge cases the SQL specifically guards. Fresh replay and security checks prove that the SQL applies and the effective permissions are safe; they do not exercise product behavior.

Run `npm test`, `npm run test:integration`, and `npm run test:synthetic` locally when touching the surfaces above, and call that out in the PR validation notes when local Supabase is unavailable.

## Domain-Driven Design

Respect DDD principles, scaled to a small codebase:

- Use product language in code: expense, group, balance, settlement, share, payer, item, pix key, handle, user.
- Keep domain rules out of API routes, RPC functions, and UI components. Pure domain math (currency, simplification, Pix encoding) lives in the `domain` folder of its context and in `src/shared/kernel`.
- Keep infrastructure concerns at the edges.
- Make boundaries visible through modules, not through excessive abstraction.
- Do not introduce generic service layers unless they clarify domain behavior.

## Dependencies

New dependencies need a short justification in the PR description.

JavaScript dependencies are managed with npm. Run `npm install` from the repo root to install packages and set up the pre-commit hook (`prepare` sets `core.hooksPath .githooks`), and keep `package-lock.json` committed.

Before adding a dependency, ask:

- Can the standard library or existing stack solve this clearly?
- Does this make code easier to review?
- Does this increase operational burden?
- Does this weaken sovereignty or data ownership?

Avoid dependencies that introduce hidden services, unnecessary global state, or large framework conventions.

## Frontend Review Rules

- Keep screens and components small and readable.
- Keep business logic out of JSX.
- Put Supabase and API calls in the `application` and `infrastructure` folders of a context, never in `ui`.
- Use design tokens and shadcn/ui primitives.
- Do not scatter raw colors, spacing, or typography.
- Do not add animation, state, or UI libraries without a clear reason.
- All hooks must run before any early returns.
- Never use `eslint-disable` comments. Fix the underlying code.
- Keep user-facing copy in PT-BR.
- Money is integer centavos in the store and types. In the database it exists only inside `*_ct` ciphertext columns, which the server never reads. Never floating point for arithmetic.
- Short contextual actions, menus and notification previews use the anchored popover; dialogs are for substantial input or QR content; there are no drawers or bottom sheets.
- Read viewport geometry from `useAppViewport`'s CSS properties instead of measuring the viewport again, and never add a second keyboard offset.
- Editable text is 16px or larger on mobile, touch targets 44px or larger, and nothing disables pinch zoom.
- Wizard footers stay in normal flow; pull-to-refresh stays on the allowlisted list routes.
- A reusable component has examples in the catalog at `/design`; changing the component changes its `<component>.examples.tsx`, and `npm run test:design` passes.
- A page has filled, empty and loading previews in `src/app/design/screens/pages.ts`; changing what a page shows changes its previews.
- A UI change carries before/after screenshots at 360x740, 390x844, and 430x932 per `agent-guidance/VISUAL_CHANGES.md`. A keyboard claim needs a real device, not a shortened viewport.

## Backend Review Rules

- Keep API route handlers thin. Push behavior into the context's `domain` and `server` functions or Supabase RPC.
- Every table has RLS enabled with zero policies and no `anon`/`authenticated` grants. All access goes through `SECURITY DEFINER` RPCs that check membership.
- Balances are never stored. The server keeps only facts (`ledger_expense_versions`, `ledger_settlements`, `ledger_membership_facts`), appended by ledger RPCs; expense versions are appended with `p_expected_version_no`, so a concurrent edit fails with `stale_version`. Each device folds the facts into its own balances. Never add a balance table or write derived totals from client code or ad-hoc SQL.
- Keep validation and domain decisions in RPC functions or a context's `domain` folder, not in route handlers.
- Migrations are the database source of truth: add a new timestamped file under `supabase/migrations/`, write complete schema and function definitions there, and replay the committed history with `supabase db reset --local`. Never edit, rename, or delete a migration that has landed on `main` or was applied to a shared database. Use `gen_random_uuid()`, not `uuid_generate_v4()`.
- Applying migrations to production is a human-only, three-step flow, described in "Applying database changes" below. CI never pushes migrations.
- Agents never run the commands listed under "Destructive Operations" in `AGENTS.md`.
- Return clear errors without leaking internals.
- Do not add background workers, Redis, queues, or search services until the product need is real.

### Applying database changes

After a reviewed migration reaches `main`, a person applies it from a checkout linked to production:

```bash
npm run db:assert-ref                  # fails if the link is not the production project; the error explains how to link
supabase db push --linked --dry-run    # read the plan
supabase db push --linked              # applies
```

`supabase db push` applies the migrations that are not yet in the target project's history. It does not swap an existing database for a new baseline. When the whole history is replaced, use a new, isolated Supabase project, replay the entire migrations directory there, check the catalog and the integration suite, and only then point the deployment at that project. Never run the old sequence and the new one against the same database.

A replacement that only regroups the same statements into different files is the exception: once the replacement job proves the catalog identical, the existing database needs no SQL, only its history. `supabase migration repair --status applied <new versions> --linked` records the new versions without running them. Read the version list back before running it, never reach for `db push --include-all` instead, and confirm with `supabase migration list --linked` that local and remote match.

Agents never run these commands.

## Operations

### Production configuration

The names of environment variables and secrets are listed in the README under "Configuração de produção" (Production configuration), and this section explains how each provider is set up.

Supabase (region `sa-east-1`):

- Providers in use: Google and Apple.
- `site_url = https://www.dividimos.ai`. The redirect list is in Dashboard > Authentication > URL Configuration.
- Google provider: the authorized Client IDs include the web client and the iOS client.
- Apple provider: the Client IDs include the bundle `ai.dividimos.app`. Native sign-in with an ID token uses neither a Services ID nor a client secret. The server-to-server notifications field stays empty, because Supabase does not support them.
- "Manual linking" must be enabled in Authentication > Providers to connect Apple and Google to the same account. Without it, the app shows that the connection is unavailable.
- Supabase also links identities that share the same verified email. Someone whose Apple sign-in uses the same email as their Google account ends up in the same account.
- JWT signing: ES256 is in use. The legacy HS256 key stays active because `e2e/seed-helper.ts` generates HS256 sessions for the synthetic tests (`mintAccessToken`).

Google OAuth has one web client ID in the GCP project, used for web login and Android. It also has one iOS client with the bundle `ai.dividimos.app`. Its ID goes in `NEXT_PUBLIC_GOOGLE_IOS_CLIENT_ID`, a Vercel environment variable. Its reversed scheme, `com.googleusercontent.apps.<id>`, goes in the GitHub Actions variable `IOS_GOOGLE_URL_SCHEME` for the iOS build.

The App ID `ai.dividimos.app` has Sign in with Apple, Push Notifications and Associated Domains enabled, and there is a Sign in with Apple key. These values come from that key:

| Name | What it holds |
|------|---------------|
| `APPLE_TEAM_ID` | Team ID |
| `APPLE_SIGN_IN_KEY_ID` | Key ID |
| `APPLE_SIGN_IN_PRIVATE_KEY` | Contents of the `.p8` file |

The key does not expire. The client secret that talks to Apple is an ES256 JWT minted on every request, valid for at most 5 minutes, so there is no rotation task every six months. This key is what lets the server revoke Apple's authorization when an account is deleted. Without it, deleting an account that signed in with Apple stops halfway, and the deletion can be retried.

Firebase has one Android app and one iOS app (`ai.dividimos.app`) in the same project, for FCM. The Firebase iOS app holds the Apple APNs key (Authentication key `.p8`). That key serves both the development and the production environment.

### Server secret keyset

`SERVER_SECRET_KEYS` is a JSON keyset that encrypts the Apple credentials and the push subscriptions stored in the database. Its format is `{"active":"k1","keys":{"k1":"<64 hex>"}}`.

Ciphertext already in the database opens only with the key that encrypted it. `scripts/dev-setup.sh` therefore reuses the keyset in `.env.local` and never generates another one over it. If the keyset there is missing or malformed, the script stops. Passing `--reset-server-secret-keys` makes the script generate another keyset and abandon what was already encrypted with the old one.

To rotate the key in production:

1. Add the new key to `keys`.
2. Point `active` at the new key id.
3. Remove the old key only once no row uses its id any more.

While the old key is missing, account deletion for an account whose Apple credential was encrypted by that key returns 503, and push for those subscriptions fails.

### Dev login

Programmatic login needs two conditions: `NODE_ENV=development` (or `test`), and `DEV_LOGIN_SECRET` set to some value. The caller sends that same value in the `x-dev-login-secret` header. Only emails on `@test.dividimos.local` are accepted.

```bash
curl -X POST http://localhost:3000/api/dev/login \
  -H 'Content-Type: application/json' \
  -H 'x-dev-login-secret: your-local-secret' \
  -d '{"email": "alice@test.dividimos.local"}'
```

The endpoint creates the user if it does not exist, and the response sets the session cookies. Production never sets `DEV_LOGIN_SECRET`, so the route answers 404 even if `NODE_ENV` is set wrong.

### Abuse reports

Reports about messages and profiles arrive in the same Telegram chat that the ambient alerts use. A person must copy the existing values of `ALERT_TELEGRAM_BOT_TOKEN` and `ALERT_TELEGRAM_CHAT_ID` into the Vercel environment variables and make a new deploy. Never use the `NEXT_PUBLIC_` prefix on these variables. The ambient alerts read their own copies, `AMBIENT_TELEGRAM_BOT_TOKEN` and `AMBIENT_TELEGRAM_CHAT_ID`, from the `ambient` GitHub environment.

A report only shows as sent in the app after Telegram accepts the notice and the server records `notified_at`. If sending fails, the app shows the error and lets the user retry with the same report. A failure between sending and recording receipt can repeat the notice in Telegram. Check the report id, and do not treat a repeated notice as a new report.

If sending fails for a temporary reason (network, rate limit, or Telegram being down), the app keeps the report filled in and offers to resend the same one. Permanent errors, such as the message no longer existing or the reporter no longer being in the group, clear the fields and do not offer a resend.

We review abuse reports within 24 hours, the deadline promised in the Terms of Use and in the App Review notes, and requests sent to `contato@dividimos.ai` within 7 days. Check the queue more than once a day. A Telegram notice does not replace review in the dashboard.

1. In the Supabase Dashboard, open Table Editor > `public.reports`. Filter `status = open` and sort by `created_at`, oldest first. Also check the rows with an empty `notified_at`: they were saved, but the app has not yet confirmed that the notice was delivered.
2. Check `reporter_id`, `target_user_id`, `message_id`, `reason`, `details` and `message_snapshot`. The snapshot is evidence restricted to the team, not text to repost. It can stay stored after the original message is deleted or the profile is anonymized. Do not share access to the dashboard or the moderation chat with ordinary users.
3. To erase the text of a message confirmed as abusive, check the report's `message_id` and run the following in the SQL Editor, replacing the UUID:

   ```sql
   select public.erase_chat_message('UUID-OF-THE-MESSAGE'::uuid);
   ```

   This keeps the message as “Mensagem apagada”, preserves the author, and does not change accounts, payments or balances. Deleting the author's account is a separate flow. Do not use DELETE on the messages table as a moderation tool.
4. To suspend someone, check `target_user_id` and open Authentication > Users in Supabase. Open that user and use the ban action, choosing the duration that fits the case. Do not use Delete user to suspend. An Auth ban may not immediately invalidate an access token that was already issued. Check the session expiry before you claim that all access has been stopped.
5. Record the decision in the SQL Editor:

   ```sql
   select public.resolve_report('UUID-OF-THE-REPORT'::uuid, 'resolved', 'Mensagem removida após revisão.');
   ```

   If the review requires no action, use `dismissed` and write the reason. The note is required. Resolving a report does not erase a message or ban anyone automatically. Those actions are separate, and each needs to be checked.

The report, delivery-confirmation, and resolution functions cannot be run by the browser roles. Do not expose the service role in the app. Do not set `notified_at` by hand to hide a failed send.

## Mobile builds and releases

### Universal links (iOS)

Once the association is live, the iPhone opens `https://www.dividimos.ai` links directly in the app instead of the browser. The server publishes the association at `GET /.well-known/apple-app-site-association` (`src/app/.well-known/apple-app-site-association/route.ts`), with no redirect and no login. It mirrors the paths of the Android `autoVerify` intent filters (`android/app/src/main/AndroidManifest.xml`): `/join/*`, `/claim`, `/u/*` and `/room/*`. Do not add a generic wildcard or any `/auth` or `/api` path to that list.

The endpoint returns 200 only when `APPLE_APP_ID_PREFIX` is set in Vercel to the 10-character App ID Prefix (`^[A-Z0-9]{10}$`) of the App ID `ai.dividimos.app`. That is the "App ID Prefix" value under Identifiers in the Apple developer portal, which is not always the Team ID. Without the variable, or with a value outside that format, the endpoint returns 404 and the association stays off instead of publishing a fake `appID`.

Maintenance step (done by a person): register the App ID `ai.dividimos.app` with Associated Domains enabled in the Apple developer portal, copy the prefix, and set `APPLE_APP_ID_PREFIX` in Vercel. The next deploy publishes the AASA file, and Apple starts validating the domain from time to time. The app declares `applinks:www.dividimos.ai` in the `com.apple.developer.associated-domains` entitlement and the custom scheme `dividimos` as a URL type. The Android endpoint (`/.well-known/assetlinks.json`) stays the same and must not be removed.

### Privacy manifest (iOS)

`ios/App/App/PrivacyInfo.xcprivacy` declares the required reason APIs and the data types the app collects. Maintenance rules:

- **New native SDK (pod) needs a new audit.** Large SDKs often ship their own `PrivacyInfo.xcprivacy` inside the pod (Firebase, GoogleSignIn, Alamofire, and others). Anything a pod does not ship must be covered by the app's manifest. Before you close the audit, grep the pod's sources for `UserDefaults`, `systemUptime`, `mach_absolute_time`, `volumeAvailableCapacity`, `statvfs`, `activeInputModes`, `creationDate` and `modificationDate`. Each of these categories is a declaration with an Apple reason code.
- **Check the Xcode report before you upload.** Product > Archive, then right-click the archive and choose Generate Privacy Report. The report shows the app's manifest merged with every SDK's manifest. Anything wrong there becomes a rejection or an email from App Store Connect.
- **New collected data means updating the manifest and the Privacy Policy together.** The `NSPrivacyCollectedDataTypes` entries mirror the data inventory in the Privacy Policy. Apple's entries must match what the app actually processes.
- **Permissions.** The `Info.plist` declares the camera (receipt or group photo, and the invite QR code), the microphone and speech recognition (voice expense entry), and the two photo keys (`NSPhotoLibraryUsageDescription` and `NSPhotoLibraryAddUsageDescription`). On iOS, picking a gallery photo uses the system picker through the WebView's `<input type="file">`, which does not ask for photo access. The picker in `@capacitor/camera` would ask for full library access before it opens (`picksGalleryNatively` in `src/shared/device/camera.ts`). The app never reads or writes the gallery on its own. But the plugin refuses any `getPhoto` call, including the camera one, when either photo key is missing, so both keys exist and their text says so. The app declares no contacts, location or tracking keys on iOS, and `scripts/ios-verify-app.sh` rejects those keys.
- **Permission denied.** iOS asks for each permission only once. After a denial, the only way back is the app's page in the Settings app. When the camera (receipt or QR code), or the microphone and speech recognition, are denied, the app says so and shows the button “Abrir Ajustes”. That button navigates to `app-settings:` (`src/shared/device/app-settings.ts`). Capacitor passes that URL to the system from outside the app. Android and web keep their earlier messages.

### Android build and secrets

Pull requests that change Android (same paths as the Android item in the CI list above) build only a debug build, with no signing secrets. Pushes to `main` produce a signed release AAB from the Capacitor native Android project. The PR build fails if the merged manifest declares any advertising ID permission. The `plugins.SocialLogin.providers` setting in `capacitor.config.ts` is what keeps the Facebook SDK out of the build.

**Secrets required by the release job:**

| Secret | Contents |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | Release keystore (`.jks`) in Base64 |
| `KEYSTORE_STORE_PASSWORD` | Keystore password |
| `KEYSTORE_KEY_ALIAS` | Key alias |
| `KEYSTORE_KEY_PASSWORD` | Key alias password |
| `GOOGLE_SERVICES_JSON` | `google-services.json` in Base64, for FCM and Google sign-in. The release job fails without it. |

**versionCode**: uses `github.run_number`, which always increases. `versionName` is `1.0.<run_number>`. To publish on the Play Store, switch to tag-based versioning.

**Build output**: the signed AAB is uploaded as an artifact named `app-release-<run_number>`, kept for 7 days.

### iOS release

The `release` job runs only through **Run workflow** on `main` (`workflow_dispatch`). It waits for approval from a reviewer of the `ios-release` environment. The signing secrets exist only in that environment, so no PR sees them, and the workflow does not use `pull_request_target`. The job fails before it compiles if any item below is missing, if the profile is not an App Store profile, if the profile belongs to another team, or if the project stops reading the variables that the job passes.

**Prerequisites (one person, in Apple Developer and App Store Connect):** an Apple Developer Program account; the App Group `group.ai.dividimos.app`; the App ID `ai.dividimos.app` with Sign in with Apple, Push Notifications, Associated Domains, and that App Group enabled; the App ID `ai.dividimos.app.share` (the share extension) with only the App Group enabled; the app created in App Store Connect; an Apple Distribution certificate exported as `.p12`; two App Store distribution profiles that use that certificate, one for each App ID; and an App Store Connect API key with the Developer role, which is enough to upload builds.

**Configuring the `ios-release` environment** (Settings > Environments, with required reviewers and only the `main` branch allowed):

| Kind | Name | Contents |
|---|---|---|
| Variable | `IOS_TEAM_ID` | Team ID |
| Variable | `APPLE_APP_ID_PREFIX` | App ID prefix, the same value as in Vercel |
| Variable | `IOS_GOOGLE_URL_SCHEME` | Google's inverted iOS client ID, `com.googleusercontent.apps.<id>` |
| Secret | `IOS_DISTRIBUTION_CERTIFICATE_P12_BASE64` | Distribution `.p12` in Base64 |
| Secret | `IOS_DISTRIBUTION_CERTIFICATE_PASSWORD` | `.p12` password |
| Secret | `IOS_PROVISIONING_PROFILE_BASE64` | Provisioning profile of `ai.dividimos.app` in Base64 |
| Secret | `IOS_SHARE_PROVISIONING_PROFILE_BASE64` | Provisioning profile of `ai.dividimos.app.share` in Base64 |
| Secret | `IOS_GOOGLE_SERVICE_INFO_PLIST_BASE64` | `GoogleService-Info.plist` of the Firebase iOS app, in Base64 |
| Secret | `APP_STORE_CONNECT_API_KEY_ID` | App Store Connect API key ID |
| Secret | `APP_STORE_CONNECT_API_ISSUER_ID` | App Store Connect issuer ID |
| Secret | `APP_STORE_CONNECT_API_KEY_P8_BASE64` | App Store Connect API key (`.p8`) in Base64 |

Generate Base64 values with `base64 -i <file> | pbcopy`.

**Signing**: the Release configuration of both targets uses manual signing with `Apple Distribution` and `DEVELOPMENT_TEAM = $(DIVIDIMOS_TEAM_ID)`. The profile of the app is `$(DIVIDIMOS_PROVISIONING_PROFILE)` and the profile of the share extension is `$(DIVIDIMOS_SHARE_PROVISIONING_PROFILE)`. The three variables stay empty in the project. The job passes the Team ID and the profile UUIDs, both to the archive and to `ExportOptions.plist`. The certificate goes into a temporary keychain with a random password, and the profiles go to `~/Library/Developer/Xcode/UserData/Provisioning Profiles`. The upload step deletes the `.p8` when it finishes. The last step deletes the keychain, the profiles, the `.p12`, any leftover `.p8`, and the Firebase plist, even if something fails.

**Version**: `CFBundleShortVersionString` is the `marketing_version` entered when the workflow is dispatched (`MAJOR.MINOR.PATCH`). `CFBundleVersion` is the workflow's `<run_number>.<run_attempt>`. A new dispatch and a re-run of the same job therefore produce different builds, and each one is larger than the previous. The job overrides `MARKETING_VERSION` and `CURRENT_PROJECT_VERSION` on the command line. The project values are for development only.

**Verification before upload**: `scripts/ios-verify-release.sh` opens the exported IPA. It first runs the same checks on the `.app` that the PR runs. Then it rejects a version other than the requested one, a missing Google URL scheme, a missing `GoogleService-Info.plist` or one for another bundle, a missing `PrivacyInfo.xcprivacy`, an invalid signature, an `application-identifier` other than `APPLE_APP_ID_PREFIX.ai.dividimos.app` (the same App ID as the AASA file), an `aps-environment` other than `production`, `get-task-allow`, a missing Sign in with Apple entitlement or `applinks:www.dividimos.ai` domain, and a profile that is expired, belongs to another team, lists devices (development or ad hoc), or covers all devices (enterprise). The share extension goes through the same signature and profile checks, and both must be in the App Group.

**Upload**: with `upload` checked, `xcrun altool --validate-app` and then `--upload-package --wait` send the IPA to App Store Connect and wait for processing. A validation or processing error turns the job red. The IPA stays as an artifact for 7 days. In App Store Connect, answer the build's export compliance declaration (the app does not declare `ITSAppUsesNonExemptEncryption`), then make the build available to testers in TestFlight.

**Local archive**, with the certificate and profile installed on the Mac:

```bash
npx cap sync ios   # without CAPACITOR_DEV, so that only the production URL is packaged
xcodebuild -workspace ios/App/App.xcworkspace -scheme Dividimos -configuration Release \
  -destination 'generic/platform=iOS' -archivePath build/Dividimos.xcarchive \
  DIVIDIMOS_TEAM_ID=<TEAM_ID> DIVIDIMOS_PROVISIONING_PROFILE="<profile name or UUID>" \
  DIVIDIMOS_SHARE_PROVISIONING_PROFILE="<share extension profile name or UUID>" \
  DIVIDIMOS_REQUIRE_FIREBASE=YES GOOGLE_IOS_URL_SCHEME=com.googleusercontent.apps.<id> \
  MARKETING_VERSION=1.0.0 CURRENT_PROJECT_VERSION=<build number higher than the last upload> archive
xcodebuild -exportArchive -archivePath build/Dividimos.xcarchive \
  -exportOptionsPlist <ExportOptions.plist with method app-store-connect> -exportPath build/ipa
scripts/ios-verify-release.sh build/ipa/Dividimos.ipa 1.0.0 <build> <TEAM_ID> <APPLE_APP_ID_PREFIX>
```

Before each version that changes native SDKs, open the archive in the Xcode Organizer and generate the privacy report, as described under Privacy manifest (iOS).

**When something expires**: the Apple Distribution certificate is valid for one year, and the profiles follow the certificate. When either one expires or is revoked, create a new certificate in Apple Developer. Both profiles must point to the new certificate. Export the `.p12`, replace `IOS_DISTRIBUTION_CERTIFICATE_P12_BASE64`, `IOS_DISTRIBUTION_CERTIFICATE_PASSWORD`, `IOS_PROVISIONING_PROFILE_BASE64`, and `IOS_SHARE_PROVISIONING_PROFILE_BASE64` in the environment, and run the job again. A revoked App Store Connect API key is replaced by generating another and updating the three `APP_STORE_CONNECT_API_*` secrets. The Firebase APNs key and the Sign in with Apple key do not expire.

**Xcode**: both jobs use Xcode 26.6 from the `macos-26` image. From April 2027, the App Store accepts only builds made with the iOS 27 SDK. Change the job's `xcode-select` before then.

### Minimum native app version

The web code checks the installed app's compatibility before it shows any screen, including sign-in. The minimums live in `MINIMUM_NATIVE_BUILDS` in `src/shared/device/native-version.ts`, one per platform. `0` turns the check off for that platform, and both start at `0`. When a minimum is active, `App.getInfo().build` reads the build version on the device, with no server call. On Android, that value is the `versionCode`, not the `versionName`.

Raise the minimum only when the web code needs a change that older native builds cannot support, such as a plugin or a required fix to the native bridge. First publish the compatible build, and confirm that it is available on the Play Store to all affected users. Then set `android` to the lowest compatible `versionCode`, and deploy the web code. Use a non-negative safe integer. Do not raise the minimum for an interface-only change, and do not block a version whose replacement is still in review or in a staged rollout.

A build below the minimum sees “Atualize o Dividimos” (Update Dividimos) and a button to the Play Store. Opening or closing the store does not unlock the app. After installing the update, open Dividimos again. If reading the version fails, the app does not unlock the screens and offers “Tentar novamente” (Try again). The web and the PWA are not blocked. The check runs on the device after hydration. With the rule active, an outdated build can mount the route's screens for a few moments, until the local read finishes and the block takes over. Keep `ios: 0` until an iOS app is published and a real App Store link is configured.

Before you raise the minimum, test an Android build below it, one equal to it, and one above it. Include entry through `/auth` and through a link. If a block is wrong, fix the minimum and publish the web code again. Use `0` to turn the rule off. The change takes effect when the device loads the new web code. The native connection-failure page does not run this check.

### Mobile development cycle

The Capacitor WebView loads the running dev server, not a static export, so `npm run dev` must run in another terminal.

```bash
npm run cap:dev:android                                  # emulator, host at 10.0.2.2
scripts/cap-dev.sh android --device --run                # device over USB; forwards port 3000 with adb reverse
LAN_IP=192.168.0.14 scripts/cap-dev.sh android --device  # device over Wi-Fi, opens Android Studio
```

You need JDK 21 and the Android SDK platform-tools on your `PATH`. Inspect the WebView from desktop Chrome at `chrome://inspect`. After you change `capacitor.config.ts` or the manifest, run `npx cap sync android` and rebuild. A build does not prove that the keyboard behaves correctly.

The app opens on `https://www.dividimos.ai/app` (`server.appStartPath`). On iOS, Capacitor quits at launch when the bundle has no file at that path, which is the only reason `native-shell/app/index.html` exists.

The app bundles only `native-shell/offline.html` as a fallback. In production builds, Capacitor's `server.errorPath` shows that page only on network failures or HTTP 5xx errors during full page load. 4xx pages render normally. The "Tentar novamente" button opens `https://www.dividimos.ai/app`. After you pull changes to `native-shell/` or `capacitor.config.ts`, run `npx cap sync android` before you build in Android Studio. The synced assets and the SocialLogin provider flags are not in Git. The page has no access to plugins, so `MainActivity` closes the app when the user presses back on it. Without that, back would reload the failed page and land on the fallback again.

On iOS, the project lives in `ios/App` and uses CocoaPods, not Swift Package Manager. The `@capgo/capacitor-social-login` hook removes the Facebook SDK from the build only through the podspec, and its Swift package always links that SDK. The `ios.includePlugins` setting in `capacitor.config.ts` keeps `@capacitor-community/contacts` out of iOS, because contact import exists only on Android. A new native plugin must be added to that list. The local `Sounds` plugin (`android/app/src/main/java/ai/dividimos/app/SoundsPlugin.java`) exists only on Android: it plays the clips in `res/raw` as system sounds and stays quiet when the phone is on silent or vibrate. Where the plugin is missing, `src/shared/device/sounds.ts` plays nothing and the `Sons` setting is hidden. The local `SharedImage` plugin (`SharedImagePlugin.java`, in the same folder) tells the page about an image that another app shared. It keeps only the address of the image, and `src/shared/device/shared-image.ts` reads the file from there. The page works in older versions of the app because the code asks if the plugin exists before it uses it. On iOS, only an extension can receive an image, and it runs as a separate process: `ios/App/ShareExtension` saves the image in the App Group folder and opens the app, and `ios/App/App/SharedImagePlugin.swift` takes it from there. The page gets the image as a `data:` address, because WebKit blocks `fetch` from an `https` page to the files of the app. Apple gives a share extension no supported way to open its own app, so when iOS refuses, the extension asks the person to open it.

To develop on iOS, install Xcode 26 or later (the CI build uses 26.6) and CocoaPods 1.17.0, the version recorded in `Podfile.lock` and pinned in CI. `brew install cocoapods` installs the same version while it is the current one. Otherwise, use `sudo gem install cocoapods -v 1.17.0`. Then run `sudo xcode-select -s /Applications/Xcode.app/Contents/Developer` once. The simulator does not need an Apple account. A physical iPhone needs a signing team in Xcode.

```bash
npm run cap:dev:ios                                     # simulator; the WebView opens http://localhost:3000
DEV_SERVER_URL=https://<tunnel> scripts/cap-dev.sh ios --device --run  # iPhone, through the HTTPS tunnel
npm run cap:open:ios                                    # opens ios/App/App.xcworkspace in Xcode
```

The simulator shares the network with the Mac, so it uses `localhost`. The iPhone has no USB port forwarding, so the script requires `DEV_SERVER_URL` or `LAN_IP` with `--device`. With `LAN_IP`, the dev server must use the same IP (`LAN_IP=192.168.0.14 npm run dev`). Next serves hot reload only to `localhost` and to the hosts in `allowedDevOrigins` (`next.config.ts`). Without that, the WebView reloads endlessly and does not respond to touch. Neither case needs an ATS exception, because iOS does not apply ATS to `localhost` or to IP addresses, and the `Info.plist` does not declare `NSAppTransportSecurity`. Inspect the WebView from Safari on the Mac, under Develop. `cap-dev.sh` writes the dev URL to `ios/App/App/capacitor.config.json`. Run `npx cap sync ios` without `CAPACITOR_DEV` before you archive. `scripts/ios-verify-app.sh` rejects a `.app` that has a dev URL, cleartext, open ATS, a permission that no feature requests, or a disabled framework.

On `http://<LAN_IP>`, the WebView is not a secure context, so `crypto.subtle` and `crypto.randomUUID` do not exist. Native sign-in then fails before it opens the provider's panel. The signed-in app also breaks on load, because `bill-store` generates ids with `crypto.randomUUID`. With `LAN_IP`, only public pages work. To use the app on an iPhone with the dev server, expose `npm run dev` and the local Supabase over HTTPS. For example, run `cloudflared tunnel --url http://localhost:3000` and a second tunnel to port 54321. Then run `DEV_SERVER_URL=https://<dev-tunnel> scripts/cap-dev.sh ios --device`, and start the server with the same `DEV_SERVER_URL` and `NEXT_PUBLIC_SUPABASE_URL=https://<supabase-tunnel>`. Shut the tunnels down when you finish. The local Supabase uses public demo keys.

The shared scheme is `Dividimos` (`ios.scheme` in `capacitor.config.ts`). The target is iPhone only (`TARGETED_DEVICE_FAMILY = 1`), with a minimum of iOS 18.4, the first version whose WebKit has the X25519 keys the encryption needs. `scripts/ios-verify-app.sh` rejects a build with another minimum. If you change it, change `unsupported-device-screen.tsx` too, because browsers and older installs still show that screen. `MARKETING_VERSION` and `CURRENT_PROJECT_VERSION` stay in the project as development values.

```bash
xcodebuild -workspace ios/App/App.xcworkspace -scheme Dividimos -configuration Release \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath build/ios CODE_SIGNING_ALLOWED=NO build
scripts/ios-verify-app.sh build/ios/Build/Products/Release-iphonesimulator/App.app
```

On iOS, Capacitor shows `server.errorPath` only when loading fails on the network. `MainViewController` (`ios/App/App/MainViewController.swift`) cancels 5xx responses from the hosted app, which leads to the same `offline.html` that Android shows. It also replaces the buttons of JavaScript's `confirm()` (which Capacitor writes in English) with Cancelar and OK. Dev builds have no `errorPath`, so the Next error page still appears in them.

iOS push uses Firebase Messaging through CocoaPods (`FirebaseMessaging ~> 12.19` in the `Podfile`). The `AppDelegate` gives the APNs token to Firebase and forwards only the FCM token to the `registration` event of `@capacitor/push-notifications`. The `Info.plist` turns off swizzling (`FirebaseAppDelegateProxyEnabled`) and auto-init (`FirebaseMessagingAutoInitEnabled`), so no token exists before the account consents. The local `FcmToken` plugin (`ios/App/App/FcmTokenPlugin.swift`) deletes the FCM token on logout and on account switch, as Android's `unregister()` already does. Firebase 12 marks `token(completion:)` and `deleteToken(completion:)` as deprecated in favor of registration by Installation ID. The server sends by FCM token (`message.token`), though, so the app keeps using these APIs, and the build shows two deprecation warnings. Google has also announced that Firebase stops publishing new versions to CocoaPods after October 2026. The versions pinned in `Podfile.lock` keep working. Moving the whole project to Swift Package Manager depends on `@capgo/capacitor-social-login` no longer linking the Facebook SDK in its Swift package.

To test push on an iPhone, put the `GoogleService-Info.plist` of the Firebase iOS app in `ios/App/App/`. The file stays out of Git. Without it, the app builds and runs, but push registration fails with an explicit message. The release build requires the file (`DIVIDIMOS_REQUIRE_FIREBASE=YES` in `ios/App/copy-firebase-config.sh`). `App.entitlements` declares `aps-environment = development`. The App Store export switches it to `production` with the distribution profile.

## PR Checklist

Before requesting review:

- The part a person has to review is under 1,000 changed lines, and the description says which part is mechanical.
- The change is scoped to one coherent idea.
- CI passes locally with `npm run lint`, `npm test`, and `npx tsc --noEmit`, or the expected CI path is documented.
- Tests prove behavior where risk justifies them, at the highest layer needed.
- Any migration change that adds or modifies an RPC, trigger, or constraint includes integration-test coverage; pure structural changes are exempt.
- The migration directory is the database source of truth. The migration workflow must pass fresh replay, catalog and managed-overlay equality for baseline replacements, the integration contract suite, generated-type equality, and database security invariants.
- New dependencies are justified.
- The PR description explains what changed and why.
- If the PR changes `supabase/migrations/`, it explains the RPC, balance, realtime, or deployment impact.
- Stacked PRs include the stack section described in `agent-guidance/writing/STACKED_DIFFS.md`.
- Any AI-generated sections were read and edited by a human or explicitly called out.
