import {
  test as base,
  type BrowserContext,
  type BrowserContextOptions,
  type Page,
} from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { SeedHelper, type SeededUser } from "./seed-helper";
import { browserBundle, KEYSTORE_BUNDLE } from "./browser-bundle";
import {
  createInvariantMonitor,
  type InvariantMonitor,
  type InvariantOptOuts,
} from "./invariants";
import { AI_CONSENT_KEY, AI_CONSENT_VERSION } from "../src/expenses/infrastructure/ai-consent";

const APP_BASE_URL = process.env.E2E_BASE_URL || "http://localhost:3000";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface LoginAsOptions {
  navigate?: boolean;
  holdHintSeen?: boolean;
}

interface SessionOptions {
  installAccountKeys?: boolean;
  holdHintSeen?: boolean;
  connection?: { baseUrl: string; supabaseUrl: string };
}

interface PhoneSetup {
  roomGuideUnseen?: boolean;
}

export interface SyntheticFixtures {
  adminClient: SupabaseClient;
  context: BrowserContext;
  seed: SeedHelper;
  loginAs: (user: SeededUser, options?: LoginAsOptions) => Promise<void>;
  newSession: (
    user: SeededUser,
    options?: SessionOptions,
  ) => Promise<{ context: BrowserContext; page: Page }>;
  openContext: (options?: BrowserContextOptions, setup?: PhoneSetup) => Promise<BrowserContext>;
  invariants: InvariantMonitor;
  invariantOptOuts: InvariantOptOuts;
}

// ---------------------------------------------------------------------------
// Cookie-based auth helpers
// ---------------------------------------------------------------------------

function getSupabaseCookieName(supabaseUrl: string): string {
  const hostname = new URL(supabaseUrl).hostname;
  const ref = hostname.split(".")[0];
  return `sb-${ref}-auth-token`;
}

export function buildSessionCookie(user: SeededUser): string {
  const session = {
    access_token: user.accessToken,
    refresh_token: user.refreshToken || "noop",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: user.id, email: user.email },
  };
  const json = JSON.stringify(session);
  return "base64-" + Buffer.from(json).toString("base64url");
}

export async function loginInContext(
  ctx: BrowserContext,
  _pg: Page,
  user: SeededUser,
  options: SessionOptions = {},
): Promise<void> {
  const { baseUrl, supabaseUrl } = options.connection ?? {
    baseUrl: APP_BASE_URL,
    supabaseUrl: requireEnv("NEXT_PUBLIC_SUPABASE_URL"),
  };
  const cookieName = getSupabaseCookieName(supabaseUrl);
  const cookieValue = buildSessionCookie(user);
  const url = new URL(baseUrl);

  await ctx.addCookies([
    {
      name: cookieName,
      value: cookieValue,
      domain: url.hostname,
      path: "/",
    },
  ]);

  await ctx.addInitScript(
    ({ userId, holdHintSeen, consentKey, consentVersion }) => {
      try {
        window.localStorage.setItem(`dividimos_tour_completed_${userId}`, "true");
        if (holdHintSeen) window.localStorage.setItem(`dividimos_hold_hint_seen_${userId}`, "true");
        window.localStorage.setItem(
          consentKey,
          JSON.stringify({
            [userId]: { version: consentVersion, grantedAt: new Date().toISOString() },
          }),
        );
      } catch {
        // localStorage unavailable; tour will show but test can still proceed
      }
    },
    {
      userId: user.id,
      holdHintSeen: options.holdHintSeen !== false,
      consentKey: AI_CONSENT_KEY,
      consentVersion: AI_CONSENT_VERSION,
    },
  );

  if (options.installAccountKeys !== false && user.accountKeys) {
    await seedBrowserKeystore(ctx, supabaseUrl, user.id, user.accountKeys);
  }
}

async function skipSoftwareRenderedDialogBlur(context: BrowserContext): Promise<void> {
  if (context.browser()?.browserType().name() !== "webkit") return;
  await context.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(
      `[data-slot="dialog-overlay"], [data-slot="confirmation-backdrop"] {
        -webkit-backdrop-filter: none !important;
        backdrop-filter: none !important;
      }`,
    );
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}

async function startWithRoomGuideSeen(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    if (window.location.protocol.startsWith("http")) {
      window.localStorage.setItem("dividimos_room_guide_seen", "host");
    }
  });
}

async function seedBrowserKeystore(
  ctx: BrowserContext,
  supabaseUrl: string,
  userId: string,
  keys: { generation: number; bundle: string },
): Promise<void> {
  const page = await ctx.newPage();
  try {
    // Traces record every call's arguments but never a binding's return value,
    // so the private bundle reaches the page only as one.
    await page.exposeBinding("dividimosAccountBundle", () => keys.bundle);
    await page.goto("/offline.html");
    await page.addScriptTag({ content: await browserBundle(KEYSTORE_BUNDLE, supabaseUrl) });
    await page.evaluate(async (input) => {
      const keystore = window.dividimosSeedKeystore;
      const accountBundle = window.dividimosAccountBundle;
      if (!keystore || !accountBundle) throw new Error("the seeded keystore bundle did not load");
      await keystore.seedAccount(input.userId, input.generation, await accountBundle());
    }, { userId, generation: keys.generation });
  } finally {
    await page.close();
  }
}

// ---------------------------------------------------------------------------
// Environment validation
// ---------------------------------------------------------------------------

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `Missing environment variable ${name}. ` +
        "Run ./scripts/dev-setup.sh or set it manually.",
    );
  }
  return value;
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

export const test = base.extend<SyntheticFixtures>({
  adminClient: async ({}, provide) => {
    const supabaseUrl = requireEnv("NEXT_PUBLIC_SUPABASE_URL");
    const serviceRoleKey = requireEnv("SUPABASE_SERVICE_ROLE_KEY");

    const client = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    await provide(client);
  },

  // Teardown order matters: contexts close and invariants are checked before the seeded
  // data is deleted. Auto so every test gets the check, not only tests that seed data.
  seed: [
    async ({ adminClient, invariants, invariantOptOuts }, provide, testInfo) => {
      const helper = new SeedHelper(adminClient);
      await provide(helper);

      try {
        try {
          if (testInfo.status === "passed") await invariants.checkSettled();
        } finally {
          await invariants.closeContexts(
            testInfo.status === "timedOut"
              ? `Test timeout of ${testInfo.timeout}ms exceeded.`
              : "Test ended.",
          );
        }

        const failures = invariants
          .violations()
          .filter(
            ({ invariant }) => invariantOptOuts[invariant] === undefined,
          );
        if (failures.length > 0) {
          throw new Error(
            [
              `${failures.length} invariant violation(s):`,
              ...failures.map(({ message }) => `- ${message}`),
              `Opt out one invariant per test with test.use({ invariantOptOuts: { "<invariant>": "<reason>" } }).`,
            ].join("\n"),
          );
        }
      } finally {
        await helper.cleanup();
      }
    },
    { auto: true },
  ],

  loginAs: async ({ page, context }, provide) => {
    const login = async (
      user: SeededUser,
      options: LoginAsOptions = {},
    ): Promise<void> => {
      const { navigate = true, holdHintSeen } = options;

      await loginInContext(context, page, user, { holdHintSeen });

      if (navigate) {
        await page.goto("/app");
        await page.waitForLoadState("networkidle");
      }
    };

    await provide(login);
  },

  invariantOptOuts: [{}, { option: true }],

  invariants: async ({}, provide) => {
    await provide(
      createInvariantMonitor({
        appOrigin: new URL(APP_BASE_URL).origin,
        supabaseOrigin: new URL(requireEnv("NEXT_PUBLIC_SUPABASE_URL")).origin,
      }),
    );
  },

  context: async ({ invariants, context }, provide) => {
    invariants.watch(context);
    await skipSoftwareRenderedDialogBlur(context);
    await startWithRoomGuideSeen(context);
    await provide(context);
  },

  // Closed by the `seed` teardown with every other watched context.
  openContext: async ({ browser, invariants }, provide) => {
    await provide(async (options, setup) => {
      const context = await browser.newContext(options);
      invariants.watch(context);
      await skipSoftwareRenderedDialogBlur(context);
      if (!setup?.roomGuideUnseen) await startWithRoomGuideSeen(context);
      return context;
    });
  },

  // A second actor needs its own context, but `browser.newContext()` drops the
  // project's device profile, so an iPhone project would silently test a
  // desktop viewport for everyone except the primary actor. Starting from the
  // project's own context options keeps every actor on the same engine,
  // viewport, touch, locale, and motion configuration as the test under test.
  newSession: async (
    {
      openContext,
      contextOptions,
      viewport,
      userAgent,
      deviceScaleFactor,
      isMobile,
      hasTouch,
      locale,
      colorScheme,
      baseURL,
    },
    provide,
  ) => {
    const openSession = async (user: SeededUser, options?: SessionOptions) => {
      const context = await openContext({
        ...contextOptions,
        viewport,
        userAgent,
        deviceScaleFactor,
        isMobile,
        hasTouch,
        locale,
        colorScheme,
        baseURL,
      });

      const page = await context.newPage();
      await loginInContext(context, page, user, options);

      return { context, page };
    };

    await provide(openSession);
  },
});

export { expect } from "@playwright/test";
