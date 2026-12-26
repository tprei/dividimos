import { readdirSync } from "node:fs";
import { basename } from "node:path";
import { expect, test } from "@playwright/test";
import { horizontalOverflow, scanLayoutInPage } from "../layout-checks";
import { SETTINGS, scaleRootFont } from "../layout-matrix/settings";
import { collectErrors, settleLayout } from "./page-checks";

const exampleFilter = process.env.DESIGN_EXAMPLE;
const filteredSlug = exampleFilter?.split("/")[0];

const slugs = readdirSync("src", { encoding: "utf8", recursive: true })
  .filter((entry) => entry.endsWith(".examples.tsx"))
  .map((entry) => basename(entry, ".examples.tsx"))
  .filter((slug) => filteredSlug === undefined || slug === filteredSlug)
  .sort();

for (const setting of SETTINGS.filter((candidate) => candidate.isMobile && candidate.height > candidate.width)) {
  test.describe(setting.id, () => {
    test.use({
      viewport: { width: setting.width, height: setting.height },
      isMobile: setting.isMobile,
      hasTouch: setting.isMobile,
      colorScheme: setting.colorScheme,
    });

    test.beforeEach(async ({ page }) => {
      if (setting.textScale !== 1) await page.addInitScript(scaleRootFont, setting.textScale);
    });

    test("the example index passes the layout checks", async ({ page }) => {
      const errors = collectErrors(page);
      await page.goto("/design/frame");
      await page.locator("a[data-example]").first().waitFor();
      expect.soft(await settleLayout(page), "the index settles").toBe(true);
      expect.soft(await page.evaluate(scanLayoutInPage)).toEqual([]);
      expect.soft(errors).toEqual([]);
    });

    for (const slug of slugs) {
      test(`${slug} examples pass the layout checks`, async ({ page }) => {
        const errors = collectErrors(page);
        await page.goto("/design/frame");
        const listed = await page
          .locator(`a[data-example^="${slug}/"]`)
          .evaluateAll((links) => links.flatMap((link) => link.getAttribute("data-example") ?? []));
        const refs = exampleFilter?.includes("/") ? listed.filter((ref) => ref === exampleFilter) : listed;
        expect(refs.length).toBeGreaterThan(0);

        for (const ref of refs) {
          errors.length = 0;
          await page.goto(`/design/frame?e=${encodeURIComponent(ref)}`);
          const example = page.locator(`[data-example-ready="${ref}"]`);
          await example.waitFor();
          await expect(example.locator("[data-loading]")).toHaveCount(0);
          expect.soft(await settleLayout(page), `${ref} settles`).toBe(true);
          expect.soft(await page.evaluate(scanLayoutInPage), ref).toEqual([]);
          const { scrollWidth, clientWidth } = await example.evaluate((element) => ({
            scrollWidth: element.scrollWidth,
            clientWidth: element.clientWidth,
          }));
          expect
            .soft(horizontalOverflow(scrollWidth, clientWidth), `${ref} is ${scrollWidth}px wide in a ${clientWidth}px frame`)
            .toBe(false);
          await page.screenshot({ path: `design-shots/${ref}-${setting.id}.png`, animations: "disabled" });
          expect.soft(errors, ref).toEqual([]);
        }
      });
    }
  });
}
