import { test } from "@playwright/test";
import { FLOWS } from "../../src/app/design/screens/flows";
import { findScreen, PAGES } from "../../src/app/design/screens/pages";
import { screenEntries, type ScreenEntry } from "../../src/app/design/screens/screen";
import { captureScreen, SCREEN_SETTINGS } from "./capture-screen";

const COLUMNS = 6;
const GAP = 24;

const CHOICES = [
  "npm run preview -- <flow, page or screen>",
  `Flows: ${FLOWS.map(({ slug }) => slug).join(", ")}`,
  `Pages: ${PAGES.map(({ slug }) => slug).join(", ")}`,
  `Screens: ${PAGES.flatMap(screenEntries).map(({ ref }) => ref).join(", ")}`,
].join("\n");

function screensNamed(name: string): ScreenEntry[] {
  const flow = FLOWS.find(({ slug }) => slug === name);
  const page = PAGES.find(({ slug }) => slug === name);
  const entry = findScreen(name);
  if (flow) return flow.screens.flatMap((ref) => findScreen(ref) ?? []);
  if (page) return screenEntries(page);
  if (entry) return [entry];
  throw new Error(`Nothing to preview is called "${name}".\n${CHOICES}`);
}

const names = (process.env.PREVIEW ?? "").split(" ").filter(Boolean);
if (names.length === 0) throw new Error(CHOICES);
const entries = names.flatMap(screensNamed);

function sheetHtml(shots: readonly { entry: ScreenEntry; image: Buffer }[], width: number): string {
  const figures = shots.map(
    ({ entry, image }) =>
      `<figure><figcaption><b>${entry.ref}</b><br>${entry.title}</figcaption><img width="${width}" src="data:image/png;base64,${image.toString("base64")}"></figure>`,
  );
  return `<meta name="viewport" content="width=device-width"><style>body{margin:0;padding:${GAP}px;display:flex;flex-wrap:wrap;gap:${GAP}px;background:#d4d4d8;font:16px/1.4 sans-serif}figure{margin:0;width:${width}px}figcaption{padding-bottom:8px}img{display:block}</style>${figures.join("")}`;
}

for (const { id, width, height, isMobile, colorScheme } of SCREEN_SETTINGS) {
  test.describe(id, () => {
    test.use({ viewport: { width, height }, isMobile, hasTouch: isMobile, colorScheme });

    test("draws the chosen screens on one image", async ({ page, context }) => {
      test.setTimeout(60_000 + entries.length * 30_000);

      const shots: { entry: ScreenEntry; image: Buffer }[] = [];
      for (const entry of entries) {
        const screen = await context.newPage();
        shots.push({ entry, image: await captureScreen(screen, entry, id) });
        await screen.close();
      }

      const columns = Math.min(entries.length, COLUMNS);
      await page.setViewportSize({ width: columns * (width + GAP) + GAP, height });
      await page.setContent(sheetHtml(shots, width));
      const path = `design-shots/preview/${names.join("+").replaceAll("/", "-")}-${id}.png`;
      await page.screenshot({ path, fullPage: true });
      console.log(path);
    });
  });
}
