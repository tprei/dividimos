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
}

interface Failure {
  url: string;
  errorText: string;
}

interface PageFailure extends Failure {
  page: Page;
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
  const pageFailures: PageFailure[] = [];
  const failures: Failure[] = [];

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
        page.on("requestfailed", (request) => {
          pageFailures.push({
            page,
            url: request.url(),
            errorText: request.failure()?.errorText ?? "",
          });
        });
      });
      context.on("requestfailed", (request) => {
        failures.push({
          url: request.url(),
          errorText: request.failure()?.errorText ?? "",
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
      found.push(...pageErrorViolations(pageErrors, pageFailures, failures));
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
  pageFailures: readonly PageFailure[],
  failures: readonly Failure[],
): Violation[] {
  const counts = new Map<string, number>();
  for (const { error, at, page } of pageErrors) {
    // DIAG: WebKit's text is `${name}:/${message}` once Playwright splits it at the first colon.
    const text = `${error.name}:/${error.message}`;
    const samePage = pageFailures.filter(
      (failure) => failure.page === page && text.includes(failure.url),
    );
    const anyPage = failures.filter((failure) => text.includes(failure.url));
    const pageUrls = pageFailures
      .filter((failure) => failure.page === page)
      .slice(0, 5)
      .map((failure) => `${failure.url} => ${failure.errorText}`);
    const sameText = samePage.map((failure) => failure.errorText).join(" | ");
    const anyText = anyPage.map((failure) => failure.errorText).join(" | ");
    const description = `${error.message} at ${at} [DIAG name=${JSON.stringify(error.name)}; requestfailed(same page)=${sameText || "none"}; requestfailed(any page)=${anyText || "none"}; same-page failures=${pageUrls.join(", ") || "none"}]`;
    counts.set(description, (counts.get(description) ?? 0) + 1);
  }
  return [...counts].map(
    ([description, count]): Violation => ({
      invariant: "page-error",
      message: `page-error: ${description} (x${count})`,
    }),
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
