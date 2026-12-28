import type { Page } from "@playwright/test";

export async function loseNextAnswer(page: Page, rpc: string, onSent?: () => void): Promise<void> {
  await page.route(`**/rest/v1/rpc/${rpc}`, async (route) => {
    onSent?.();
    const response = await route.fetch();
    await response.body();
    await route.abort("connectionfailed");
  }, { times: 1 });
}
