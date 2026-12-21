import { expect, test } from "@playwright/test";
import { horizontalOverflow, scanLayoutInPage } from "../layout-checks";
import { SETTINGS, scaleRootFont } from "../layout-matrix/settings";

const exampleFilter = process.env.DESIGN_EXAMPLE;

for (const setting of SETTINGS.filter((candidate) => candidate.isMobile && candidate.height > candidate.width)) {
  test.describe(setting.id, () => {
    test.use({
      viewport: { width: setting.width, height: setting.height },
      isMobile: setting.isMobile,
      hasTouch: setting.isMobile,
      colorScheme: setting.colorScheme,
    });

    test("every example passes the layout checks", async ({ page }) => {
      if (setting.textScale !== 1) await page.addInitScript(scaleRootFont, setting.textScale);
      const errors: string[] = [];
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
      });
      page.on("pageerror", (error) => errors.push(error.message));

      await page.goto("/design/frame");
      expect.soft(await page.evaluate(scanLayoutInPage), "/design/frame").toEqual([]);
      expect.soft(errors, "/design/frame").toEqual([]);
      const listed = await page
        .locator("a[data-example]")
        .evaluateAll((links) => links.flatMap((link) => link.getAttribute("data-example") ?? []));
      const refs = exampleFilter
        ? listed.filter((ref) => ref === exampleFilter || ref.startsWith(`${exampleFilter}/`))
        : listed;
      expect(refs.length).toBeGreaterThan(0);

      for (const ref of refs) {
        errors.length = 0;
        await page.goto(`/design/frame?e=${encodeURIComponent(ref)}`);
        const example = page.locator(`[data-example-ready="${ref}"]`);
        await example.waitFor();
        await page.evaluate(async () => {
          await document.fonts.ready;
        });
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
  });
}
