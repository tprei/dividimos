import { test } from "@playwright/test";
import { PAGES } from "../../src/app/design/screens/pages";
import { screenEntries } from "../../src/app/design/screens/screen";
import { captureScreen, SCREEN_SETTINGS } from "./capture-screen";

for (const { id, width, height, isMobile, colorScheme } of SCREEN_SETTINGS) {
  test.describe(id, () => {
    test.use({ viewport: { width, height }, isMobile, hasTouch: isMobile, colorScheme });

    for (const entry of PAGES.flatMap(screenEntries)) {
      test(`${entry.ref} renders`, async ({ page }) => {
        await captureScreen(page, entry, id);
      });
    }
  });
}
