import type { BrowserContext } from "@playwright/test";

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
        const page = webError.page()?.url() ?? "unknown page";
        tally("page-error", `${webError.error().message} at ${page}`);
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
