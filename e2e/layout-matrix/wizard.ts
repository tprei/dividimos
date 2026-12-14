import type { Locator, Page } from "@playwright/test";
import type { SeededGroup } from "../seed-helper";
import type { Screen, Visit } from "./screen";

const STEP_TIMEOUT_MS = 15_000;
const POLL_MS = 250;
const AMOUNT = "150,00";

interface WizardStep {
  screen: Screen;
  advance?: () => Promise<void>;
}

export async function runWizard(
  page: Page,
  group: SeededGroup,
  billTitle: string,
  visit: Visit,
): Promise<void> {
  const steps = wizardSteps(page, group, billTitle);
  await visit(steps[0].screen);
  await steps[0].advance?.();
  let cursor = 1;
  while (cursor < steps.length) {
    const index = await nextVisibleStep(page, steps, cursor);
    await visit(steps[index].screen);
    await steps[index].advance?.();
    cursor = index + 1;
  }
}

function wizardSteps(page: Page, group: SeededGroup, billTitle: string): WizardStep[] {
  const typeOption = page.getByRole("button", { name: /^Valor único/ }).first();
  const continueButton = page.getByRole("button", { name: "Continuar", exact: true });
  return [
    {
      screen: {
        id: "/app/bill/new#tipo",
        ready: typeOption,
        open: async () => {
          await page.goto("/app/bill/new");
        },
      },
      advance: async () => {
        await typeOption.click();
      },
    },
    {
      screen: {
        id: "/app/bill/new#nome",
        ready: page.getByRole("heading", { name: "Do que é a conta?" }),
      },
      advance: async () => {
        await page.getByRole("textbox", { name: "Nome da conta" }).fill(billTitle);
        await page.getByRole("button", { name: "OK", exact: true }).click();
      },
    },
    {
      screen: { id: "/app/bill/new#data", ready: page.getByRole("heading", { name: "Quando foi?" }) },
      advance: async () => {
        await page.getByRole("button", { name: "Hoje", exact: true }).click();
      },
    },
    {
      screen: {
        id: "/app/bill/new#grupo",
        ready: page.getByRole("heading", { name: "De qual grupo?" }),
      },
      advance: async () => {
        await page.getByRole("button", { name: group.name }).click();
      },
    },
    {
      screen: {
        id: "/app/bill/new#participantes",
        ready: page.getByRole("heading", { name: /^Quem participa/ }),
      },
      advance: async () => {
        await continueButton.click();
      },
    },
    {
      screen: {
        id: "/app/bill/new#valor",
        ready: stepBar(page, "Valor e divisão"),
        open: async () => {
          await page.getByRole("textbox", { name: "Valor total" }).fill(AMOUNT);
        },
      },
      advance: async () => {
        await continueButton.click();
      },
    },
    { screen: { id: "/app/bill/new#pagamento", ready: stepBar(page, "Quem pagou") } },
  ];
}

function stepBar(page: Page, label: string): Locator {
  return page.locator('ol[aria-label="Etapas da conta"] li[aria-current="step"]', {
    hasText: label,
  });
}

async function nextVisibleStep(
  page: Page,
  steps: readonly WizardStep[],
  cursor: number,
): Promise<number> {
  const deadline = Date.now() + STEP_TIMEOUT_MS;
  let index = await firstVisibleStep(steps, cursor);
  while (index === -1) {
    if (Date.now() >= deadline) throw new Error(`wizard stalled before ${steps[cursor].screen.id}`);
    await page.waitForTimeout(POLL_MS);
    index = await firstVisibleStep(steps, cursor);
  }
  return index;
}

async function firstVisibleStep(steps: readonly WizardStep[], cursor: number): Promise<number> {
  for (let index = cursor; index < steps.length; index += 1) {
    if (await steps[index].screen.ready.isVisible()) return index;
  }
  return -1;
}
