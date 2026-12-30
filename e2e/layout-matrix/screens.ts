import type { Locator, Page } from "@playwright/test";
import type { SeededExpense, SeededGroup, SeededUser } from "../seed-helper";
import { runRoom } from "./room";
import type { Screen, Visit } from "./screen";
import type { ShapeWorld } from "./shapes";
import { runWizard } from "./wizard";

export async function runScreens(page: Page, world: ShapeWorld, visit: Visit): Promise<void> {
  for (const screen of screensFor(page, world)) await visit(screen);
  if (world.receipt !== null) await runRoom(page, world.receipt, visit);
  if (world.group !== null) await runWizard(page, world.group, world.billTitle, visit);
}

function screensFor(page: Page, world: ShapeWorld): Screen[] {
  const screens = topLevelScreens(page, world.viewer);
  if (world.group !== null) screens.push(...groupScreens(page, world.group));
  if (world.group !== null && world.expense !== null) screens.push(planScreen(page, world.group));
  if (world.expense !== null) screens.push(expenseScreen(page, world.expense));
  if (world.counterparty !== null && world.dm) screens.push(dmScreen(page, world.counterparty));
  if (world.counterparty !== null && world.expense !== null) {
    screens.push(pixScreen(page));
  }
  if (world.counterparty !== null) screens.push(personScreen(page, world.counterparty));
  return screens;
}

function topLevelScreens(page: Page, viewer: SeededUser): Screen[] {
  const heading = page.getByRole("heading", { level: 1 }).first();
  return [
    pageAt(page, "/app", "/app", page.getByRole("button", { name: "Cobrar rápido" }).first()),
    pageAt(page, "/app/activity", "/app/activity", heading),
    pageAt(page, "/app/bills", "/app/bills", heading),
    pageAt(page, "/app/charges", "/app/charges", heading),
    pageAt(page, "/app/groups", "/app/groups", heading),
    pageAt(page, "/app/conversations", "/app/conversations", heading),
    pageAt(page, "/app/search", "/app/search", heading),
    pageAt(page, "/app/settings", "/app/settings", heading),
    pageAt(page, "/app/profile", "/app/profile", heading),
    pageAt(page, "/u/:handle", `/u/${viewer.handle}`, heading),
    pageAt(page, "/sala", "/sala", heading),
    pageAt(page, "/terms", "/terms", heading),
    pageAt(page, "/privacy", "/privacy", heading),
    pageAt(page, "/suporte", "/suporte", heading),
    pageAt(page, "/excluir-conta", "/excluir-conta", heading),
    notificationsScreen(page),
  ];
}

function groupScreens(page: Page, group: SeededGroup): Screen[] {
  const base = `/app/groups/${group.id}`;
  return [
    pageAt(page, "/app/groups/:id?tab=saldos", `${base}?tab=saldos`, tabReady(page, "Saldos")),
    pageAt(page, "/app/groups/:id?tab=contas", `${base}?tab=contas`, tabReady(page, "Contas")),
    pageAt(page, "/app/groups/:id?tab=membros", `${base}?tab=membros`, tabReady(page, "Membros")),
    pageAt(
      page,
      "/app/groups/:id/chat",
      `${base}/chat`,
      page.getByRole("link", { name: "Ver grupo" }).first(),
    ),
  ];
}

/** The debts graph, which stays closed until someone opens it. */
function planScreen(page: Page, group: SeededGroup): Screen {
  return {
    id: "/app/groups/:id?tab=saldos#plano",
    ready: page.getByRole("region", { name: "Plano sugerido" }),
    open: async () => {
      await page.goto(`/app/groups/${group.id}?tab=saldos`);
      await page.getByText("Como os pagamentos se simplificam").click();
    },
  };
}

function expenseScreen(page: Page, expense: SeededExpense): Screen {
  return pageAt(
    page,
    "/app/bill/:id",
    `/app/bill/${expense.id}`,
    page.getByText(expense.title, { exact: true }).first(),
  );
}

function dmScreen(page: Page, counterparty: SeededUser): Screen {
  return pageAt(
    page,
    "/app/conversations/:counterpartyId",
    `/app/conversations/${counterparty.id}`,
    page.getByText(counterparty.name).first(),
  );
}

function pixScreen(page: Page): Screen {
  return {
    id: "/app#pix",
    ready: page.getByRole("button", { name: /^(Pagar|Cobrar) via Pix$/ }).first(),
    open: async () => {
      await page.goto("/app");
      await page.getByRole("button", { name: /, você deve/ }).first().click();
    },
  };
}

function personScreen(page: Page, counterparty: SeededUser): Screen {
  return pageAt(
    page,
    "/app/people/:userId",
    `/app/people/${counterparty.id}`,
    page.getByRole("heading", { level: 1 }).first(),
  );
}

function notificationsScreen(page: Page): Screen {
  return {
    id: "/app#notificacoes",
    ready: page.getByRole("dialog", { name: "Notificações" }),
    open: async () => {
      await page.goto("/app");
      await page.getByRole("button", { name: /^Notificações/ }).click();
    },
  };
}

function tabReady(page: Page, name: string): Locator {
  return page.getByRole("radio", { name, exact: true, checked: true });
}

function pageAt(page: Page, id: string, url: string, ready: Locator): Screen {
  return {
    id,
    ready,
    open: async () => {
      await page.goto(url);
    },
  };
}
