# Testing Guide

Dividimos has three layers of automated tests: **unit**, **integration**, and **synthetic (E2E)**, alongside a mandatory **credentialed acceptance layer** for physical device hardware, native OS bridges, and live third-party cloud providers. Each layer has a specific purpose — avoid duplicating coverage across layers.

## Unit Tests

Fast, isolated tests for pure logic and component rendering. Run in Vitest with happy-dom.

```bash
npm run test            # run once
npm run test:watch      # watch mode
```

**What to test here:** currency math, debt simplification, Pix EMV encoding, component rendering, store logic.

**What NOT to test here:** database queries, RLS policies, auth flows, multi-user interactions.

A unit test also fails, even when all its assertions pass, if a component crashes while it runs or the app calls something a mock left out (`src/test/swallowed-errors.ts`). Give a mock its values through `vi.mocked(fn)`, so TypeScript checks their shape, and assert on what the person sees after the call instead of on the call alone.

Look here before writing sample data, a mock, or a setup step in a unit or integration suite. Every file is in `src/test/`.

| You need | Open |
|---|---|
| A person, account, group, member, balance or debt | `store-fixtures.ts` |
| A bill in detail, or one version of it | `fixtures.ts` |
| A bill being written | `draft-fixtures.ts` |
| A room | `room-domain-fixtures.ts` |
| A room as the server sends it | `sealed-room.ts` |
| A message or an event | `conversation-fixtures.ts` |
| A payment or a charge | `settlement-fixtures.ts` |
| A read receipt, or a parsed sentence | `receipt-fixtures.ts` |
| A decrypted ledger fact | `fact-fixtures.ts` |
| Keys, wraps, a keyring | `keys-test-fixtures.ts` |
| An unlocked account | `unlocked-account.ts` |
| Sealed group metadata | `wire-fixtures.ts` |
| A number as an amount of a bill | `money.ts` |
| The value or the issue in a result, or a crypto error | `result.ts`, `crypto.ts` |
| The router, or history that changes the address | `next-navigation.ts`, `history-navigation.ts` |
| A pull or a swipe | `pull.ts`, `swipe.ts` |
| A request to an API route, or who sends it | `json-post.ts`, `request-session.ts` |
| The answers every parsing route gives | `parse-route-contract.ts` |
| A database user, client, group or signed bill | `integration-helpers.ts`, `e2ee-actor-fixtures.ts` |
| A database room, a lock race, or a Realtime channel | `room-rpc.ts`, `db-race-barrier.ts`, `realtime-channel.ts` |

- State at the call every value a check depends on, even when the builder's default is the same.
- Expected values are literals, never computed by the code under test or by a builder.
- A helper used in one folder lives in that folder, in a file that ends in `-test-support.ts`. It moves to `src/test/` when a second folder needs it, or when it uses a builder from there, because lint lets only suites import `src/test/`.

## Integration Tests

Test the signed ledger RPC layer against a real local Supabase instance. Verify membership and epoch authorization, optimistic concurrency, signature and sequence enforcement, and the verified per-viewer fold. The suites that test the database live in `src/test/database/`, one folder per context: `ledger`, `groups`, `keys`, `rooms`, `conversations`, `expenses`, `settlements`, `account`, `people`, and `notifications`. The suites that run client code against the database sit beside that code. SQL behavior is covered entirely by these TypeScript suites.

```bash
supabase db reset --local
npm run test:integration
```

**What to test here:** RPC behavior (`append_expense_version` and its `stale_version` guard, `append_settlement`/`append_settlement_void`/`correct_payments`, `send_nudge`, the ledger guest-claim RPCs), keyring/epoch authorization, the verified fold after each append (cent-exact, per viewer), zero-policy RLS (tables reject direct access from `anon`/`authenticated`), realtime authorization, and constraint enforcement.

**What NOT to test here:** UI rendering, browser navigation, multi-step user journeys.

Suites use `src/test/integration-helpers.ts` — `createTestUser`, `createTestUsers`, `authenticateAs`, the keyed actor helpers (`createE2eeActor` plus the args builders), `withPg` for direct `pg` setup (asserting row presence, never amounts) and `expectRpcError` for error-code assertions. Signed fixtures — keyed groups, expense versions, payments — come from `src/test/e2ee-actor-fixtures.ts`. Wrap suites in `describe.skipIf(!isIntegrationTestReady)` so they skip when env vars are absent.

### Migration verification

The ordered files in `supabase/migrations/` are the database source of truth. `supabase db reset --local` destroys the local database and replays that directory in order. Migration changes must pass the fresh replay, catalog and managed-overlay equality for baseline replacements, generated-type equality, integration contract suite, and database security invariant checks in `.github/workflows/migrations.yml`. Do not edit, rename, or delete a migration that has landed on `main` or was applied to a shared database.

## Synthetic Tests (E2E)

Self-contained Playwright tests that verify end-to-end user journeys through the real UI, API routes, auth, and database working together. Each test seeds its own users and data — no shared state, no ordering dependencies.

### Why "synthetic"?

Unlike traditional E2E tests that rely on pre-seeded shared users (alice/bob/carol), synthetic tests create fresh, isolated test data per test case via the `SeedHelper` class. This makes them:

- **Deterministic** — no flaky failures from leftover state
- **Independent** — run in any order, skip any test
- **Self-cleaning** — fixture teardown removes all seeded data, even on failure

### Running synthetic tests

Prerequisites: local Supabase running + dev server (auto-started by Playwright if not in CI).

```bash
# Run all synthetic tests
npm run test:synthetic

# With visible browser
npm run test:synthetic:headed

# Interactive UI mode (pause, inspect, step through)
npm run test:synthetic:ui

# Run all E2E tests (every Playwright project)
npm run test:e2e

# Same suite on mobile engines: iPhone 13 (WebKit) and Pixel 5 (mobile Chromium)
npm run test:synthetic:mobile
npm run test:synthetic:ios
npm run test:synthetic:android
```

The mobile projects need WebKit installed once: `npx playwright install --with-deps chromium webkit`. CI runs all three projects as a matrix axis.

A second actor inside a synthetic test must come from the `newSession` fixture, or from `openContext` when it needs a raw context, not `browser.newContext()`. The raw call drops the project's device profile, so on the iPhone project every actor except the first would silently run at a desktop viewport.

### What browser projects cannot prove

WebKit catches engine and layout regressions. It does not exercise the iOS keyboard accessory bar, Add to Home Screen / standalone mode, native permission prompts, or the native camera UI. Before a release, accept those by hand:

- iPhone Safari, then the same flows after Add to Home Screen: register a payment with the keyboard open, add a guest, open the receipt camera.
- Android Chrome and the installed PWA: the same three flows.
- The Capacitor WebView on a device or emulator (`npm run cap:dev:android`, or `scripts/cap-dev.sh android --device --run`): keyboard resize, back gesture, native camera and gallery.

Native iOS parity stays a future macOS/Xcode task. Browser CI is not evidence for it.

### Architecture

```
e2e/
├── fixtures.ts              # Custom Playwright fixtures (adminClient, seed, loginAs, newSession, openContext)
├── invariants.ts            # Invariant monitor watching every flow and synthetic browser context
├── seed-helper.ts           # SeedHelper class — creates users and groups via admin API; money is appended as signed facts by each user's actor
├── encrypted-seed-ledger.ts # SeedHelper's ledger: one test actor per seeded user writes signed facts
└── synthetic/               # Synthetic tests (self-contained, isolated data)
    ├── expense-lifecycle.spec.ts
    ├── group-invite-accept.spec.ts
    └── settlement-flow.spec.ts
```

### Writing a synthetic test

```typescript
import { test, expect } from "../fixtures";

test("user can see their group", async ({ page, seed, loginAs }) => {
  // 1. Seed test data — each test creates its own users and groups
  const { users: [alice], group } = await seed.createGroupOf("Almoço", "Alice", "Bob");

  // 2. Authenticate as a seeded user (sets session cookies directly) and open a page
  await loginAs(alice, { at: `/app/groups/${group.id}` });

  // 3. Interact with the UI and assert
  await expect(page.getByText("Almoço")).toBeVisible();

  // Cleanup runs automatically in fixture teardown — no manual cleanup needed
});
```

### Key fixtures

| Fixture | Description |
|---------|-------------|
| `adminClient` | Supabase client with service role key. Bypasses RLS for test setup. |
| `seed` | `SeedHelper` instance. Create users, groups, expenses. Money is written as signed facts by each user's test actor, and Pix is sealed via `put_my_pix`/`put_group_pix`. Auto-cleans up after test. |
| `loginAs(user, options?)` | Authenticate the browser by setting Supabase session cookies directly from the seeded user's tokens, then install the user's account keys in the browser keystore. Opens `/app` and waits for the network to go idle; `{ at: path }` opens that page instead, `{ navigate: false }` opens none. |
| `newSession(user, options?)` | Logs a second actor into a fresh context that inherits the project's device profile. Returns `{ context, page }`. |
| `openContext(options?)` | Opens an extra browser context with the given options. It is watched by the invariants and closed after the test. Use `newSession` for a second actor; `openContext` is for a raw context. |

Playwright traces record every call's arguments and every network response, and CI uploads them as artifacts. Key material must never reach the browser as a call argument (`page.evaluate`, `addInitScript`) or a mocked response (`route.fulfill`); the fixtures hand the account bundle over as a page binding's return value, which traces do not record.

### SeedHelper methods

| Method | Description |
|--------|-------------|
| `createUser(options)` | Create an auth user + profile. Returns `SeededUser` with tokens and the account-key bundle the browser keystore installs. `pixKey` seals a Pix key in the user's vault. |
| `createUsers(count, baseOptions)` | Create multiple users in parallel. |
| `createGroup(creatorId, memberIds, name)` | Create group with all members accepted. |
| `createGroupOf(groupName, creator, ...others)` / `createDmOf(a, b, options?)` | Create the people by name, in order, then their group or DM. Returns `{ users, group }` or `{ users, dm }`. |
| `createExpense(groupId, creatorId, participantIds, options)` | Create an active expense (the actor appends signed version 1). |
| `createExpenseWithSettlements(...)` | Create an expense and record one settlement per payable edge (nets clear in the fold). |
| `getExpense(actorId, expenseId)` | Read one expense as that user. |
| `getBalances(actorId, groupId)` / `getSettlement(actorId, groupId, settlementId)` | Read money as that user. Assert money here; read service-role tables only for ids and row counts. |
| `recordPayment`, `voidPayment`, `editExpense` | Write a payment, undo it, or edit an expense as that user. |
| `ledgerProjection(actorId, groupId)` | The user's verified fold. |
| `authenticateAs(userId)` | Generate a fresh session for RPC calls. |
| `cleanup()` | Delete all tracked entities in dependency order. Called automatically. |

### Multi-user testing

To test interactions between two users (e.g., Alice creates, Bob views), give Bob his own session with `newSession`:

```typescript
import { test, expect } from "../fixtures";

test("bob sees alice's expense", async ({ page, seed, loginAs, newSession }) => {
  const alice = await seed.createUser({ handle: "alice" });
  const bob = await seed.createUser({ handle: "bob" });
  const group = await seed.createGroup(alice.id, [bob.id]);

  await seed.createExpense(group.id, alice.id, [alice.id, bob.id]);

  // Alice's view
  await loginAs(alice);
  await page.goto(`/app/groups/${group.id}`);
  await expect(page.getByText("Ativo")).toBeVisible();

  // Bob's view — separate browser context, closed after the test
  const { page: bobPage } = await newSession(bob);

  await bobPage.goto(`/app/groups/${group.id}`);
  await expect(bobPage.getByText("Ativo")).toBeVisible();
});
```

### Cleanup guarantees

The `seed` fixture tears down last. It closes every context the test opened, checks the invariants, then calls `cleanup()`, even if the test or a check fails. Cleanup deletes entities in reverse dependency order:

1. Groups (one delete cascades ledger facts, members, rooms, credentials and the keyring)
2. Public users
3. Auth users

This prevents data accumulation across test runs. If a test is interrupted (e.g., process killed), orphaned data may remain — run `supabase db reset` to restore a clean state.

### Invariants

The shared `test` in `e2e/fixtures.ts` checks four invariants in the test's browser contexts. A test that breaks one fails at teardown. The error names the invariant, the URL or request, and the count.

- `server-error`: a 5xx response from the app or from the Supabase API.
- `page-error`: an uncaught exception in any page of the context, popups included, except WebKit's `Fetch API cannot load … due to access control checks.` report that falls within two seconds of a navigation on the same page, since WebKit cancels in-flight fetches on navigation.
- `request-storm`: more than 250 Supabase REST/RPC requests within any 5-second window in one browser context. OPTIONS preflights are not counted. The limit is about 2.4× the busiest context measured under `next dev` (103 requests). Dev StrictMode doubles effects, so production stays lower.
- `react-dev-warning`: React console errors for duplicate keys, hook-order changes, invalid hook calls, and hydration failures. React logs these only in development builds, so this invariant is inactive in CI, which runs the production build.

Contexts from `newSession` and `openContext` are watched, along with the default page context. A raw `browser.newContext` is not.

To opt out of one invariant for one test, pass the reason:

```ts
test.describe("when the payment response is lost", () => {
  test.use({
    invariantOptOuts: { "server-error": "append_settlement answers 503 on purpose" },
  });

  test("reconciles the committed payment", async ({ page }) => {
    // ...
  });
});
```

### What to test synthetically

- Cross-cutting user journeys (UI + API + auth + database)
- Multi-user interactions (invite/accept, settle debts)
- Status transitions visible in the UI (active ⇄ deleted)
- Navigation flows and page state after actions

### What NOT to test synthetically

- RLS policies — covered by integration tests
- RPC atomicity — covered by integration tests
- Component rendering in isolation — covered by unit tests
- Pure algorithms (simplification, Pix encoding) — covered by unit tests


## Bombadil Fuzzing (weekly)

`e2e/bombadil/` runs [Bombadil](https://github.com/antithesishq/bombadil) 0.8.1 (pinned, Chrome only) against the app. Playwright seeds a user with a group, expenses, and a direct-message conversation, logs in, and launches Chromium with `--remote-debugging-port=9233`. `bombadil browser test-external` attaches to that browser and explores `/app` for the time limit under `e2e/bombadil/spec.ts`, restricted to the app origin.

The explored context makes `window.open` return `null`, as a popup blocker does, and clicks on `target="_blank"` links are excluded, so Bombadil never opens or closes an external window.

Bombadil accepts JS dialogs, such as the unsaved-changes warning, by itself. The empty `dialog` listener in `run.spec.ts` stops Playwright from dismissing the same dialog. Without it, the run fails with `No dialog is showing` and Bombadil reports `page target was destroyed` when the browser closes.

The explored context also has the `local-network-access` permission. Chromium lets a page call `localhost` only if the page itself came from there, and it stops counting a page as local once Bombadil has instrumented it. Without the permission, every call to the local Supabase is refused after the first reload, and the app reports each one as `Não deu para falar com o servidor`.

It has no `navigator.locks`. Bombadil pauses the page in the debugger to read it, and a pause during a page change makes Chromium refuse lock callbacks with `The provided callback is no longer runnable`. `@supabase/auth-js` waits for that lock before every request. The synthetic suite runs with the real lock.

The CI job lifts the per-person rate limits in its local database, because Bombadil acts about 15 times a second. A local run against a database with limits reports errors such as `Você consultou muitas chaves Pix em pouco tempo`.

Run it against a running app:

```bash
npx playwright test -c e2e/bombadil/playwright.config.ts
```

| Variable | Default | Purpose |
| --- | --- | --- |
| `E2E_BASE_URL` | `http://localhost:3000` | App origin; Bombadil is restricted to it |
| `BOMBADIL_TIME_LIMIT` | `5m` | Exploration time (CI uses `10m`) |
| `BOMBADIL_WIDTH`, `BOMBADIL_HEIGHT` | `1024`, `768` | Viewport |
| `BOMBADIL_REPRODUCE` | unset | Trace path; replays it instead of exploring |

Bombadil exits `0` when no property fails and `2` on a violation; the Playwright run fails in either non-zero case. Each run writes `test-results/bombadil/<timestamp>/trace.bin`, inspected with `npx bombadil trace <trace.bin>`. A violation is an app bug until a reproduction shows otherwise. A replay aborts with `reproduction and original test diverged` when the seeded data differs from the recorded run.

The weekly workflow `.github/workflows/bombadil.yml` starts a local Supabase stack in CI, as the synthetic suite does, and never touches production. It fails on a violation, writes findings to the job summary, and uploads traces as artifacts. Pull requests do not trigger it.

## Ambient Tests (production canaries)

`ambient/**` runs against the deployed production app, never a local stack. The vitest probes (`npm run test:ambient`, `vitest.ambient.config.mts`) call production Supabase RPCs as the seeded bot troupe; the Playwright specs (`npm run test:ambient:web`, `playwright.ambient.config.ts`) drive the deployed web app as those bots on a Pixel 7 profile. They run every 6 hours from `.github/workflows/ambient.yml`; failures open/comment on the `synthetic-prod` issue and post to Telegram. Everything the bots write stays inside the bot accounts and bot groups (`ambient/bots.ts`), and the suite prunes its own history.

Every bot and every browser login downloads the whole ledger of the shared group "Bots da casa", about ten times per run, and that counts toward Supabase egress. Diego makes that group, and the suite only reuses or deletes groups he made with exactly that name. When it reaches `MAX_HOUSE_FACTS` ledger facts, the next test file that sets up the bots starts a new one and deletes the old one, unless a real person or a guest ever took part in it. The limit is just above one 500-fact page, so reading a second page stays covered.

Environment (workflow secrets/vars, or local exports): `AMBIENT_SUPABASE_URL`, `AMBIENT_SUPABASE_ANON_KEY`, `AMBIENT_SUPABASE_SERVICE_ROLE_KEY`, `AMBIENT_SUPABASE_JWT_SECRET`, `AMBIENT_BOT_KEY_SEED`, `AMBIENT_BASE_URL`, `AMBIENT_GOOGLE_CLIENT_ID`.

In GitHub, the values that give access to production live only in the `ambient` environment, which allows only the `main` branch and has no reviewers. Dispatching the workflow from another branch fails.

| `ambient` secret | Variable the suite reads |
|---|---|
| `AMBIENT_PROD_SERVICE_ROLE_KEY` | `AMBIENT_SUPABASE_SERVICE_ROLE_KEY` |
| `AMBIENT_PROD_JWT_SECRET` | `AMBIENT_SUPABASE_JWT_SECRET` |
| `AMBIENT_TELEGRAM_BOT_TOKEN` | `ALERT_TELEGRAM_BOT_TOKEN` |
| `AMBIENT_TELEGRAM_CHAT_ID` | `ALERT_TELEGRAM_CHAT_ID` |

`AMBIENT_SUPABASE_URL` and `AMBIENT_SUPABASE_ANON_KEY` are public values and stay repository secrets. `AMBIENT_BOT_KEY_SEED` also stays a repository secret: it only holds the bot accounts' keys, and GitHub has the only copy, so never delete it.

`AMBIENT_BOT_KEY_SEED` must be 32 random bytes encoded as base64url without padding. Keep the same value across runs: the bot accounts reject identities that differ from the ones already registered. The legacy HS256 JWT key stays active because the generated sessions depend on it.

Optional Telegram secrets: `ALERT_TELEGRAM_BOT_TOKEN` is the token of the bot that warns when the ambient run fails. Without it, the Telegram alert stays off and the ambient reporter only maintains the `synthetic-prod` issue. `ALERT_TELEGRAM_CHAT_ID` is the chat that receives the alert when a run turns red or recovers.

Probes:

- `web.spec.ts` — the phone walk (expense, settlement, chat) recorded for the board.
- `realtime.spec.ts` — freshness: a second bot already on the group screen sees a new expense without reloading within 10s.
- `guest.spec.ts` — one bot makes a group and a guest, splits two bills with them, records their payment, gives money back after lowering a bill, and copies the link; another bot claims the guest. The walk deletes its group at the end, also when a step fails.
- `dark-legibility.spec.ts` (experimental) — dark mode: stored theme + system scheme dark on `/app`, groups, one bot group and activity; every visible text node must clear WCAG contrast and every reload must keep `html.dark`.
- `identity.spec.ts` (experimental) — in the bot group settlement area, no two members render the same visible label and names fit their rows.

Experimental probes skip themselves unless `AMBIENT_EXPERIMENTAL=1`; in CI tick "experimental" on a workflow_dispatch run. Their findings need a person to triage, so they stay off the scheduled board.

## Design Examples (component catalog)

The catalog has two kinds of previews, and `npm run test:design` checks both. Neither needs Supabase or a login. When the worktree already has a dev server running, the tests use it, and that server needs the usual `.env.local`; otherwise they start one with placeholder values.

### Components

`e2e/design/examples.spec.ts` opens every example of the component catalog (`/design`) alone at `/design/frame?e=<ref>` and checks it with the deterministic rules in `e2e/layout-checks.ts`, plus horizontal overflow of the example itself and console errors. It runs at the layout matrix's four phone settings (`320x640`, `390x844`, `390x844-dark`, `390x844-text150`) with reduced motion and writes one PNG per example and setting to `design-shots/`.

```bash
# Every example and every screen
npm run test:design

# One component
DESIGN_EXAMPLE=segmented-control npm run test:design

# Against a dev server that is not this worktree's
DESIGN_BASE_URL=http://localhost:3217 npm run test:design
```

Layout shift is not checked here; the weekly explorer's layout matrix covers it per route. Examples render on the client only, the way the statically built page does, so a mismatch between server and client rendering is also out of scope.

### Screens and flows

`src/app/design/screens/pages.ts` lists every page of the app with its filled, empty and loading states, and `flows.ts` puts screens in the order a person goes through them. `/design` shows both side by side. A preview renders the real page component with sample data from `sample/`, in a document whose storage, cookies, sockets, push, passkeys and backend are replaced before the page loads. Nothing a person does in it is saved, a request that the preview does not answer stays pending, and a tap that would open another page does nothing. `e2e/design/isolation.spec.ts` checks that.

```bash
# A flow, a page or one screen, in light and dark, with one combined image per theme
npm run preview -- room-from-receipt
npm run preview -- group
npm run preview -- group/empty room/review
```

The images go to `design-shots/preview/`, and the command prints their paths. Run it without a name to list what can be previewed.

`e2e/design/screens.spec.ts` opens every screen at `390x844` in light and dark and fails on a console error, sideways overflow, a blank screen, or a skeleton left in a state whose name does not end in `loading`. It does not run the layout rules; the weekly explorer's layout matrix does that on the real routes. CI uploads every PNG, in the `design-shots-1` and `design-shots-2` artifacts of the run.

`src/app/design/screens/screens.test.tsx` fails when a page has no entry in `pages.ts`, when a page misses its filled, empty or loading state without a reason, and when no previewed page or catalog example imports a component. It cannot tell whether a state shows the component, so a new conditional part of a page needs its own state in `pages.ts`.

## Weekly Explorer (exploratory, local)

`e2e/explorer/explore.spec.ts` lets a cheap model use the app like a Brazilian user would. It runs against the local Supabase stack and the production build inside the CI job, never production. It seeds four users, logs in as one of them on a group with three expenses, and offers the model a fixed tool set: `snapshot`, `click`, `fill`, `press`, `goto` (app paths only), `back`, `report_issue` and `done`. The model goes through OpenRouter; the synthetic invariants watch the session as usual.

Instead of wandering, the model works through a fixed list of PT-BR missions (`e2e/explorer/missions.ts`), each with a start path, a step budget and a goal that carries a run-unique token (for example `Pizza K7Q`). The order is shuffled per run from a seed printed in the report (`EXPLORER_SEED` reproduces it), with the edit mission always after the create mission, and a final free-roam mission sends the model to screens no other mission reached this run. When a mission ends — by `done`, by its step budget, or by the loop guard (`e2e/explorer/loop-guard.ts` flags repeated identical actions and frozen snapshots) — the harness runs the mission's own Playwright verifier against the app state, with a reload where persistence matters. A mission counts as `verified` only when the verifier observes the outcome; `done` alone never counts. Every run writes `explorer-report.md` to the test output directory: per-mission outcomes, verifier details, pages visited, the model's action log, findings with reproduction steps, layout findings, invariant violations, steps, tokens and cost. The report lands in the step summary and the artifact on every run, and says so itself when most missions got stuck in loops.

`e2e/layout-checks.ts` holds the deterministic layout rules (no model involved): layout-shift accumulation over the web-vitals 0.1 line, horizontal overflow, interactive elements clipped by the viewport or an `overflow: hidden` ancestor, overlapping interactive boxes, touch targets under 44 px, and editable text under 16 px on a screen that can be touched. Two boxes may overlap when one is in an open dialog or popover, or when one is a row that passes under a fixed bar and scrolling can bring it out. What a closed `<details>` hides is skipped, so a check of its content has to open it first. The explorer runs the non-resizing checks after every mutating action during its missions. The layout matrix (`e2e/layout-matrix/`) runs them on fixed screens instead of whatever the model visited: every screen at eight data shapes (typical, long names, big group, max amounts, one centavo, many expenses, new user, empty group) at the default 390×844 viewport, and typical data at six other viewport and display settings (320×640, landscape, tablet, desktop, dark mode, 150% text) plus long names at 320×640. Its findings are deduplicated by (rule, route, element) across shapes and settings, run before the explorer, and join the explorer report. Run it with `LAYOUT_MATRIX=1 npx playwright test --project=layout-matrix`; it is not a PR gate until the 44 px and 16 px findings are fixed. Findings are grouped by rule in the report and count toward the `explorer` issue, which one weekly issue gets updated in place (comment with new/gone counts, body replaced) instead of reopened every run.

The Playwright project exists only when `EXPLORER=1`, so plain `playwright test` never calls a model:

```bash
EXPLORER=1 OPENROUTER_API_KEY=... npx playwright test --project=explorer --retries=0
```

`.github/workflows/explorer.yml` runs it every Monday at 03:00 BRT and on manual dispatch, uploads the report and trace, and opens one `explorer` issue when the report lists at least one problem.

## Credentialed Acceptance Scenarios (Web & Android)

Dividimos integrates with native mobile operating system capabilities (Android via Capacitor) and third-party cloud services (Google OAuth, Google Cloud Vertex / Gemini 2.5 Flash, Firebase Cloud Messaging, and Web Push).

Automated unit, integration, and synthetic tests mock these boundaries for execution speed, deterministic CI runs, and developer isolation. However, **mocked tests never count as live-provider proof**.

### Scaffold Tests Replacement & Acceptance Policy

- **Scaffold Tests Replaced**: The default Android template tests (`android/app/src/test/java/com/getcapacitor/myapp/ExampleUnitTest.java` and `android/app/src/androidTest/java/com/getcapacitor/myapp/ExampleInstrumentedTest.java`, which merely assert `2 + 2 = 4` and check package naming) do not exercise real device capabilities, runtime permissions, OAuth handshakes, or live external providers. They are superseded by the credentialed acceptance scenarios defined below.
- **Missing Accounts, Devices, or Credentials BLOCK Acceptance**: Missing physical Android hardware, test accounts, Firebase project credentials, or provider API keys **BLOCK** release acceptance. They cannot be bypassed, marked as passed, or deferred without an explicit human sign-off recorded on the PR.
- **Provider Output Non-Determinism**: Generative AI models (Gemini 2.5 Flash for receipt OCR and voice expense parsing) produce non-deterministic phrasing, varied tokenization, and whitespace differences across requests. Acceptance criteria must **never** assert exact provider wording or rigid text templates. Tests verify schema conformance, valid numeric amounts, mathematical reconciliation, and that candidate values appear in the UI for user review.
- **Pre-Cutover Run Recording**: Verification results must be recorded directly in the pull request description using the acceptance table format (`Scenario`, `Date`, `Result`, `Environment`, `Notes`). Scenarios requiring production-only secrets or specific physical hardware supplied by the maintainer are flagged as release prerequisites rather than claimed.

---

### Scenario 1: Google Sign-In with a Real Account

Tests live Google authentication on web (full-page ID-token redirect) and Android native Google Credential Manager. Both hand a Google ID token to `supabase.auth.signInWithIdToken`; no Supabase OAuth redirect is involved. Web uses a redirect rather than a popup because a home-screen PWA gets `null` back from `window.open`.

- **Surfaces & File Paths**:
  - Web: `src/app/auth/page.tsx`, `src/account/infrastructure/native-sign-in.ts` (`startGoogleRedirect` / `completeGoogleRedirect`), `/auth/popup` (page Google redirects back to), `/auth/continue`
  - Android native: `src/account/infrastructure/native-sign-in.ts` (`googleSignIn` via `@capgo/capacitor-social-login`, `supabase.auth.signInWithIdToken`), `android/app/build.gradle`
- **Prerequisites**:
  - A real Google account with active credentials.
  - Web: the web OAuth client in GCP lists the app origin under **Authorized JavaScript origins** and `<origin>/auth/popup` under **Authorized redirect URIs** (`http://localhost:3000/auth/popup` or the production domain). The Supabase Google provider stays enabled with the same client id so `signInWithIdToken` accepts the token.
  - Android: Physical Android device or emulator with Google Play Services; debug or release APK built with `android/app/google-services.json` and matching SHA-1 certificate fingerprint registered in Google Cloud Console.
- **Exact Manual Steps**:
  - **Web Flow**:
    1. Open `/auth` in a clean browser session (incognito or signed out).
    2. Click the **"Continuar com Google"** button.
    3. Verify the tab navigates to `accounts.google.com` and the consent screen names the app domain, not `*.supabase.co`.
    4. Select the Google account and grant permissions.
    5. Verify Google returns to `/auth/popup`, which exchanges the fragment `id_token` and navigates through `/auth/continue?next=...` to `/app` (or `/onboarding` for a newly created user).
    6. Repeat from the iOS home-screen PWA (standalone display): the same redirect must complete without a popup.
  - **Android Flow**:
    1. Launch the Dividimos APK on an Android device configured with a Google account.
    2. Tap **"Continuar com Google"** on the authentication screen.
    3. Observe the native Android Google Credential Manager bottom sheet listing device accounts.
    4. Select the Google account.
    5. Observe token exchange via `supabase.auth.signInWithIdToken`, dismissal of the native bottom sheet, automatic navigation through `/auth/continue`, and arrival at `/app`.
- **Expected Observable Outcomes**:
  - User session is established in Supabase Auth with valid JWT.
  - User profile is hydrated into `useAppStore` (`me` object populated).
  - Profile avatar, name, and email match the Google account in `/app/settings`.
  - Network error or cancelled bottom sheet displays user-friendly Portuguese error toast (`"Não foi possível entrar com Google. Tente novamente."` or `"Erro ao conectar com Google. Verifique sua conexão."`) without unhandled crashes.

---

### Scenario 2: Camera and Gallery Receipt Capture

Tests native camera capture, photo gallery selection, and web file upload fallbacks for bill receipts.

- **Surfaces & File Paths**:
  - UI: `src/expenses/ui/receipt/receipt-scanner.tsx` (camera, photo check, reading, unread receipt)
  - Native Bridge: `src/shared/device/camera.ts` (`takeNativePhoto`, `pickNativeGalleryPhoto` via `@capacitor/camera`)
  - Entry points: `src/expenses/ui/wizard/start-shortcuts.tsx`, `src/app/app/bill/new/page.tsx`
  - Reading feedback: `src/expenses/ui/receipt/scan-skeleton-loader.tsx`
- **Prerequisites**:
  - Physical Android device with functional camera hardware and storage access.
  - Web browser with file input / camera capture support.
  - Test receipt image (physical printed Brazilian cupom fiscal or clear image file).
  - Backend server with valid `GEMINI_API_KEY`.
- **Exact Manual Steps**:
  1. Navigate to `/app/bill/new` (or tap "Nova conta" within any group).
  2. Select **"Ler a nota"** (Camera icon).
  3. **Android Native Path**:
     - Tap **"Camera"** ("Tirar foto agora"):
       - On first launch, verify Android OS displays the runtime camera permission prompt (`android.permission.CAMERA`).
       - If permission is denied, verify red alert appears: `"Permita o acesso à câmera nas configurações do aparelho."`.
       - Re-enable permission in Android settings, tap "Camera", align the receipt within the viewfinder, and take the picture.
     - Alternatively, tap **"Galeria"** ("Escolher foto"):
       - Verify native Android photo picker opens.
       - Select an existing receipt image.
  4. **iPhone Native Path**: tap **"Camera"** and take a photo, in a build that loads `https://www.dividimos.ai`. A build that loads `http://localhost:3000` does not count, because WebKit only stops an `https` page from fetching a file of the app.
  5. **Web Browser Path**:
     - Tap **"Camera"** to invoke device camera capture (`capture="environment"`), or **"Galeria"** to trigger the file picker.
     - Select a JPEG or PNG receipt image.
  6. Verify the captured or selected image displays under **"Dá pra ler tudo?"** with the buttons **"Processar"** and **"Trocar foto"**.
  7. Tap **"Processar"**:
     - Verify transition to `ScanSkeletonLoader` ("Lendo a nota…").
     - Verify image compression occurs client-side (`src/expenses/application/scan-receipt.ts`) and uploads to `/api/receipt/ocr`.
     - Go back while it reads and verify the photo check returns with the same photo.
  8. Process a photo without a receipt:
     - Verify **"Não deu pra ler a nota"** shows the photo, the reason, **"Trocar foto"** and **"Digitar os itens"**.
     - Repeat without a connection and verify **"Tentar novamente"** sends the same photo again.
- **Expected Observable Outcomes**:
  - Native camera launches smoothly and saves captured image to app cache.
  - Permission denial triggers clear in-app guidance without freezing the interface.
  - Photo preview renders with accurate aspect ratio.
  - The card machine character shows while OCR executes, followed by the review.

---

### Scenario 3: Contacts Permission and WhatsApp Invite Flow

Tests the Android address book permission lifecycle (deny, allow) and contact invitation dispatch.

- **Surfaces & File Paths**:
  - Detection: `src/people/infrastructure/phone-contacts.ts` (`isContactPickerSupported`, `pickContacts`)
  - Android Native Bridge: `src/people/infrastructure/native-contacts.ts` (`pickNativeContact` via `@capacitor-community/contacts`)
  - Invite Modal: `src/groups/ui/invite/group-invite-modal.tsx`
  - Contact List Component: `src/groups/ui/invite/group-invite-contacts.tsx` (`GroupInviteContacts`)
- **Prerequisites**:
  - Android device with phonebook containing contacts with Brazilian phone numbers (`+55...`).
  - WhatsApp installed or accessible via browser.
  - Authenticated user inside an existing group.
- **Exact Manual Steps**:
  - **Sub-scenario 3A: Permission Denied**:
    1. Open group details (`/app/groups/[id]`) and on **Membros** tap **"Link e QR"** to open `GroupInviteModal`.
    2. Tap **"Escolher dos contatos"** (`Users` icon).
    3. When the Android OS permission dialog appears (`android.permission.READ_CONTACTS`), tap **"Não permitir"** (Deny).
    4. Observe error toast: `"Permissão de contatos negada. Verifique as configurações do app."` (or in bill wizard: `"Permita o acesso aos contatos nas configurações do aparelho."`).
    5. Verify modal remains functional and does not crash or lock up.
  - **Sub-scenario 3B: Permission Allowed & Contact Selection**:
    1. Tap **"Escolher dos contatos"** again (or grant permission in OS App Settings and retry).
    2. Tap **"Permitir"** (Allow) on the system dialog.
    3. Observe the native contact picker dialog opening.
    4. Select a contact with a valid mobile phone number.
    5. Verify contact is added to the in-modal list showing contact name and normalized phone format.
  - **Sub-scenario 3C: WhatsApp Invite Dispatch**:
    1. Tap the green **"Enviar"** button next to the contact (or **"Enviar para todos"**).
    2. Verify WhatsApp opens with a pre-filled invitation message containing the group name and unique join URL (`buildWhatsAppLink`).
    3. Switch back to Dividimos.
    4. Verify the contact row displays a green checkmark icon (`Check`) and text **"Aberto"**.
- **Expected Observable Outcomes**:
  - Denial is intercepted gracefully with clear user feedback.
  - Grant launches native picker; contact name and telephone are correctly extracted and normalized via `normalizeBrazilianPhone`.
  - WhatsApp link composition works reliably; contact row reflects dispatched status.

---

### Scenario 4: Speech Input Flow

Tests voice expense capture, microphone permissions, speech-to-text streaming, and Gemini natural language parsing.

- **Surfaces & File Paths**:
  - Voice hook: `src/expenses/ui/voice/use-voice-input.ts` (native/Capacitor, Web Speech, and MediaRecorder engines)
  - Engine choice: `src/shared/device/speech-engine.ts` (`pickSpeechEngine` — Web Speech is never used on Apple mobile WebKit, where recording + `/api/voice/transcribe` is used instead)
  - Android Native Speech: `src/shared/device/native-speech.ts` (`startNativeListening` via `@capgo/capacitor-speech-recognition`)
  - UI Button: `src/expenses/ui/voice/voice-expense-button.tsx` (hook exposes `phase` and `level` for the recording UI)
  - Review Ticket: `src/expenses/ui/voice/voice-review.tsx` (`VoiceReview` — editable "Confira sua conta" ticket under the mic card)
  - API Routes: `src/app/api/voice/parse/route.ts`, `src/app/api/voice/transcribe/route.ts`
  - Parser: `src/expenses/server/parse-spoken-expense.ts`
  - Transcriber: `src/expenses/server/transcribe-audio.ts` (Gemini audio → PT-BR text)
  - Client sync: `src/expenses/application/capture-voice.ts` (`parseVoiceExpenseCommand`, `transcribeVoiceAudio`)
- **Prerequisites**:
  - Physical device or workstation with functioning microphone hardware.
  - Microphone permissions available.
  - Valid `GEMINI_API_KEY` configured on backend.
  - Group with existing member handles for participant matching.
- **Exact Manual Steps**:
  1. In `/app/bill/new`, tap **"Falar"** (Mic icon), or use the voice button in group expenses.
  2. Verify the voice card displays **"Falar conta"**.
  3. Tap the microphone button ("Gravar conta").
  4. **Permission Test**:
     - If prompted for microphone permission (`RECORD_AUDIO` on Android, browser prompt on web), deny once to observe `"Permissão do microfone negada."`.
     - Grant permission and tap again.
  5. Verify listening state activates: the card displays **"Ouvindo…"** and **"Toque para parar e revisar"**.
  6. Speak naturally in Brazilian Portuguese, e.g.:
     `"Almoço no restaurante 85 reais pago por mim dividido com Lucas"`
     or
     `"Padaria 42 reais"`
  7. Observe interim transcript streaming in real-time beneath the button.
  8. Tap the microphone button again (or allow silence detection to automatically stop).
  9. Observe request sent to `/api/voice/parse` and response handled.
  10. Observe the `VoiceReview` ticket ("Confira sua conta") opening under the mic card:
      - Title parsed (e.g. "Almoço no restaurante").
      - Amount parsed into Brazilian Real (e.g. "R$ 85,00").
      - Expense type categorized (single amount vs itemized).
      - Participants attributed (or highlighted with warning `"Atribua todos os participantes antes de confirmar"` if confidence is low).
  11. Edit title or amount if necessary, and tap **"Confirmar"**.
- **Expected Observable Outcomes**:
  - Real-time Portuguese speech-to-text transcript displays during recording.
  - Gemini parses expense parameters accurately from unstructured voice command.
  - `VoiceReview` allows human review and manual override before hydrating into store.

---

### Scenario 5: AI / OCR Provider Results Reviewed Before Saving

Tests that Gemini receipt OCR output is treated strictly as an untrusted draft requiring human verification and correction before any ledger database mutation.

- **Surfaces & File Paths**:
  - API Route: `src/app/api/receipt/ocr/route.ts`
  - OCR Logic: `src/expenses/server/read-receipt.ts` (`parseReceiptImage` via `@google/genai` Gemini 2.5 Flash)
  - Validation & Deadline: `src/expenses/application/scan-receipt.ts` (`assertReconciledReceipt`)
  - Review Screen: `src/expenses/ui/receipt/scanned-items-review.tsx` (`ScannedItemsReview`)
  - Item Row Editor: `src/expenses/ui/receipt/receipt-item-row.tsx` (`ReceiptItemRow`)
  - Persistence Boundary: `src/expenses/ui/wizard/use-wizard-submit.ts`, `src/expenses/application/create-expense-with-group.ts` (`createExpenseWithGroup`), `src/expenses/application/append-expense.ts` (`appendNewExpense`)
- **Prerequisites**:
  - Printed or digital receipt image containing multiple line items, subtotal, and optional service fee.
  - Valid `GEMINI_API_KEY`.
  - Authenticated session in Dividimos.
- **Exact Manual Steps**:
  1. Capture or select receipt photo via **"Ler a nota"** and tap **"Processar"**.
  2. Wait for OCR processing to complete; observe arrival at the `ScannedItemsReview` screen.
  3. Verify all candidate data rendered in editable controls:
     - Merchant title in editable input field.
     - Occurrence date in `DateField` (defaults to receipt date or today).
     - Individual line items in `ReceiptItemRow` list, one line each. Tapping the name opens the name, quantity and amount in place.
     - **"Por unidade"** and **"Compartilhado"** only on lines with 2 or more units.
     - Subtotal, service fee percentage and fee-inclusive total in `BillTotals`, with the total last.
  4. Perform interactive edits:
     - Change an item's description text.
     - Adjust an item's amount; verify subtotal and total update immediately.
     - Open an unwanted line item and tap **"Remover"**; verify total recalculates.
     - Tap **"Adicionar item"** to append a new item with name and price.
     - Modify service fee percentage (e.g., from 10% to 0% or 15%); verify fee recalculation.
  5. **Inspect Persistence Boundary**:
     - Check network traffic and database state: confirm that **zero** rows have been inserted into `ledger_expenses` or `ledger_expense_versions`. The OCR output exists purely in client memory.
  6. Tap **"Dividir manualmente"**:
     - Verify **"Com quem?"** asks for the people when the bill has no group yet.
     - Verify the bill opens on the item division (`SplitSection`).
     - Assign items to group members.
  7. Tap **"Salvar conta"**:
     - Verify the signed append executes (`append_expense_version`), committing the validated, human-reviewed expense to the database.
- **Expected Observable Outcomes**:
  - OCR candidate data is completely editable before commitment.
  - Generative non-determinism does not break processing; arithmetic reconciliation is enforced.
  - Database persistence occurs only after explicit human confirmation and split assignment.

---

### Scenario 6: Push Notification Delivery and Deep Linking

Tests end-to-end push notification delivery via Firebase Cloud Messaging (FCM) on a physical Android device and Web Push in desktop browsers.

- **Surfaces & File Paths**:
  - Native Push Registration: `src/notifications/application/native-push.ts` (`PushNotifications.register`)
  - Push Subscription Route, native and web: `src/app/api/push/subscribe/route.ts`
  - Push Hook: `src/notifications/ui/use-push-notifications.ts` (`usePushNotifications`)
  - Notification Routing & Action: `src/shell/ui/frame/use-push-tap-listener.ts` (`PushNotifications.addListener("pushNotificationActionPerformed")`)
  - Android Manifest & Notification Icon: `android/app/src/main/AndroidManifest.xml`, `android/app/src/main/res/drawable/ic_stat_notification.xml`
  - Backend FCM Dispatch: `src/notifications/server/send-fcm.ts`
- **Prerequisites**:
  - Physical Android device running Android 13+ with Google Play Services (emulators often fail FCM token generation or drop background notifications).
  - Built debug or signed release APK containing valid `android/app/google-services.json`.
  - Server configured with `FCM_PROJECT_ID`, `FCM_SERVICE_ACCOUNT_EMAIL`, and `FCM_PRIVATE_KEY` (and `NEXT_PUBLIC_VAPID_PUBLIC_KEY` for web push).
  - Two distinct user accounts: User A (recipient on physical Android) and User B (sender).
- **Exact Manual Steps**:
  1. On the physical Android device, sign in as User A.
  2. Navigate to `/app/settings` (or respond to the in-app notification prompt).
  3. Toggle **"Receber neste aparelho"** ON and tap **"Ativar"** in the panel that explains the notifications.
  4. On Android 13+, observe OS prompt: `"Permitir que o app Dividimos envie notificações?"`. Tap **"Permitir"** (Allow).
  5. Confirm toggle displays enabled. In developer logs, verify `PushNotifications.addListener("registration")` fired and POSTed the FCM device token to `/api/push/subscribe`.
  6. Place the Dividimos app on User A's device into the background (press Home or lock the screen).
  7. On User B's device (or web browser), perform an action that triggers a notification for User A (e.g. record an expense involving User A, send a nudge, or record a settlement).
  8. On User A's physical Android device, observe:
     - Notification sound and/or vibration triggers.
     - Android status bar displays the Dividimos white silhouette icon (`ic_stat_notification`).
     - System notification shade displays the notification title, message body, and time.
  9. Tap the notification in the Android system shade.
  10. Observe Dividimos brings itself to the foreground and `pushNotificationActionPerformed` routes directly to the target group or expense URL.
- **Expected Observable Outcomes**:
  - FCM device token is registered and persisted in the database for User A.
  - Notification arrives reliably over the air on physical hardware while app is backgrounded.
  - Notification tap deep-links to the referenced resource.

---

### Scenario 7: Image Shared from Another App

Tests that the phone's share menu lists Dividimos for an image and that the image arrives. `e2e/synthetic/shared-image.spec.ts` covers everything after the menu; only a real phone shows the menu.

- **Surfaces & File Paths**:
  - Chrome on Android: `share_target` in `src/app/manifest.ts` and the share target section of `public/sw.js`
  - Android app: the `SEND` filter in `android/app/src/main/AndroidManifest.xml` and `SharedImagePlugin.java`
  - iPhone app: `ios/App/ShareExtension/` and `ios/App/App/SharedImagePlugin.swift`
  - Page: `src/app/app/share/page.tsx`, `src/shell/ui/shared-image/`
  - Image kept on the device: `src/shared/device/shared-image.ts`, and `native-shared-image.ts` for the store apps
- **Prerequisites**:
  - Physical Android device and iPhone with the Dividimos app from the store (TestFlight for the iPhone). Run the steps with the app closed and again with it open.
  - The same Android device with Dividimos installed from Chrome. An install from before this feature shows up in the menu a day or two after the first launch, when Chrome updates it, or right after it is removed and installed again.
  - An account that owes someone in a group.
  - A screenshot of an order and a comprovante saved as an image.
- **Exact Manual Steps**:
  1. Open the order screenshot in the gallery, share it and pick **Dividimos**.
  2. Tap **"Uma conta"** and verify the reading starts without opening the camera.
  3. In a bank app, share a comprovante as an image and pick **Dividimos**.
  4. Tap **"Eu mandei um Pix para…"**, pick the person, compare the amount with the comprovante on screen and register it.
  5. Share two images at once.
  6. Sign out, share an image and sign in again.
  7. Share a link or a text.
  8. Android app only: share an image, close the app with the back gesture and open it again from the recent apps.
  9. iPhone only: take a screenshot, tap its preview and share it from there, without saving it first.
- **Expected Observable Outcomes**:
  - **"O que você mandou?"** opens with the image that was just shared, never an earlier one.
  - The payment shows in the group and the comprovante is gone when sharing ends.
  - With two images, Chrome's page says only the first one opened. The store apps are not in the menu.
  - After signing in, the page opens with the image shared before.
  - Dividimos is not in the menu for a link or a text.
  - From the recent apps, the app opens at the start and not at the image shared before.
  - On the iPhone, the app opens by itself. If the menu says **"Imagem pronta"** instead, opening the app by hand shows the image.

## Feature Map

`e2e/feature-map.ts` lists what users can do in Dividimos, how they get there, and which tests prove it works. Agents verifying or exploring the app read it instead of guessing routes and labels.

- `features`: each entry has an `id` (`area.slug`), a PT-BR `name`, an `area`, `reach` and `proofs`.
- `reach`: the pages where the feature happens, written as `src/app` paths with `(group)` segments dropped and `[params]` kept. Each page lists the visible labels a user taps or fills, in order, starting from the bottom navigation or the screen that links there. Placeholders like `<pessoa>` stand for labels that depend on data; an empty list means only the URL leads there.
- `proofs`: `{ kind, file, title }` naming a unit or integration test under `src/`, a synthetic spec in `e2e/synthetic/`, an ambient probe in `ambient/`, or a credentialed acceptance scenario in this file (`file: "TESTING.md"`, the heading text without `#`). For tests, `title` is the exact `test`, `it` or `describe` title.
- `notFeatures`: pages users never act on (redirects, static legal text, the maintenance notice), each with its reason.

`e2e/feature-map.test.ts` runs with the unit tests. It fails when a `page.tsx` is neither reached by a feature nor listed in `notFeatures`, when a mapped route has no page, when a route is both, when a feature has no reach or repeats an id, and when a proof names a missing file or title. A feature without proofs shows up as a `todo` named `no proof: <id>`.

A new user-facing feature gets its entry, with at least one proof, in the same PR. Renaming or deleting a cited test means updating the proof.

## CI

The three push-time test layers run in GitHub Actions on push to `main` and on pull requests; the ambient canaries run on their own schedule:

| Workflow | File | What it runs |
|----------|------|-------------|
| CI | `.github/workflows/ci.yml` | Unit tests, type check, lint |
| Integration | `.github/workflows/integration.yml` | Integration tests against local Supabase |
| Synthetic | `.github/workflows/synthetic.yml` | Synthetic E2E tests against local Supabase + dev server |
| Design Examples | `.github/workflows/design.yml` | Every component catalog example against the layout rules and every screen preview, on a dev server with no Supabase running |
| Ambient | `.github/workflows/ambient.yml` | Production canaries (bot probes + web smoke), every 6 hours or manual dispatch |
| Weekly Explorer | `.github/workflows/explorer.yml` | A cheap model exploring the local app; one `explorer` issue per run with findings, every Monday or manual dispatch |

## Environment variables

All test layers need these (set by `./scripts/dev-setup.sh` or `supabase start`):

| Variable | Required by |
|----------|-------------|
| `NEXT_PUBLIC_SUPABASE_URL` | Integration, Synthetic, Flow |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Integration, Synthetic, Flow |
| `SUPABASE_SERVICE_ROLE_KEY` | Integration, Synthetic, Flow |
| `SERVER_SECRET_KEYS` | Integration |
| `SUPABASE_DB_URL` | Integration (test-runner Postgres credential for the direct `pg` connections used by `withPg` and by test-data cleanup; not an application environment setting) |
| `RATE_LIMIT_DISABLED` | Integration (set to `0` in CI; the limiter wrapper's non-production Vitest-only bypass reads this, but a suite-wide `1` would make rate-limit enforcement tests false-green) |
| `E2E_BASE_URL` | Synthetic (defaults to `http://localhost:3000`) |
| `AMBIENT_SUPABASE_URL`, `AMBIENT_SUPABASE_ANON_KEY`, `AMBIENT_SUPABASE_SERVICE_ROLE_KEY`, `AMBIENT_SUPABASE_JWT_SECRET`, `AMBIENT_BOT_KEY_SEED`, `AMBIENT_BASE_URL`, `AMBIENT_GOOGLE_CLIENT_ID` | Ambient (production canaries; workflow secrets/vars, never `.env.local`) |
| `AMBIENT_EXPERIMENTAL` | Ambient web probes (`1` runs the experimental specs; unset on the schedule) |
| `EXPLORER` | Weekly Explorer (`1` adds the `explorer` Playwright project) |
| `OPENROUTER_API_KEY` | Weekly Explorer (`EXPLORER_OPENROUTER_API_KEY` in the `explorer` GitHub environment, which allows only `main`) |
| `EXPLORER_MODEL`, `EXPLORER_MAX_STEPS`, `EXPLORER_MAX_USD`, `EXPLORER_REASONING`, `EXPLORER_SEED` | Weekly Explorer (defaults `deepseek/deepseek-v4.1-flash-1214`, `200`, `0.75`, `low`, random) |
| `GEMINI_API_KEY` | Credentialed Acceptance (live Gemini OCR and voice expense parsing) |
| `FCM_PROJECT_ID` | Credentialed Acceptance (Android native push via Firebase Cloud Messaging) |
| `FCM_SERVICE_ACCOUNT_EMAIL` | Credentialed Acceptance (FCM v1 service account email) |
| `FCM_PRIVATE_KEY` | Credentialed Acceptance (FCM v1 service account private key) |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | Credentialed Acceptance (Web Push VAPID public key) |
| `VAPID_PRIVATE_KEY` | Credentialed Acceptance (Web Push VAPID private key) |
| `VAPID_SUBJECT` | Credentialed Acceptance (Web Push contact URI) |
