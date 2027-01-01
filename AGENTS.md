# Agent Instructions

This file is for AI coding agents working in this repository. Follow it unless a human gives a more specific instruction.

> **This is NOT the Next.js you know.** This project runs Next.js 16, which has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.

## Mission

Build Dividimos as a sovereign, Brazil-first expense-splitting app. Every expense belongs to a group; the server stores signed, encrypted ledger facts (expense versions, settlements and their voids, membership facts) and never computes balances — each device verifies signatures and folds the facts into its own per-viewer projection (Splitwise-inspired). Settlements happen via Pix, with keys kept in device vaults; the server only stores vault ciphertext. Optimize for reviewability, product learning, and operational simplicity. Do not optimize for scale before the product asks for it.

## Current Stack Decision

Use this as the default architecture:

- Framework: Next.js 16 (App Router), React 19.
- Language: TypeScript.
- Backend / database: Supabase (PostgreSQL + Row-Level Security + Auth + Realtime). The Next.js API routes and Supabase RPC functions are the backend.
- Auth: Supabase Auth with Google ID tokens everywhere (web redirect, Credential Manager on Android, native Google Sign-In on iOS) and native Sign in with Apple on iOS. No phone, no 2FA.
- Client state: Zustand.
- Styling: Tailwind CSS v4 + shadcn/ui + Framer Motion.
- Tests: Vitest + React Testing Library (unit and integration), Playwright (synthetic E2E).
- Mobile: Capacitor 8 (Android and iOS). The iOS project lives in `ios/App`, uses CocoaPods, and builds with the shared `Dividimos` scheme.
- Deploy: Vercel (frontend), Supabase (database).

Do not introduce a separate backend service, an ORM (Prisma, Drizzle), Redis, a message queue, a background worker, a dedicated search service, a different state library (Redux, Recoil, Jotai), or protobuf/gRPC unless the user explicitly asks or the product requirement makes it unavoidable (imports enforced by lint).

## Product Constraints

- The app is PT-BR first. Keep user-facing copy informal, Brazilian, and useful.
- Authentication is Google on every platform plus Sign in with Apple in the iOS app (App Store guideline 4.8). Do not remove Apple from iOS, and do not add phone, password, or 2FA flows (password, OTP, and MFA calls enforced by lint). Linking Apple and Google on one account goes through `linkIdentity` from the signed-in session; never merge accounts by name or email.
- Money is integer centavos in the store and types. In the database it exists only inside `*_ct` ciphertext columns, which the server never reads. Never floating point for arithmetic (enforced by lint in `src/shared/kernel`, `src/ledger`, every `infrastructure` folder, and the money modules of `src/expenses/domain`).
- Users are discovered by exact `@handle` only. No search, no listing, no enumeration (fuzzy filters enforced by lint).
- Pix keys never reach the server in the clear. The owner's device seals the key into the vault (`users.pix_ct`) and shares epoch-bound group copies (`group_member_pix`) under the group keyring; the EMV QR Code is built on the device. The server stores ciphertext only.

## Reviewability Rules

AI code must be easy for a human to audit.

- Prefer boring, explicit code.
- Keep files small: at most 400 lines in `src/`, not counting blank lines, comments and tests (enforced by lint).
- Keep functions small: at most 150 lines, counted the same way (enforced by lint).
- The files listed in `filesWithALongFunction` and `longFiles` in `eslint.config.mjs` are temporary exceptions to those two limits. The lists only shrink, and no new file goes on them.
- Do not create broad abstractions before there is repeated pain.
- Do not add dependencies without explaining why.
- Do not generate styling blobs.
- Do not create or version Markdown artifacts unless a human explicitly asks for them.
- Do not create `docs/*` trees. Architecture and product decisions belong in `README.md` unless a human explicitly chooses another home.
- Do not hide business rules in UI components, hooks, middleware, or database triggers.
- Do not mix unrelated refactors into feature work.
- All hooks must run before any early returns (React rules of hooks).
- **Never use `eslint-disable`, `eslint-disable-next-line`, or `eslint-disable-line` comments** (enforced by lint). Fix the underlying code instead. For `exhaustive-deps`, use `useCallback`/`useRef` to stabilize references. For `no-explicit-any`, add proper types. If a lint rule is genuinely wrong for the project, change the ESLint config.
- Gate dev-only code behind `process.env.NODE_ENV === "production"` checks.
- Before writing or reviewing SQL migrations, follow `agent-guidance/WRITING_MIGRATIONS.md`.
- Follow the writing guides in `agent-guidance/writing/WRITING_TYPESCRIPT.md` and `agent-guidance/writing/STACKED_DIFFS.md`.

## Domain-Driven Design

Use product language in code and boundaries:

- `expense`
- `group`
- `balance`
- `settlement`
- `share`
- `payer`
- `item`
- `pix key`
- `handle`
- `user`
- lifecycle: `active` ⇄ `deleted` (soft delete, version history)

Each idea has one word in the code, and each product concept has one folder. The word list, the folder list with its import order, and the table of where to change what are in `README.md` under "Estrutura".

Keep domain rules separate from delivery mechanisms:

- Next.js API routes and Supabase RPC functions translate requests, enforce atomicity, and persist data.
- Pure domain math — currency conversion, debt simplification, Pix EMV encoding — lives in the `domain` folder of its context and in `src/shared/kernel`, in functions with no I/O.
- Zustand stores and React components present state and collect intent; they do not own business rules.
- SQL migrations under `supabase/migrations/` persist and query data; they are the database source of truth and include tables, constraints, RPCs, grants, realtime, and triggers. Access is RPC-only.

Do not create generic `manager`, `processor`, `util`, or `service` packages when a domain name would be clearer.

## Frontend Rules

- Use Next.js App Router and React primitives first. Keep TypeScript simple.
- Keep business logic out of JSX. Move reusable presentation into components; keep screens as orchestration.
- All hooks must run before any early returns.
- Zustand is the client state library. Consolidate data fetching at the load boundary; components receive data as props or read from the store.
- Screens never call Supabase. All network lives in the `application` and `infrastructure` folders of each context, through `rpc()` in `src/shared/backend/rpc.ts`; components read the Zustand store or receive data as props (enforced by lint in `src/app`, every `ui` folder, and `src/store`; `eslint.config.mjs` lists the sign-in and server pages that may).
- Ask for confirmation through `useConfirmation`; never `window.confirm`, `alert`, or `prompt` (enforced by lint).
- A control that expands, collapses or changes the screen always reveals something the person could not do before. A chevron that only hides or shows text is not a control: show the text, or leave it out.
- When every edit to something that already exists has to be saved, save it automatically and leave out the Save button. The change shows at once, saves in the background, and goes back with a message if the server refuses it. Creating something new, and steps that commit for other people (`Fechar conta`, `Registrar conta`), keep their button.
- Amber, green, and yellow fills (`primary`, `success`, `warning`) are too pale to read: text and icons use the matching `-text` tone (enforced by lint).
- Use design-system tokens and shadcn/ui primitives. Do not scatter raw colors (enforced by lint in Tailwind classes and inline styles), spacing, or typography.
- Never join two facts with a middle dot (`·`), typed in the copy or drawn as an element. Put the second fact on its own line or on the other side of the row, or leave it out when the detail screen already shows it. Copy is enforced by lint.
- Color an amount by what it does to the person it belongs to: `Money` in the positive tone when they receive and in the negative tone when they owe, with a sign or a word such as `recebe` or `deve` beside it, because color never carries the meaning alone. Totals, prices, and receipt lines stay neutral.
- Range inputs use global CSS styling in `globals.css`, not inline classes (enforced by lint).
- Use the circular `UserAvatar` component for everybody with an account and `GuestAvatar` for guests. Never render square initial badges.
- Only a guest has the broken circle, with its uneven lines and gaps, and every guest has it at every size. Picking a guest turns that circle amber (`lit`). Never draw a second circle around a guest, and never put a broken circle on a member.
- Keep the Supabase proxy in `src/proxy.ts` as `export async function proxy()` (enforced by lint).
- The Pix vault owns display derivation: `Me` and UI `User` carry no key or hint; mask and validate on the device (`src/settlements/domain/pix-code.ts`). Never import `src/shared/backend/server-secrets.ts` (server-only Apple/push secrets) from a client component (enforced by lint).
- Keep user-facing copy in PT-BR.
- Do not add animation, state, or UI libraries without a clear reason. Framer Motion is already present.

### Computed amounts

- An amount the app works out from a split (a per-person share, what a person would pay on joining, a running `Sua parte`) has a dotted underline and is a button. Tapping it opens an anchored popover (`src/shared/ui/popover.tsx`) with the calculation: each operand with its label, the people it is divided among, and the result. Amounts printed on the receipt (line totals, unit prices, fees, the bill total) stay plain text and never get the underline. Inside a control whose tap does something else, such as a room item row, the amount stays plain, and the same screen shows its calculation behind that person's total.
- Build this once as a shared component on top of `Money`. Screens do not restyle the underline or assemble their own popover.
- The popover shows the operands the projection already used (`src/rooms/domain/room-preview.ts` for rooms). A component never redoes the arithmetic to explain it.
- The amount updates in place when its inputs change. Word it as what the person pays, never as an increase (`a mais`).
- A host action that assigns a computed amount to other people (dividing leftover items, adjusting a split) sends the item revisions that amount was computed from, and the RPC rejects a mismatch with `stale_version`. Entering or leaving a shared item sends no revision, because its per-person amount keeps moving as people come and go.
- The button follows the touch-target rule below, and its accessible name is the amount followed by `ver cálculo`.

### Loading states

Every wait is visible. A round trip takes 1 to 5 seconds for our users, so any change that adds or moves an `await` also ships the state people see while it runs. Before calling a change done, name each new wait and what is on screen during it.

- **An action that waits** passes `pending` to the `Button`, `IconButton`, or `PillButton` that was tapped, and, when the button has text, `pendingLabel` with the gerund of its own verb (`Salvar` becomes `Salvando…`). The flag turns on before the first `await` and off when the action settles. When success navigates away it stays on, because clearing it in `finally` after `router.push` leaves a live button on the old screen and the second tap repeats the action. `disabled` alone is not feedback. In a list, only the tapped row is pending. A retry is an action too: pass `retrying` to `SyncErrorState` or `MoneyReadState`. Lint reports an `onClick` on these three when its handler awaits a call into an `application/` folder without `pending`, and follows that handler through hooks and props into other files. When the person sees the wait somewhere else, as when the row itself moves, list the component and prop in `waitsShownElsewhere` in `eslint.config.mjs`. It does not see `onSubmit`, plain `<button>` and `ListRow`, or `fetch`, so check those yourself.
- **An action that worked** and is about to change the screen passes `done` and `doneLabel`. Optimistic changes that already moved the screen need neither.
- **A read whose content can be drawn** shows a `Skeleton` with the boxes of the screen that is coming: same header, same back button, same row heights, so nothing moves when the data lands. Wrap it in `role="status"` with an `aria-label`.
- **A new screen** under `src/app/app` gets its skeleton in `src/shell/ui/frame/route-skeleton.tsx`. The shell shows it when the app opens on that screen without saved data, and 120 ms into any navigation from one `/app` screen to another. `route-skeleton.test.tsx` fails when no pattern there matches the screen, so check that yours is not caught by a broader one. A back button inside it calls `useScreenBack`, because the router has not left the old screen yet.
- **A wait with no shape** (a pull, a thinking assistant, a lost connection) shows `BrandMark`. Its states morph from whatever is on screen, so keep one mounted and change its `state`; never swap two.
- **Empty is not pending.** An empty state, a zero, or `Nada encontrado` renders only after its read finished. Check `reads`, `bootstrapStatus`, or `reconcile.status` in the store, and treat `undefined` as still loading. A failed read shows its error with a retry and never leaves a skeleton behind.
- **Lazy code** passes `loading` to `dynamic()` (enforced by lint).
- Never import a lucide spinner, use `animate-spin`, or build a placeholder from `animate-pulse` and `bg-muted` (enforced by lint). Placeholders use `bg-skeleton` through `Skeleton`, because `bg-muted` cannot be seen on a card. The Google and Apple sign-in buttons are the exception, because another brand's logo may not appear inside them.
- Loading art is vector: SVG in the app, a vector drawable or SVG asset in the native projects. Never add a GIF, a Lottie file, or a PNG for it.
- Loading motion animates only `transform` and `opacity`. Animating `background-position`, size, position, or color repaints on the main thread every frame, and cheap Android phones drop frames.
- A new wait gets a test that holds the promise open and asserts what the person sees before it settles.

### Mobile surfaces

- One overlay decision rule: change the content in place when the row or card can hold it; an anchored popover (`src/shared/ui/popover.tsx`) for short contextual actions, menus and notification previews; a bounded dialog for substantial input or QR content. There are no drawers or bottom sheets.
- `useAppViewport` in `src/shared/device/use-app-viewport.ts` is the only owner of visual-viewport geometry (enforced by lint). Read `--app-viewport-height`, `--app-viewport-top`, and `--app-viewport-width` instead of measuring again, and never subtract the keyboard height a second time.
- Editable text is at least 16px on any device with touch input (`text-base fine-only:text-sm`, enforced by lint), because anything smaller makes iOS Safari zoom on focus. `fine-only` (in `globals.css`) matches only when no pointer is coarse: a landscape phone is wider than `md`, and an iPad with a trackpad or a touchscreen laptop reports a fine primary pointer but still zooms on a finger tap. A caller that sets its own size repeats it under `fine-only:` (`text-4xl fine-only:text-4xl`). Never prevent pinch zoom or set `maximumScale` to stop it (enforced by lint).
- Touch targets are at least 44px, measured on the control's own box: no invisible pseudo-element hit areas. Small visuals sit inside a 44px box (`PillButton` for one-tap pills, the `icon` button size); in a dense row, take the extra height from the row's own padding with negative margins instead of growing the row. A native checkbox or radio keeps its control and gets a clickable `<label>` row of at least 44px.
- Wizard footers sit in normal flow after the content, not fixed over it.
- Pull-to-refresh is allowlisted to the top-level list routes in `src/shell/domain/shell-routes.ts`. Detail screens, wizards, settings, and anything with a slider never refresh from a gesture.
- `usePullGesture` in `src/shared/device/use-pull-gesture.ts` is the only pull-down recognizer (enforced by lint). Besides the shell's refresh, the group screen uses it to open and close the group profile in place, and the DM screen uses it to open and close the other person's profile in place (both `?view=info`, via `useInfoView`); those pulls never refresh.
- Honour `prefers-reduced-motion`: movement is removed, not merely shortened.

### Component catalog

- `/design` shows every reusable component as live examples. A component in `src/shared/ui` has a `<component>.examples.tsx` beside it, and so do the reusable ones a context owns, such as `src/people/ui/user-avatar.tsx`. Each is registered in `src/app/design/catalog.ts`, and `catalog.test.tsx` fails when a component has neither examples nor an entry with its reason in that test's `WITHOUT_EXAMPLES` list. `/design/frame` lists every example as plain text.
- Look in the catalog before building a control, because a pattern that already has a component is not rebuilt inside a feature folder.
- A change to how a reusable component looks or behaves changes its examples in the same commit, and a new reusable component ships with its examples.
- Every example set has a `useWhen`: one plain sentence that starts with `Use it` and joins what the component is for with what to reach for instead, with no semicolons, parentheses or second sentence.
- An example renders the real component with fixture props, with no network, no session and no randomness, and it reads the clock only to hold steady a component that reads it too.
- `npm run test:design` renders every example at the layout matrix's phone settings with reduced motion and fails on a layout finding, horizontal overflow or a console error. `DESIGN_EXAMPLE=<slug>` limits it to one set, and the PNGs land in `design-shots/`. It is the visual proof for a component change; screen changes still follow `agent-guidance/VISUAL_CHANGES.md`.
- When an example fails because the component breaks a rule, fix the component instead of skipping, allowlisting or reshaping the example.

### Screen previews

- `/design` also shows every page of the app and the flows between them, with sample data and no login. `npm run preview -- <flow, page or screen>` saves them as PNGs plus one combined image, in light and dark. Use it to look at any UI work before showing it, and design new UI there before its backend exists. See "Screen changes" in `agent-guidance/VISUAL_CHANGES.md`.
- Every page has filled, empty and loading previews in `src/app/design/screens/pages.ts`, or the reason a state cannot exist. A change to what a page shows changes its previews in the same commit, and a new page ships with its previews. `screens.test.tsx` fails when a page has none or when no previewed page imports a component; it cannot see a state you forgot to draw, so list every new one.
- A preview renders the real page component. It never copies markup from a screen, and product code never checks whether it is inside a preview. When a state needs data, add it to `src/app/design/screens/sample/`.

## Backend / Data Rules

- Every table has RLS enabled with zero policies and no `anon`/`authenticated` grants. Every read and write is a `SECURITY DEFINER` RPC that checks membership first in the ordered migration files under `supabase/migrations/`.
- `ledger_expense_versions` (one row per edit: `money_ct`, `content_ct`, and `room_bill_ct` ciphertexts, author signature, hash chain) and `ledger_settlements` (appends plus signed voids) are the only financial facts, next to `ledger_membership_facts` and `ledger_guests`. Money exists only inside the ciphertext; the server validates ownership, epoch, sequence and sizes, never amounts.
- There is no server balance table. Each device verifies signatures and folds the fact stream (`src/ledger/domain/fold.ts`) into its own per-viewer projection; guests carry a balance until claimed through the ledger guest-claim RPCs, and departed members stay frozen in the fold.
- A guest belongs to the group, and any of its bills can list them. Whoever claims a guest counts as listed by account on all of those bills, in every rule, screen and RPC. The app never writes something that leaves an unclaimed guest with money to receive, because nobody could pay them.
- `src/ledger/domain/fact-rules.ts` decides what a signed fact counts for, and every release replays the whole history through it. It never refuses what an earlier release counted, because that changes balances people already have. A new limit goes in `src/ledger/domain/new-fact-rules.ts`, which only runs before a write is sent.
- Transfers are minimized at read time on the device: `transfersFromBalances` (`src/ledger/domain/transfers.ts`) runs the greedy two-pointer over the folded balances. Never store transfer rows or a minimized graph.
- Expense lifecycle is `active` ⇄ `deleted` (soft delete + append-only versions). There is no draft state. Assignment rooms are drafts outside the money envelope in their own tables (`assignment_rooms` and children); `finalize_assignment_room` appends the version 1 the host sealed on its device. Optimistic concurrency: appends send `expected_version_no` and the RPC rejects a mismatch with `stale_version`.
- The client is local-first: screens read the Zustand store (`src/store/app-store.ts`, persisted to IndexedDB via `src/shared/device/idb-storage.ts`) and never query Supabase. All network lives in each context's `application` and `infrastructure` folders. Mutations patch the store optimistically, roll back per entry on failure, and reconcile with `loadGroup`.
- Realtime is broadcast-only: RPCs `realtime.send` to private `group:<id>` / `chat:<id>` topics authorized by a policy on `realtime.messages`. No tables in the publication.
- Migrations are the database source of truth. Add a new timestamped file under `supabase/migrations/`, write complete definitions, and replay the committed history with `supabase db reset --local`. Never edit, rename, or delete a migration that has landed on `main` or was applied to a shared database. The reset manifest and epoch verifier authorize the reviewed initial sequence replacement; CI checks fresh replay, trusted-epoch equality, generated types, integration behavior, and database security invariants.
- The per-expense cap is `MAX_EXPENSE_CENTS = 99_999_999` cents (enforced by lint). `src/shared/kernel/cents.ts` is the sole owner of this cap and `src/shared/kernel/service-fee.ts` of the fee formula; dividing by 10_000 anywhere else is a lint error. Service fee is integer basis points, computed as nonnegative half-up rounding of `subtotal * basisPoints / 10_000`, enforced on the device before the version is sealed — the server never re-derives money. Item/share/payer/fee equality is exact — never a tolerance or a second rounding convention.
- Migration changes with semantic logic must be covered by integration tests (see Tests).

The remote Supabase instance has meaningful network latency (~1-5s per round trip from Brazil). Every unnecessary query is felt by the user. These rules are non-negotiable.

**Parallel over sequential.** When multiple Supabase queries don't depend on each other's results, run them with `Promise.all`. Never chain `await` calls to independent tables. This applies in both client components and API routes.

**Route auth events through `src/account/application/sign-in-listener.ts`.** Its `attachAuthListener` reacts only to `SIGNED_IN` (reset + re-bootstrap when the user id actually changed) and `SIGNED_OUT` (reset). It ignores `TOKEN_REFRESHED` and `INITIAL_SESSION` — these fire frequently and don't change the signed-in user. Do not add new `onAuthStateChange` subscribers in components (enforced by lint).

**Realtime handlers must patch, not reload.** Chat broadcasts merge the message into the store directly. A `ledger` broadcast only schedules one `loadGroup` for that group — never issue per-event query bursts, and never call multiple full refreshes from a single event.

**Debounce API calls triggered by user input.** Any `useEffect` that fires an API call based on a value the user types must debounce it (500ms). Use a `useRef` timer + an `AbortController` to cancel in-flight requests when a new one starts. See `useHandleLookup` for the established pattern.

**Read shared data from the store, once.** The only code that issues reads is the `application` folder of each context (`src/account/application/start-up.ts` on sign-in, `loadAllGroups` when the conversation list, the bills list or a profile opens and on conversation-list focus, `loadGroup` after a mutation or ledger broadcast, and the API routes' own service-role access). Components never fetch the same table independently — if data is missing from the store, extend the context's loader, not the component.

**Consolidate refreshes at the sync boundary.** When several parts of a screen need fresh data, trigger one `loadGroup` and let the store notify subscribers — do not scatter `useEffect` fetches across components.

## Destructive Operations

Production is Supabase project `sfclcrjeckixhpjfmrox` (dividimos, sa-east-1), Vercel project `dividimos` (team `tpreis-projects`), GCP project `pixwise-491111` (OAuth clients), Firebase project `dividimos-7b394` (FCM). None of these has a deletion lock on the free tier. Agents never run anything in this list; a human runs it, by hand, after reading the command back:

- `supabase projects delete`, `supabase db reset --linked`, `supabase db push` (any target), `supabase migration repair`, `supabase link` to a ref other than `sfclcrjeckixhpjfmrox`, any `DELETE`/`PATCH` against `https://api.supabase.com/v1/projects/*`, revoking the legacy HS256 JWT signing key, disabling the Google provider.
- `vercel env rm`, `vercel project rm`, `vercel domains rm`, `vercel alias rm`.
- `gh secret delete`, `gh variable delete`, deleting workflows.
- Deleting or editing OAuth clients in `pixwise-491111`, deleting the Firebase Android app, rotating the Android keystore.
- Any `pg_dump`/`psql` against production.
- The `synthetic-prod` label and its open issue are managed by the ambient reporter; agents must not delete, relabel, edit, or close them by hand.

Rules:

- `npm run db:assert-ref` is a precondition for the linked push/diff/dry-run path a human runs: it fails unless `supabase/.temp/project-ref` is `sfclcrjeckixhpjfmrox`. A passing check never authorizes `supabase db reset --linked`, `supabase migration repair`, or `supabase link` to another ref — those stay forbidden outright.
- Do not store a Supabase personal access token on disk (`~/.supabase/access-token`) beyond the session that needs it. Revoke it at `https://supabase.com/dashboard/account/tokens` when done.
- Migrations reach production only via a human running `npm run db:assert-ref && supabase db push --linked --dry-run`, reading the plan, then the same command without `--dry-run`. CI never pushes migrations.
- Production configuration names (env vars and secrets, no values) are listed in `README.md` under "Configuração de produção". The production project identifiers are the ones named at the top of this section.

## Tests

Write tests when they reduce real risk.

Tests should verify behavior, not implementation details. Prefer a few clear tests over many fragile ones. Tests must not depend on order or shared mutable state.

- **Migration changes with semantic logic must be covered by integration tests.** Any new or changed RPC, realtime topic, trigger, or constraint in `supabase/migrations/` needs behavior coverage in `*.integration.test.ts` — happy path, denial for non-members, and the edge cases the SQL specifically guards. Fresh replay and security checks do not replace behavior tests.
- **Run heavy checks through `off`.** `offload.toml` declares `check` (tsc, lint and unit tests, run concurrently), `test` (unit tests), `build`, and `soak`. Run `off run <task>` instead of `npx tsc`, `npm run lint`, `npm test`, `npm run build`, or `npm run test:soak` locally; it runs them on a Sprite worker and returns their exit code. If `off` isn't installed, run the commands locally.
- **New user-facing features need a feature-map entry.** Add the feature to `e2e/feature-map.ts` with how users reach it and at least one proof: a test or acceptance scenario that exercises it. `e2e/feature-map.test.ts` fails when a page is unmapped or a proof names a test that does not exist. See "Feature Map" in `TESTING.md`.

## Pull Requests

- Never push directly to `main`.
- Changes to `main` must go through PRs.
- Keep the lines a person has to review under 1,000 per PR. Changes nobody reviews line by line don't count: generated code, lockfiles, snapshots, moved files, and the import paths a move or rename rewrites. See "PR Size" in `CONTRIBUTING.md`.
- Split larger work into stacked PRs.
- CI must pass before merge.
- Human review is required.
- AI review can assist, but cannot approve its own work.
- Merging requires explicit human authorization; agents never merge PRs on their own, including "to unblock" a stack.
- Never pass `--delete-branch` or `-d` to `gh pr merge`: deleting a merged base branch auto-closes every child PR that targets it.
- Before deleting any branch, query GitHub for open PRs targeting it; any result, failed, or incomplete query forbids the deletion. See `agent-guidance/writing/STACKED_DIFFS.md`, "Merging And Branch Cleanup".

## Stacked Diffs

For large work, follow `agent-guidance/writing/STACKED_DIFFS.md`.

Use Graphite CLI for stack management when it is available. If it is unavailable, use plain Git. Either way, the output must be normal GitHub PRs with the standard stack section, position-prefixed titles, passing CI, and human review.

Merging follows "Merging And Branch Cleanup" in that guide: merges are human-authorized and happen bottom-up, one PR at a time. `gh pr merge --delete-branch`/`-d` is forbidden. Graphite submission does not make a GitHub merge stack-aware — after each merge, restack, resubmit, and verify the remaining PR bases before the next merge. Repair untracked or invalid parents with `gt track`, never with resets, cherry-picks, or force pushes. One writer per stack; worktrees share refs and metadata.

## Documentation

Update `README.md` when architecture decisions change. Update `CONTRIBUTING.md` when workflow rules change. Keep guidance direct and current; do not write aspirational architecture that the repo does not follow.
