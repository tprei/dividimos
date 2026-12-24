import type { Page } from "@playwright/test";
import type { SeededGroup } from "../seed-helper";
import type { Visit } from "./screen";

const AMOUNT = "12.345,67";

export async function runWizard(
  page: Page,
  group: SeededGroup,
  billTitle: string,
  visit: Visit,
): Promise<void> {
  const title = page.getByRole("textbox", { name: "Nome da conta" });
  await visit({
    id: "/app/bill/new#o-que",
    open: async () => {
      await page.goto("/app/bill/new");
    },
    ready: title,
  });
  await visit({
    id: "/app/bill/new#com-quem",
    open: async () => {
      await title.fill(billTitle);
      await page.getByRole("textbox", { name: "Valor total" }).fill(AMOUNT);
      await page.getByRole("button", { name: "OK", exact: true }).click();
    },
    ready: page.getByRole("heading", { name: "Com quem?" }),
  });
  await visit({
    id: "/app/bill/new#conferir",
    open: () => page.getByRole("button", { name: group.name, exact: true }).click(),
    ready: page.getByRole("button", { name: "Salvar conta" }),
  });
  await visit({
    id: "/app/bill/new#pagou",
    open: () => page.getByRole("button", { name: /^Pagou/ }).click(),
    ready: page.getByRole("list", { name: "Quem pagou" }),
  });
  await visit({
    id: "/app/bill/new#divide",
    open: () => page.getByRole("button", { name: /^Divide/ }).click(),
    ready: page.getByRole("list", { name: "Quem consumiu" }),
  });
}
