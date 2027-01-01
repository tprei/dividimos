import { expect, test } from "@playwright/test";
import { loginInContext } from "../e2e/fixtures";
import { botExpense } from "./actors";
import { ensureTroupe, type Troupe } from "./bots";
import { note } from "./diary";

// Opt-in: a naming finding should be triaged by a person, not turn the
// scheduled board red. Run with AMBIENT_EXPERIMENTAL=1.
test.skip(process.env.AMBIENT_EXPERIMENTAL !== "1", "set AMBIENT_EXPERIMENTAL=1 to run");

let troupe: Troupe;

test.beforeAll(async () => {
  troupe = await ensureTroupe();
});

interface IdentityScan {
  people: number;
  badLabels: string[];
  clippedNames: string[];
}

/**
 * Reads the payments the way a member reads them. Every row carries the ids of
 * the two people in it, and the label of each is the element with the name as
 * its title. Two people with the same label, or one person with two, is an
 * identity defect, and so is a name wider than its own box.
 */
function scanIdentity(): IdentityScan {
  const badLabels = new Set<string>();
  const clippedNames = new Set<string>();
  const labelOf = new Map<string, string>();
  const ownerOf = new Map<string, string>();

  for (const row of document.querySelectorAll('[id^="transfer-"]')) {
    const ids = row.id.match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g) ?? [];
    const names = row.querySelectorAll<HTMLElement>("span[title]");
    if (ids.length !== 2 || names.length !== 2) badLabels.add(`${row.id} shows ${names.length} names for ${ids.length} people`);
    ids.forEach((id, index) => {
      const name = names[index];
      if (!name) return;
      const label = (name.textContent ?? "").trim();
      const before = labelOf.get(id) ?? label;
      const owner = ownerOf.get(label) ?? id;
      if (before !== label) badLabels.add(`one person renders as "${before}" and "${label}"`);
      if (owner !== id) badLabels.add(`"${label}" renders for two people`);
      labelOf.set(id, label);
      ownerOf.set(label, id);
      if (name.scrollWidth > name.clientWidth) clippedNames.add(`"${label}" is ${name.scrollWidth}px in a ${name.clientWidth}px box`);
    });
  }

  return { people: labelOf.size, badLabels: [...badLabels], clippedNames: [...clippedNames] };
}

/**
 * One bot opens the group's settlement screen. Every member has to appear as
 * exactly one visible label, and names have to fit their own box: the row a
 * person reads to know who pays whom cannot be ambiguous or clipped.
 */
test("[experimental] every member renders one label that fits", async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: troupe.env.baseUrl });
  const page = await ctx.newPage();

  try {
    await loginInContext(ctx, page, troupe.bots[2], { connection: troupe.env });
    await page.goto(`/app/groups/${troupe.groupId}`);
    await expect(page.getByRole("radio", { name: "Saldos" })).toBeVisible({ timeout: 30_000 });

    // A settled group has nothing to read; one expense between two bots
    // gives the area members to render.
    const rows = page.locator('[id^="transfer-"]');
    await expect(rows.first().or(page.getByRole("heading", { name: "Tudo acertado" }))).toBeVisible({
      timeout: 30_000,
    });
    if ((await rows.count()) === 0) {
      const ana = troupe.bots[0];
      const bruno = troupe.bots[1];
      const actor = await troupe.actorFor(ana.id);
      await actor.createExpense(botExpense({
        groupId: troupe.groupId, participants: [ana.id, bruno.id], title: "Sonda de identidade", totalCents: 4321,
      }));
      await expect(rows.first()).toBeVisible({ timeout: 20_000 });
    }

    const scan = await page.evaluate(scanIdentity);
    expect(scan.people, "the payments name somebody").toBeGreaterThan(1);
    expect(scan.badLabels, "one visible label per member").toEqual([]);
    expect(scan.clippedNames, "names fit their row").toEqual([]);
    note(`Identidade: ${scan.people} pessoas no acerto, cada uma com um rótulo único e inteiro`);
  } finally {
    await ctx.close();
  }
});
