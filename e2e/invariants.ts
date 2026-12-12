import type { BrowserContext, Page } from "@playwright/test";

type InvariantName =
  | "server-error"
  | "page-error"
  | "request-storm"
  | "react-dev-warning";

export type InvariantOptOuts = Partial<Record<InvariantName, string>>;

interface Violation {
  invariant: InvariantName;
  message: string;
}

export interface InvariantMonitor {
  watch(context: BrowserContext): void;
  violations(): Violation[];
}

const STORM_WINDOW_MS = 5_000;
const STORM_LIMIT = 250;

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
  seq: number;
}

interface NetEvent {
  page: Page;
  kind: string;
  url: string;
  detail: string;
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
  const netEvents: NetEvent[] = [];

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

      context.on("page", (page) => {
        page.on("request", (request) => {
          netEvents.push({ page, kind: "request", url: request.url(), detail: "" });
        });
        page.on("response", (response) => {
          netEvents.push({
            page,
            kind: "response",
            url: response.url(),
            detail: String(response.status()),
          });
        });
        page.on("requestfinished", (request) => {
          netEvents.push({ page, kind: "finished", url: request.url(), detail: "" });
        });
        page.on("requestfailed", (request) => {
          netEvents.push({
            page,
            kind: "failed",
            url: request.url(),
            detail: request.failure()?.errorText ?? "",
          });
        });
        page.on("framenavigated", (frame) => {
          if (frame === page.mainFrame()) {
            netEvents.push({ page, kind: "navigated", url: frame.url(), detail: "" });
          }
        });
      });

      context.on("request", (request) => {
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
        pageErrors.push({
          error: webError.error(),
          at: webError.page()?.url() ?? "unknown page",
          page: webError.page(),
          seq: netEvents.length,
        });
      });

      context.on("console", (message) => {
        if (message.type() !== "error") return;
        const text = message.text();
        if (!REACT_DEV_WARNINGS.some((pattern) => pattern.test(text))) return;
        const page = message.page()?.url() ?? "unknown page";
        tally("react-dev-warning", `${text.split("\n")[0]} at ${page}`);
      });
    },

    violations() {
      const found: Violation[] = [];
      for (const { invariant, description, count } of tallies.values()) {
        found.push({
          invariant,
          message: `${invariant}: ${description} (x${count})`,
        });
      }
      found.push(...pageErrorViolations(pageErrors, netEvents));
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
  netEvents: readonly NetEvent[],
): Violation[] {
  return pageErrors.map(({ error, at, page, seq }): Violation => {
    // DIAG: url is WebKit's text with Playwright's split undone.
    const url = `${error.name.replace("Fetch API cannot load ", "")}:/${error.message.replace(" due to access control checks.", "")}`;
    const events = netEvents.flatMap((event, index) => {
      if (event.url !== url || index < seq - 80 || index > seq + 20) return [];
      const detail = event.detail ? `(${event.detail})` : "";
      const other = event.page === page ? "" : "[other page]";
      return [`${index - seq}:${event.kind}${detail}${other}`];
    });
    const navigations = netEvents.flatMap((event, index) => {
      if (event.kind !== "navigated" || event.page !== page) return [];
      if (index < seq - 80 || index > seq + 20) return [];
      return [`${index - seq}:${event.url}`];
    });
    const description = `${error.message} at ${at} [DIAG page=${page ? "yes" : "null"}; url=${url}; events=${events.join(" ") || "none"}; navigations=${navigations.slice(-4).join(" ") || "none"}]`;
    return { invariant: "page-error", message: `page-error: ${description}` };
  });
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
