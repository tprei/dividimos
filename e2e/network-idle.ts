import type { Page } from "@playwright/test";

const RPC_PATH = "/rest/v1/rpc/";

export async function expectRpcIdle(
  page: Page,
  { quietMs = 5_000, timeoutMs = 30_000 }: { quietMs?: number; timeoutMs?: number } = {},
): Promise<void> {
  const counts = new Map<string, number>();
  const { promise, resolve, reject } = Promise.withResolvers<void>();

  const settle = (error?: Error): void => {
    page.off("request", onRequest);
    clearTimeout(quiet);
    clearTimeout(deadline);
    if (error) reject(error);
    else resolve();
  };

  const onRequest = (request: { url(): string }): void => {
    const url = request.url();
    const at = url.indexOf(RPC_PATH);
    if (at === -1) return;
    const name = url.slice(at + RPC_PATH.length).split(/[/?#]/)[0];
    counts.set(name, (counts.get(name) ?? 0) + 1);
    clearTimeout(quiet);
    quiet = setTimeout(() => settle(), quietMs);
  };

  const deadline = setTimeout(() => {
    const summary = [...counts]
      .sort(([, a], [, b]) => b - a)
      .map(([name, count]) => `  ${name}: ${count}`)
      .join("\n");
    settle(new Error(`No ${quietMs}ms without an RPC call within ${timeoutMs}ms. RPC calls seen:\n${summary}`));
  }, timeoutMs);

  let quiet = setTimeout(() => settle(), quietMs);

  page.on("request", onRequest);
  await promise;
}
