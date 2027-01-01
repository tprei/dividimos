import { mkdirSync } from "node:fs";
import { devices, expect, type Page, test } from "@playwright/test";
import { formatBRL } from "../src/shared/kernel/cents";
import { loginInContext } from "../e2e/fixtures";
import { archiveBotGroup, createBotGroup } from "./actors";
import { ensureTroupe, journeyCreator, type Troupe } from "./bots";
import { firstName, note } from "./diary";

// The walk builds its own context, which inherits the Pixel 7 viewport from
// the config but not recordVideo: video is wired up by Playwright's own
// context fixture, so a hand-built context records nothing unless asked.
// Without this the encode step in the workflow finds no webm and the board
// loses its moving part.
const phone = devices["Pixel 7"].viewport;
if (!phone) {
  throw new Error("ambient: the Pixel 7 profile has no viewport to record at");
}

// The recording is meant to be watched, and the walk on its own flips
// through four screens in about eight seconds, which reads as a
// fast-forward. A beat on each screen after its screenshot gives the board's
// video something a person can actually follow, at the cost of a few seconds
// of a step that has minutes of headroom.
const DWELL_MS = 1400;

let troupe: Troupe;
let groupId: string | null = null;

/**
 * Bruno creates the group as he does for journeys: the trips continue the
 * newest group Ana made, and the sweep removes his closed groups.
 */
const walkers = () => [journeyCreator(troupe.bots), troupe.bots[0]] as const;

test.beforeAll(async () => {
  troupe = await ensureTroupe();
});

// A hook still runs, with its own time, after the walk ran out of time.
test.afterEach(async () => {
  const closing = groupId;
  if (closing === null) return;
  groupId = null;
  await Promise.all(walkers().map(async ({ id }) => archiveBotGroup(await troupe.actorFor(id), closing)));
});

/**
 * One phone-sized journey where the bots actually use the app: Ana opens a
 * group with Bruno, creates an expense through the wizard, takes his share
 * back through the payment sheet, and says so in the chat. Reading screens
 * proves almost nothing, so every step here writes something a person could
 * have written. The screenshots and the recording are the Telegram board.
 *
 * Every walk gets a new group, so Ana's bill is the only debt in it and the
 * test knows who pays and how much.
 */
test("bot_ana spends and settles through the app", async ({ browser }) => {
  const [bruno, ana] = walkers();
  // Names the group and the message, so two runs never look the same. The
  // run id is unique per run, and the clock keeps local runs apart.
  const stamp = (process.env.GITHUB_RUN_ID ?? String(Date.now())).slice(-6);
  const groupName = `Pizza dos bots ${stamp}`;
  const actors = await Promise.all([bruno, ana].map(({ id }) => troupe.actorFor(id)));
  // Kept before the group is complete, so one that fails halfway is archived too.
  groupId = crypto.randomUUID();
  await createBotGroup({ groupId, name: groupName, actors });
  const ctx = await browser.newContext({
    baseURL: troupe.env.baseUrl,
    recordVideo: { dir: "test-results/ambient-video", size: phone },
  });
  const page = await ctx.newPage();
  // Logging in opens a page of its own, which is recorded too. The board
  // takes the first recording it finds, so only the walk's may stay.
  const loginPages: Page[] = [];
  ctx.on("page", (opened) => loginPages.push(opened));
  mkdirSync("ambient-shots", { recursive: true });

  try {
    await loginInContext(ctx, page, ana, { connection: troupe.env });

    await page.goto("/app/groups");
    const groupLink = page.getByRole("link", { name: new RegExp(groupName) });
    await expect(groupLink).toBeVisible({ timeout: 20000 });
    await page.screenshot({ path: "ambient-shots/1-groups.png" });
    await page.waitForTimeout(DWELL_MS);

    // Ana creates the expense the way a person does, through the wizard, not
    // through an RPC: the query carries the title and the total in centavos
    // exactly as the chat shortcut does.
    const shareCents = 1000 + Math.floor(Math.random() * 4000);
    const totalCents = shareCents * 2;
    const title = `Pizza da madrugada ${new Date().toISOString().slice(11, 16)}`;
    await page.goto(
      `/app/bill/new?groupId=${groupId}` +
        `&title=${encodeURIComponent(title)}&amount=${totalCents}` +
        `&participantIds=${ana.id},${bruno.id}&payerId=${ana.id}`,
    );
    // The query answers every question, so the bill opens on the last screen.
    const create = page.getByRole("button", { name: "Salvar conta" });
    await expect(create).toBeVisible({ timeout: 20000 });
    await page.screenshot({ path: "ambient-shots/2-nova-conta.png" });
    await page.waitForTimeout(DWELL_MS);
    await expect(create).toBeEnabled({ timeout: 20000 });
    await create.click();
    await expect(page).toHaveURL(/\/app\/bill\/[0-9a-f-]{8,}/i, { timeout: 30000 });
    note(`Ana criou "${title}" de ${formatBRL(totalCents)} pelo app, dividindo com ${firstName(troupe.bots, bruno.id)}`);
    await page.waitForTimeout(DWELL_MS);

    // Then money actually moves: Bruno's share comes back to Ana, recorded
    // from the chat sheet the way a person settles up.
    await page.goto(`/app/groups/${groupId}/chat`);
    await page.getByRole("button", { name: "Adicionar", exact: true }).click();
    await page.getByRole("button", { name: "Registrar pagamento" }).click();
    // The dialog starts from the debt: Bruno paid, and all of it.
    const confirm = page.getByTestId("group-payment-confirm");
    await expect(confirm).toHaveText(`Registrar ${formatBRL(shareCents)}`, { timeout: 30000 });
    await expect(page.getByRole("radio", { name: /^Bruno.* pagou$/ })).toBeChecked();
    await page.screenshot({ path: "ambient-shots/3-pagamento.png", animations: "disabled" });
    await page.waitForTimeout(DWELL_MS);

    await expect(page.getByTestId("chat-thread")).toHaveAttribute("aria-busy", "false", {
      timeout: 30000,
    });
    const settlementCards = page.getByTestId("event-settlement-card");
    await expect(settlementCards).toHaveCount(0);
    await confirm.click();
    await expect(settlementCards).toHaveCount(1, { timeout: 30000 });
    await expect(settlementCards).toContainText(formatBRL(shareCents));
    note(`${firstName(troupe.bots, bruno.id)} acertou com Ana pela conversa do grupo`);

    const input = page.getByRole("textbox", { name: "Mensagem", exact: true });
    await expect(input).toBeVisible({ timeout: 20000 });
    const message = `paguei a pizza, quem falta? #${stamp}`;
    // Typed rather than injected: fill() sets the value in one frame, so the
    // recording showed the message appearing from nowhere.
    await input.pressSequentially(message, { delay: 45 });
    await page.getByRole("button", { name: "Enviar mensagem" }).click();
    // Assert on the bubble, not on any text node: the composer stays disabled
    // with the typed text while the send is in flight, so getByText matches
    // the textarea value too and strict mode refuses the pair.
    await expect(page.getByRole("paragraph").filter({ hasText: message })).toBeVisible({
      timeout: 20000,
    });
    await page.screenshot({ path: "ambient-shots/4-chat.png" });
    await page.waitForTimeout(DWELL_MS);

    note(`Ana escreveu "${message}" no grupo, pelo celular`);
  } finally {
    await ctx.close();
    await Promise.all(loginPages.map((opened) => opened.video()?.delete()));
  }
});
