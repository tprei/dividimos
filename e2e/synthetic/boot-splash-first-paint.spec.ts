import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";

const YELLOW = "#fea101";

/**
 * Serves the launch page as far as the opening of <body>, which is what a
 * phone paints when the rest of the document has not arrived yet.
 */
async function openBeforeTheSplashArrives(page: Page): Promise<void> {
  await page.route("**/*.js", (route) => route.abort());
  await page.route("**/app", async (route) => {
    const response = await route.fetch();
    const html = await response.text();
    const splash = html.indexOf('<div id="boot-splash"');
    expect(splash).toBeGreaterThan(0);
    await route.fulfill({ response, body: html.slice(0, splash) });
  });
  await page.goto("/app");
}

async function installAsWebApp(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (query) => {
      const list = real(query);
      if (query.includes("display-mode: standalone")) Object.defineProperty(list, "matches", { value: true });
      return list;
    };
  });
}

async function paintedColor(page: Page): Promise<string> {
  const png = await page.screenshot({ animations: "allow" });
  const pixel = await sharp(png).extract({ left: 2, top: 2, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
  return `#${pixel.toString("hex")}`;
}

function themeColors(page: Page): Promise<string[]> {
  return page.locator('meta[name="theme-color"]').evaluateAll((metas) => metas.map((meta) => meta.getAttribute("content") ?? ""));
}

test.use({ colorScheme: "dark", serviceWorkers: "block" });

test.describe("Boot splash first paint in dark mode", () => {
  test("an installed web app is yellow before the splash element exists", async ({ page }) => {
    await installAsWebApp(page);
    await openBeforeTheSplashArrives(page);

    expect(await paintedColor(page)).toBe(YELLOW);
    expect(await themeColors(page)).toEqual(["#FEA101", "#FEA101"]);
  });

  test("the mark sits where the launch image drew it on an iPhone with a status bar", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 797 });
    await page.addInitScript(() => {
      Object.defineProperty(window.navigator, "standalone", { value: true });
      Object.defineProperty(window.screen, "width", { value: 390 });
      Object.defineProperty(window.screen, "height", { value: 844 });
    });
    await installAsWebApp(page);
    await page.route("**/*.js", (route) => route.abort());
    await page.route("**/app", async (route) => {
      const response = await route.fetch();
      const html = await response.text();
      const end = html.indexOf("</svg></div>", html.indexOf('<div id="boot-splash"'));
      expect(end).toBeGreaterThan(0);
      await route.fulfill({ response, body: html.slice(0, end + "</svg></div>".length) });
    });
    await page.goto("/app");

    const mark = await page.locator("#boot-splash svg").boundingBox();
    expect(mark).toEqual({ x: 141, y: 321, width: 108, height: 108 });
  });

  test("a browser tab is never yellow", async ({ page }) => {
    await openBeforeTheSplashArrives(page);

    expect(await paintedColor(page)).not.toBe(YELLOW);
    expect(await themeColors(page)).toEqual(["#09243f", "#09243f"]);
  });

  test("reduced motion gets no yellow", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await installAsWebApp(page);
    await openBeforeTheSplashArrives(page);

    expect(await paintedColor(page)).not.toBe(YELLOW);
    expect(await themeColors(page)).toEqual(["#09243f", "#09243f"]);
  });

  test("the theme comes back when the splash ends", async ({ page }) => {
    await installAsWebApp(page);
    await page.goto("/app");

    await expect(page.locator("html")).not.toHaveAttribute("data-splash");
    await expect.poll(() => paintedColor(page)).not.toBe(YELLOW);
    await expect.poll(async () => new Set(await themeColors(page))).toEqual(new Set(["#09243f"]));
  });
});
