import { resolve } from "node:path";
import { test } from "../fixtures";
import { startLayoutShiftObserver } from "../layout-checks";
import { localOrigin } from "../local-origin";
import { MATRIX_REPORT_DIR, writePart, type CellPart } from "./findings";
import { planCells } from "./plan";
import { runScreens } from "./screens";
import { scaleRootFont, settingById } from "./settings";
import { buildWorld } from "./shapes";
import { createVisitor } from "./visit";

const outputDir = resolve(MATRIX_REPORT_DIR);

test.describe.configure({ mode: "parallel" });

for (const cell of planCells()) {
  const setting = settingById(cell.setting);

  test.describe(cell.id, () => {
    test.use({
      viewport: { width: setting.width, height: setting.height },
      isMobile: setting.isMobile,
      hasTouch: setting.isMobile,
      colorScheme: setting.colorScheme,
    });

    test("visits every screen of the cell", async ({ baseURL, context, page, seed, loginAs }) => {
      const appOrigin = localOrigin("baseURL", baseURL);
      const supabaseOrigin = localOrigin("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL);
      await context.addInitScript(startLayoutShiftObserver);
      if (setting.textScale !== 1) await context.addInitScript(scaleRootFont, setting.textScale);
      await context.route("**/*", (route) => {
        const { origin } = new URL(route.request().url());
        return origin === appOrigin || origin === supabaseOrigin ? route.continue() : route.abort("blockedbyclient");
      });
      const world = await buildWorld(cell.shape, cell.id, seed);
      await loginAs(world.viewer, { navigate: false });
      const part: CellPart = { cell: cell.id, shape: cell.shape, setting: cell.setting, complete: false, visits: [] };
      await writePart(outputDir, part);
      const beforeVisit = () => seed.resetKeyReadBudget(world.viewer.id);
      await runScreens(page, world, createVisitor(page, part, outputDir, beforeVisit));
      part.complete = true;
      await writePart(outputDir, part);
    });
  });
}
