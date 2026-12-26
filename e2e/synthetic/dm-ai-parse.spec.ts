import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures";

const MOCK_PARSE_RESULT = {
  title: "Uber",
  amountCents: 2500,
  expenseType: "single_amount",
  splitType: "equal",
  items: [],
  participants: [],
  payerHandle: "SELF",
  merchantName: "Uber",
  confidence: "high",
};

async function enterAiMode(page: Page) {
  await page.getByRole("button", { name: "Adicionar", exact: true }).click();
  await page.getByRole("button", { name: "Conta com IA", exact: true }).click();
  await expect(page.getByRole("button", { name: "Desativar IA", exact: true })).toHaveAttribute("aria-pressed", "true");
}

test.describe("DM AI parse", () => {
  test("sparkle toggle visually activates AI mode", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice AI" });
    const bob = await seed.createUser({ name: "Bob AI" });
    const dm = await seed.createDmGroup(alice, bob);

    await loginAs(alice);
    await page.goto(`/app/conversations/${bob.id}`);
    await page.waitForLoadState("networkidle");

    await expect(page.getByRole("textbox", { name: "Mensagem", exact: true })).toBeVisible();
    await enterAiMode(page);
    await expect(page.getByRole("textbox", { name: "Descrever conta com IA", exact: true })).toBeFocused();

    void dm;
  });

  test("submitting in AI mode with a mocked parse shows the draft card", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Draft AI" });
    const bob = await seed.createUser({ name: "Bob Draft AI" });
    const dm = await seed.createDmGroup(alice, bob);

    await page.route("**/api/chat/parse", async (route) => {
      await route.fulfill({ json: MOCK_PARSE_RESULT });
    });

    await loginAs(alice);
    await page.goto(`/app/conversations/${bob.id}`);
    await page.waitForLoadState("networkidle");

    await enterAiMode(page);
    await page.getByTestId("chat-input").fill("uber 25 eu paguei");
    await page.keyboard.press("Enter");

    // Loading skeleton appears briefly
    // Wait for draft card to appear
    const draftCard = page.getByTestId("chat-draft-card");
    await expect(draftCard).toBeVisible({ timeout: 5000 });

    await expect(page.getByTestId("draft-title")).toHaveText("Uber");
    await expect(page.getByTestId("draft-amount")).toHaveText("R$ 25,00");

    // Both action buttons must be visible
    await expect(page.getByTestId("draft-edit-button")).toBeVisible();
    await expect(page.getByTestId("draft-confirm-button")).toBeVisible();

    void dm;
  });

  test("the Edit button navigates to the wizard with prefilled parameters", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Edit AI" });
    const bob = await seed.createUser({ name: "Bob Edit AI" });
    const dm = await seed.createDmGroup(alice, bob);

    await page.route("**/api/chat/parse", async (route) => {
      await route.fulfill({ json: MOCK_PARSE_RESULT });
    });

    await loginAs(alice);
    await page.goto(`/app/conversations/${bob.id}`);
    await page.waitForLoadState("networkidle");

    await enterAiMode(page);
    await page.getByTestId("chat-input").fill("uber 25 eu paguei");
    await page.keyboard.press("Enter");

    await expect(page.getByTestId("chat-draft-card")).toBeVisible({
      timeout: 5000,
    });

    await page.getByTestId("draft-edit-button").click();

    await expect(page).toHaveURL(/\/app\/bill\/new.*groupId=/, { timeout: 5000 });
    const url = new URL(page.url());
    expect(url.searchParams.get("groupId")).toBe(dm.id);
    expect(url.searchParams.get("title")).toBe("Uber");
    expect(url.searchParams.get("amount")).toBe("2500");
  });

  test("the Confirm button creates the expense via confirmChatDraft", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Confirm AI" });
    const bob = await seed.createUser({ name: "Bob Confirm AI" });
    const dm = await seed.createDmGroup(alice, bob);

    await page.route("**/api/chat/parse", async (route) => {
      await route.fulfill({ json: MOCK_PARSE_RESULT });
    });

    await loginAs(alice);
    await page.goto(`/app/conversations/${bob.id}`);
    await page.waitForLoadState("networkidle");

    await enterAiMode(page);
    await page.getByTestId("chat-input").fill("uber 25 eu paguei");
    await page.keyboard.press("Enter");

    await expect(page.getByTestId("chat-draft-card")).toBeVisible({
      timeout: 5000,
    });

    await page.getByTestId("draft-confirm-button").click();

    // Draft card disappears after confirmation
    await expect(page.getByTestId("chat-draft-card")).not.toBeVisible({
      timeout: 8000,
    });

    const expenseIds = await seed.expenseIds(dm.id);

    expect(expenseIds).toHaveLength(1);
    const expenseId = expenseIds[0];
    if (typeof expenseId !== "string") throw new Error("No saved expense");

    const versionNos = await seed.expenseVersionNos(expenseId);

    expect(versionNos).toHaveLength(1);
    const detail = await seed.getExpense(alice.id, expenseId);
    expect(detail.expense.status).toBe("active");
    expect(detail.current.title).toBe("Uber");
    expect(detail.current.totalCents).toBe(2500);

    const events = (await seed.groupEvents(dm.id, ["expense_created"])).filter(
      (event) => event.expenseId === expenseId,
    );

    expect(events).toHaveLength(1);
  });

  test("a second AI bill in the same visit is confirmed and saved too", async ({
    page,
    seed,
    loginAs,
  }) => {
    const raoni = await seed.createUser({ name: "Raoni Duas" });
    const jurema = await seed.createUser({ name: "Jurema Duas" });
    const dm = await seed.createDmGroup(raoni, jurema);
    const parsed = [
      { title: "Açaí", amountCents: 1754 },
      { title: "Pousada", amountCents: 32750 },
    ];
    await page.route("**/api/chat/parse", async (route) => {
      await route.fulfill({ json: { ...MOCK_PARSE_RESULT, merchantName: null, ...parsed.shift() } });
    });

    await loginAs(raoni);
    await page.goto(`/app/conversations/${jurema.id}`);
    await page.waitForLoadState("networkidle");

    const card = page.getByTestId("chat-draft-card");
    const saved = page.getByTestId("event-expense-card");

    await enterAiMode(page);
    await page.getByTestId("chat-input").fill("açaí 17,54 eu paguei");
    await page.keyboard.press("Enter");
    await expect(card.getByTestId("draft-title")).toHaveText("Açaí");
    await card.getByRole("button", { name: "Confirmar", exact: true }).click();
    await expect(card).toBeHidden({ timeout: 15000 });
    await expect(saved).toHaveCount(1);

    await enterAiMode(page);
    await page.getByTestId("chat-input").fill("pousada 327,50 eu paguei");
    await page.keyboard.press("Enter");
    await expect(card.getByTestId("draft-title")).toHaveText("Pousada");
    await card.getByRole("button", { name: "Confirmar", exact: true }).click();
    await expect(card).toBeHidden({ timeout: 15000 });
    await expect(saved).toHaveCount(2);

    expect(await seed.expenseIds(dm.id)).toHaveLength(2);
    await expect(page.getByRole("button", { name: /^Cobrar R\$\s*172,52$/ })).toBeVisible();
  });

  test("the Escape key leaves AI mode and clears the text", async ({
    page,
    seed,
    loginAs,
  }) => {
    const alice = await seed.createUser({ name: "Alice Escape AI" });
    const bob = await seed.createUser({ name: "Bob Escape AI" });
    const dm = await seed.createDmGroup(alice, bob);

    await loginAs(alice);
    await page.goto(`/app/conversations/${bob.id}`);
    await page.waitForLoadState("networkidle");

    const input = page.getByTestId("chat-input");
    await enterAiMode(page);

    await input.fill("texto qualquer");
    await expect(input).toHaveValue("texto qualquer");

    await input.press("Escape");

    await expect(page.getByRole("button", { name: "Adicionar", exact: true })).toBeVisible();
    await expect(input).toHaveAttribute("placeholder", "Mensagem");
    await expect(input).toHaveValue("");

    void dm;
  });
});
