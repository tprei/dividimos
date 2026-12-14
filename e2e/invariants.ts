import { errors, type BrowserContext, type Page } from "@playwright/test";

type InvariantName =
  | "server-error"
  | "page-error"
  | "console-error"
  | "busy-forever"
  | "request-storm"
  | "react-dev-warning";

export type InvariantOptOuts = Partial<Record<InvariantName, string>>;

interface Violation {
  invariant: InvariantName;
  message: string;
}

export interface InvariantMonitor {
  watch(context: BrowserContext): void;
  checkSettled(): Promise<void>;
  closeContexts(reason: string): Promise<void>;
  violations(): Violation[];
}

const STORM_WINDOW_MS = 5_000;
const STORM_LIMIT = 250;

// WebKit reports each fetch it cancels when a page navigates as a page error and a console error, delivered around that navigation.
const NAVIGATION_CANCEL_WINDOW_MS = 2_000;
const WEBKIT_NAVIGATION_CANCEL = /^Fetch API cannot load .* due to access control checks\.$/;

// The browser's own logs: the network log (5xx responses are already server-error, and 4xx are refusals the app
// handles), WebKit's warning about the Android keyboard directive in the viewport meta, which Chromium honors, and
// the note that the app closed a realtime socket that was still connecting.
const BROWSER_LOGS = [
  /^Failed to load resource: /,
  /^Viewport argument key "interactive-widget" not recognized and ignored\.$/,
  /^WebSocket connection to '[^']*' failed: WebSocket is closed before the connection is established\.$/,
];

const BUSY_SELECTOR = '[aria-busy="true"], [role="status"][aria-label^="Carregando"], [role="status"][aria-label^="Gerando"]';
const BUSY_SETTLE_MS = 20_000;

const REACT_DEV_WARNINGS = [
  /Encountered two children with the same key/,
  /change in the order of Hooks/,
  /Rendered (?:more|fewer) hooks/,
  /Invalid hook call/,
  /Hydration failed because/,
  /tree hydrated but some attributes/,
  /There was an error while hydrating/,
];

interface Tally {
  invariant: InvariantName;
  description: string;
  count: number;
}

interface StormSample {
  at: number;
  endpoint: string;
}

interface PageError {
  error: Error;
  at: string;
  page: Page | null;
  time: number;
}

interface ConsoleError {
  text: string;
  at: string;
  page: Page | null;
  time: number;
}

interface PageNavigation {
  page: Page;
  time: number;
}

// Between a main-frame navigation request and its commit only the outgoing document runs script.
interface DocumentSwap {
  page: Page;
  start: number;
  commit: number;
}

interface MonitorOrigins {
  appOrigin: string;
  supabaseOrigin: string;
}

export function createInvariantMonitor({
  appOrigin,
  supabaseOrigin,
}: MonitorOrigins): InvariantMonitor {
  const tallies = new Map<string, Tally>();
  const stormSamples: StormSample[][] = [];
  const pageErrors: PageError[] = [];
  const consoleErrors: ConsoleError[] = [];
  const navigations: PageNavigation[] = [];
  const documentSwaps: DocumentSwap[] = [];
  const swapStarts = new Map<Page, number>();
  const contexts: BrowserContext[] = [];
  let closing = false;

  const tally = (invariant: InvariantName, description: string) => {
    const key = `${invariant}\n${description}`;
    const entry = tallies.get(key);
    if (entry) {
      entry.count += 1;
    } else {
      tallies.set(key, { invariant, description, count: 1 });
    }
  };

  return {
    watch(context) {
      const samples: StormSample[] = [];
      stormSamples.push(samples);
      contexts.push(context);

      context.on("page", (page) => {
        page.on("framenavigated", (frame) => {
          if (frame !== page.mainFrame()) return;
          const time = performance.now();
          navigations.push({ page, time });
          const start = swapStarts.get(page);
          if (start === undefined) return;
          documentSwaps.push({ page, start, commit: time });
          swapStarts.delete(page);
        });
      });

      context.on("requestfailed", (request) => {
        if (request.isNavigationRequest()) swapStarts.delete(request.frame().page());
      });

      context.on("request", (request) => {
        if (request.isNavigationRequest()) {
          const frame = request.frame();
          const page = frame.page();
          if (frame === page.mainFrame() && !swapStarts.has(page)) swapStarts.set(page, performance.now());
          return;
        }
        const url = new URL(request.url());
        if (
          request.method() === "OPTIONS" ||
          url.origin !== supabaseOrigin ||
          !url.pathname.startsWith("/rest/v1/")
        ) {
          return;
        }
        samples.push({
          at: performance.now(),
          endpoint: `${request.method()} ${url.pathname}`,
        });
      });

      context.on("response", (response) => {
        if (response.status() < 500) return;
        const { origin } = new URL(response.url());
        if (origin !== appOrigin && origin !== supabaseOrigin) return;
        tally(
          "server-error",
          `${response.status()} ${response.request().method()} ${response.url()}`,
        );
      });

      context.on("weberror", (webError) => {
        const page = webError.page();
        pageErrors.push({
          error: webError.error(),
          at: page?.url() ?? "unknown page",
          page,
          time: performance.now(),
        });
      });

      context.on("console", (message) => {
        if (closing || message.type() !== "error") return;
        const text = message.text();
        const page = message.page();
        const at = page?.url() ?? "unknown page";
        if (REACT_DEV_WARNINGS.some((pattern) => pattern.test(text))) {
          tally("react-dev-warning", `${text.split("\n")[0]} at ${at}`);
          return;
        }
        if (BROWSER_LOGS.some((pattern) => pattern.test(text))) return;
        consoleErrors.push({ text, at, page, time: performance.now() });
      });
    },

    async checkSettled() {
      for (const context of contexts) {
        for (const page of context.pages()) {
          const busy = await unsettledBusy(page);
          if (busy.length > 0) {
            tally("busy-forever", `${busy.join(", ")} still loading ${BUSY_SETTLE_MS / 1000}s after the test ended at ${page.url()}`);
          }
        }
      }
    },

    async closeContexts(reason) {
      closing = true;
      await Promise.all(contexts.map((context) => context.close({ reason })));
    },

    violations() {
      const found: Violation[] = [];
      for (const { invariant, description, count } of tallies.values()) {
        found.push({
          invariant,
          message: `${invariant}: ${description} (x${count})`,
        });
      }
      found.push(...pageErrorViolations(pageErrors, navigations));
      found.push(...consoleErrorViolations(consoleErrors, navigations, documentSwaps));
      for (const samples of stormSamples) {
        const storm = busiestWindow(samples);
        if (storm && storm.count > STORM_LIMIT) {
          found.push({
            invariant: "request-storm",
            message: `request-storm: ${storm.count} Supabase REST/RPC requests within ${STORM_WINDOW_MS / 1000}s from one browser context (limit ${STORM_LIMIT}); busiest: ${storm.endpoints}`,
          });
        }
      }
      return found;
    },
  };
}

function pageErrorViolations(
  pageErrors: readonly PageError[],
  navigations: readonly PageNavigation[],
): Violation[] {
  const counts = new Map<string, number>();
  for (const { error, at, page, time } of pageErrors) {
    // Playwright splits WebKit's "Fetch API cannot load <url> due to access control checks." at the first colon, so the URL sits in the error name.
    const cancelledByNavigation =
      error.name.startsWith("Fetch API cannot load ") &&
      error.message.endsWith(" due to access control checks.") &&
      navigations.some(
        (navigation) =>
          navigation.page === page &&
          Math.abs(navigation.time - time) <= NAVIGATION_CANCEL_WINDOW_MS,
      );
    if (cancelledByNavigation) continue;
    const description = `${error.message} at ${at}`;
    counts.set(description, (counts.get(description) ?? 0) + 1);
  }
  return [...counts].map(
    ([description, count]): Violation => ({
      invariant: "page-error",
      message: `page-error: ${description} (x${count})`,
    }),
  );
}

function consoleErrorViolations(
  consoleErrors: readonly ConsoleError[],
  navigations: readonly PageNavigation[],
  documentSwaps: readonly DocumentSwap[],
): Violation[] {
  const counts = new Map<string, number>();
  for (const { text, at, page, time } of consoleErrors) {
    const cancelledByNavigation =
      WEBKIT_NAVIGATION_CANCEL.test(text) &&
      navigations.some(
        (navigation) =>
          navigation.page === page &&
          Math.abs(navigation.time - time) <= NAVIGATION_CANCEL_WINDOW_MS,
      );
    if (cancelledByNavigation) continue;
    const fromOutgoingDocument = documentSwaps.some(
      (swap) => swap.page === page && time >= swap.start && time <= swap.commit,
    );
    if (fromOutgoingDocument) continue;
    const description = `${text.split("\n")[0]} at ${at}`;
    counts.set(description, (counts.get(description) ?? 0) + 1);
  }
  return [...counts].map(
    ([description, count]): Violation => ({
      invariant: "console-error",
      message: `console-error: ${description} (x${count})`,
    }),
  );
}

async function unsettledBusy(page: Page): Promise<string[]> {
  if (page.isClosed()) return [];
  try {
    await page.waitForFunction(
      (selector) => [...document.querySelectorAll(selector)].every((element) => !element.checkVisibility()),
      BUSY_SELECTOR,
      { timeout: BUSY_SETTLE_MS },
    );
    return [];
  } catch (error) {
    if (!(error instanceof errors.TimeoutError)) throw error;
  }
  return page.evaluate((selector) =>
    [...document.querySelectorAll(selector)]
      .filter((element) => element.checkVisibility())
      .map((element) => {
        const label = element.getAttribute("aria-label") ?? element.textContent?.trim().slice(0, 40) ?? "";
        return `<${element.tagName.toLowerCase()} "${label}">`;
      }),
    BUSY_SELECTOR,
  );
}

function busiestWindow(
  samples: readonly StormSample[],
): { count: number; endpoints: string } | null {
  let bestStart = 0;
  let bestEnd = -1;
  let start = 0;
  for (let end = 0; end < samples.length; end += 1) {
    while (samples[end].at - samples[start].at > STORM_WINDOW_MS) {
      start += 1;
    }
    if (end - start > bestEnd - bestStart) {
      bestStart = start;
      bestEnd = end;
    }
  }
  if (bestEnd < 0) return null;

  const perEndpoint = new Map<string, number>();
  for (const { endpoint } of samples.slice(bestStart, bestEnd + 1)) {
    perEndpoint.set(endpoint, (perEndpoint.get(endpoint) ?? 0) + 1);
  }
  const endpoints = [...perEndpoint]
    .sort(([, a], [, b]) => b - a)
    .slice(0, 3)
    .map(([endpoint, n]) => `${endpoint} x${n}`)
    .join(", ");

  return { count: bestEnd - bestStart + 1, endpoints };
}
