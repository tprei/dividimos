import { expect, type Page } from "@playwright/test";

export type MissionEnd = "done" | "budget" | "loop-guard";
export type MissionOutcome = "verified" | "claimed-but-not-observed" | "budget" | "loop-guard";

export interface Verification {
  pass: boolean;
  detail: string;
}

export function classifyOutcome(end: MissionEnd, verified: boolean): MissionOutcome {
  if (verified) return "verified";
  if (end === "done") return "claimed-but-not-observed";
  return end;
}

export interface MissionDeps {
  runToken: string;
  groupId: string;
  caioId: string;
  ninaHandle: string;
}

export interface MissionObservation {
  pages: readonly string[];
  steps: number;
}

export interface Mission {
  id: string;
  title: string;
  goal: string;
  startPath: string;
  stepBudget: number;
  setup?: (page: Page) => Promise<void>;
  verify: (page: Page, observed: MissionObservation) => Promise<Verification>;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function shuffleMissions<T extends { id: string }>(missions: readonly T[], seed: number): T[] {
  const order = [...missions];
  const next = mulberry32(seed);
  for (let index = order.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(next() * (index + 1));
    [order[index], order[swap]] = [order[swap], order[index]];
  }
  const equalIndex = order.findIndex((mission) => mission.id === "expense-equal");
  const editIndex = order.findIndex((mission) => mission.id === "expense-edit");
  if (equalIndex >= 0 && editIndex >= 0 && editIndex < equalIndex) {
    [order[editIndex], order[equalIndex]] = [order[equalIndex], order[editIndex]];
  }
  return order;
}

export function buildFreeMission(unvisited: readonly string[]): Mission {
  const list = unvisited.map((path) => `"${path}"`).join(", ");
  return {
    id: "free-roam",
    title: "Passear pelas telas que faltaram",
    startPath: "/app",
    stepBudget: 12,
    goal: `Você ainda não abriu estas telas nesta execução: ${list}. Visite pelo menos uma delas e interaja um pouco: navegue, toque, mexa no que for seguro de desfazer.`,
    verify: (page, observed) =>
      verification(async () => {
        const reached = unvisited.filter((path) => observed.pages.includes(path));
        if (reached.length === 0) throw new Error(`Nenhuma das telas ${list} foi alcançada; páginas vistas: ${observed.pages.join(", ") || "nenhuma"}.`);
        if (observed.steps < 3) throw new Error(`Só ${observed.steps} passos na tela nova; era para interagir.`);
        return `Chegou em ${reached.join(", ")} e interagiu (${observed.steps} passos).`;
      }),
  };
}

const NAV_TIMEOUT = 15_000;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function groupTab(page: Page, groupId: string, tab: string): Promise<void> {
  await page.goto(`/app/groups/${groupId}`, { timeout: NAV_TIMEOUT, waitUntil: "domcontentloaded" });
  await page.getByRole("radio", { name: tab, exact: true }).click({ timeout: NAV_TIMEOUT });
}

async function verification(body: () => Promise<string>): Promise<Verification> {
  try {
    return { pass: true, detail: await body() };
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n").slice(0, 4).join(" ").slice(0, 400) : String(error);
    return { pass: false, detail: message };
  }
}

function centsFrom(name: string): number | null {
  const match = /R\$\s*(\d+(?:\.\d{3})*),(\d{2})/.exec(name);
  if (!match) return null;
  return Number(match[1].replaceAll(".", "")) * 100 + Number(match[2]);
}

async function billRow(page: Page, title: string) {
  const row = page.getByRole("link", { name: new RegExp(escapeRegExp(title)) });
  await expect(row.first()).toBeVisible({ timeout: NAV_TIMEOUT });
  return row.first();
}

async function openBill(page: Page, groupId: string, title: string): Promise<void> {
  await groupTab(page, groupId, "Contas");
  await billRow(page, title).then((row) => row.click({ timeout: NAV_TIMEOUT }));
  await expect(page).toHaveURL(/\/app\/bill\/[0-9a-f-]{8,}/i, { timeout: NAV_TIMEOUT });
}

export function buildMissions(deps: MissionDeps): Mission[] {
  const { runToken, groupId, caioId, ninaHandle } = deps;
  const pizza = `Pizza ${runToken}`;
  const taxi = `Táxi para o centro ${runToken}`;
  const uber = `Uber de volta ${runToken}`;
  const party = `Aniversário ${runToken}`;
  const chatMessage = `Obrigada pela pousada, Caio! (${runToken})`;
  let balanceBefore: number | null = null;

  return [
    {
      id: "expense-equal",
      title: "Criar conta dividida igualmente",
      startPath: `/app/bill/new?groupId=${groupId}`,
      stepBudget: 20,
      goal: `Crie uma conta chamada "${pizza}" de R$ 120,00 neste grupo, dividida igualmente entre todos, e confira que ela apareceu na lista de contas do grupo. Escreva o nome e o valor, toque em OK, confira com quem é, quem pagou e como divide, e salve com Salvar conta.`,
      verify: (page) =>
        verification(async () => {
          await groupTab(page, groupId, "Contas");
          await billRow(page, pizza);
          await page.reload({ timeout: NAV_TIMEOUT });
          await page.getByRole("radio", { name: "Contas", exact: true }).click({ timeout: NAV_TIMEOUT });
          const reloaded = await billRow(page, pizza);
          await expect(page.getByRole("link", { name: new RegExp(escapeRegExp(pizza)) })).toHaveCount(1);
          await expect(reloaded).toHaveAccessibleName(/R\$\s*120,00/, { timeout: NAV_TIMEOUT });
          return `Conta "${pizza}" listada com R$ 120,00 depois de recarregar.`;
        }),
    },
    {
      id: "expense-edit",
      title: "Editar o valor da conta",
      startPath: `/app/groups/${groupId}`,
      stepBudget: 18,
      goal: `Na aba Contas, toque na conta "${pizza}" para abrir os detalhes dela, use o botão Editar conta, toque no nome e no valor no topo do cartão e mude o valor para R$ 150,00 (edite a conta, não crie outra). Salve com Salvar alterações e confira o valor novo na lista do grupo.`,
      verify: (page) =>
        verification(async () => {
          await groupTab(page, groupId, "Contas");
          await billRow(page, pizza);
          await page.reload({ timeout: NAV_TIMEOUT });
          await page.getByRole("radio", { name: "Contas", exact: true }).click({ timeout: NAV_TIMEOUT });
          const reloaded = await billRow(page, pizza);
          await expect(page.getByRole("link", { name: new RegExp(escapeRegExp(pizza)) })).toHaveCount(1);
          await expect(reloaded).toHaveAccessibleName(/R\$\s*150,00/, { timeout: NAV_TIMEOUT });
          const name = await reloaded.getAttribute("aria-label");
          if (name && /R\$\s*120,00/.test(name)) throw new Error(`O valor velho R$ 120,00 continua: ${name}`);
          return `Conta "${pizza}" agora lista R$ 150,00 depois de recarregar.`;
        }),
    },
    {
      id: "expense-fixed",
      title: "Dividir por valores exatos",
      startPath: `/app/bill/new?groupId=${groupId}`,
      stepBudget: 22,
      goal: `Crie uma conta "${taxi}" de R$ 90,00 dividida por valores exatos: Lara Souza consumiu R$ 60,00 e Caio Lima consumiu R$ 30,00. Bia Ramos deve ficar fora da divisão. Depois do nome e do valor, toque na linha Divide: um toque na pessoa tira ela da conta, e em Valores dá para escrever o quanto cada um consumiu. Depois de salvar, abra a conta e confira as partes.`,
      verify: (page) =>
        verification(async () => {
          await openBill(page, groupId, taxi);
          const parts = page.getByRole("list", { name: "Participantes" });
          await expect(parts.getByText(/^R\$\s*60,00$/).first()).toBeVisible({ timeout: NAV_TIMEOUT });
          await expect(parts.getByText(/^R\$\s*30,00$/).first()).toBeVisible({ timeout: NAV_TIMEOUT });
          await expect(page.getByText("Bia Ramos")).toHaveCount(0);
          return `Conta "${taxi}" mostra Lara com R$ 60,00 e Caio com R$ 30,00; Bia Ramos não participa.`;
        }),
    },
    {
      id: "payment",
      title: "Registrar pagamento e abrir o Pix",
      startPath: `/app/groups/${groupId}`,
      stepBudget: 22,
      setup: async (page) => {
        balanceBefore = null;
        const row = page.getByRole("button", { name: /^Pagar R\$/ }).first();
        try {
          await row.waitFor({ state: "visible", timeout: NAV_TIMEOUT });
          balanceBefore = centsFrom(await row.getAttribute("aria-label").then((label) => label ?? ""));
        } catch {
          balanceBefore = 0;
        }
      },
      goal: "Registre um pagamento de R$ 30,00 que você (Lara) fez para Caio Lima, e abra a tela de pagamento por Pix pelo menos uma vez, mesmo que seja só para olhar. Tem três caminhos: o botão Pagar na aba Saldos do grupo, o botão Pagar no topo do chat do grupo ou o + do chat, em Registrar pagamento.",
      verify: (page) =>
        verification(async () => {
          await groupTab(page, groupId, "Saldos");
          await page.reload({ timeout: NAV_TIMEOUT });
          await page.getByRole("radio", { name: "Saldos", exact: true }).click({ timeout: NAV_TIMEOUT });
          const settled = page.getByRole("status").filter({ hasText: "Tudo acertado" });
          if (await settled.isVisible()) return "O grupo ficou com tudo acertado depois do pagamento.";
          const row = page.getByRole("button", { name: /^Pagar R\$/ }).first();
          await expect(row).toBeVisible({ timeout: NAV_TIMEOUT });
          const after = centsFrom((await row.getAttribute("aria-label")) ?? "");
          if (balanceBefore === null) throw new Error("O saldo antes do pagamento não foi medido.");
          if (after === null) throw new Error("O saldo depois do pagamento não mostra um valor em reais.");
          if (after >= balanceBefore) {
            throw new Error(`O saldo não caiu: antes ${balanceBefore}, depois ${after} (em centavos).`);
          }
          return `O saldo caiu de ${(balanceBefore / 100).toFixed(2)} para ${(after / 100).toFixed(2)} depois de recarregar.`;
        }),
    },
    {
      id: "chat",
      title: "Mandar mensagem no chat do grupo",
      startPath: `/app/groups/${groupId}/chat`,
      stepBudget: 8,
      goal: `Mande uma mensagem no chat do grupo com o texto exato "${chatMessage}" e confira que ela apareceu no fio.`,
      verify: (page) =>
        verification(async () => {
          await page.goto(`/app/groups/${groupId}/chat`, { timeout: NAV_TIMEOUT, waitUntil: "domcontentloaded" });
          await page.reload({ timeout: NAV_TIMEOUT });
          await expect(page.getByText(chatMessage).first()).toBeVisible({ timeout: NAV_TIMEOUT });
          return "A mensagem continua no fio depois de recarregar.";
        }),
    },
    {
      id: "dm-bill",
      title: "Abrir conversa direta e dividir uma conta",
      startPath: "/app/conversations",
      stepBudget: 22,
      goal: `Abra a conversa direta com Caio Lima (pode ser por "Começar conversa" ou pela lista) e crie nela uma conta "${uber}" de R$ 40,00 dividida igualmente. Confira que o evento da conta apareceu na conversa.`,
      verify: (page) =>
        verification(async () => {
          await page.goto(`/app/conversations/${caioId}`, { timeout: NAV_TIMEOUT, waitUntil: "domcontentloaded" });
          await page.reload({ timeout: NAV_TIMEOUT });
          const event = page.getByRole("link", { name: new RegExp(escapeRegExp(uber)) }).first();
          await expect(event).toBeVisible({ timeout: NAV_TIMEOUT });
          await expect(event).toHaveAccessibleName(/R\$\s*40,00/, { timeout: NAV_TIMEOUT });
          return `A conta "${uber}" de R$ 40,00 aparece na conversa com Caio depois de recarregar.`;
        }),
    },
    {
      id: "invite",
      title: "Convidar pelo @handle",
      startPath: `/app/groups/${groupId}`,
      stepBudget: 12,
      goal: `Convide a Nina Rocha (@${ninaHandle}) para este grupo pelo @handle dela, na aba Membros. Ela deve aparecer como Pendente na lista de membros.`,
      verify: (page) =>
        verification(async () => {
          await groupTab(page, groupId, "Membros");
          await page.reload({ timeout: NAV_TIMEOUT });
          await page.getByRole("radio", { name: "Membros", exact: true }).click({ timeout: NAV_TIMEOUT });
          await expect(page.getByText("Nina Rocha").first()).toBeVisible({ timeout: NAV_TIMEOUT });
          await expect(page.getByText("Pendente", { exact: true })).toBeVisible({ timeout: NAV_TIMEOUT });
          return "Nina Rocha aparece como Pendente na aba Membros depois de recarregar.";
        }),
    },
    {
      id: "group-wizard",
      title: "Novo grupo pelo assistente de conta",
      startPath: "/app/bill/new",
      stepBudget: 22,
      goal: `Pelo assistente de nova conta, crie um grupo novo chamado "${party}" e salve uma conta nele. Se aparecer um rascunho antigo, descarte-o e comece uma conta nova. Escreva o nome e o valor da conta e toque em OK. Na pergunta "Com quem?", toque em "Criar um novo grupo", escreva esse nome, escolha pelo menos uma pessoa e siga com o botão Continuar; o grupo só passa a existir quando a conta é salva. Confira na lista de grupos depois.`,
      verify: (page) =>
        verification(async () => {
          await page.goto("/app/groups", { timeout: NAV_TIMEOUT, waitUntil: "domcontentloaded" });
          await page.reload({ timeout: NAV_TIMEOUT });
          await expect(page.getByText(party).first()).toBeVisible({ timeout: NAV_TIMEOUT });
          return `O grupo "${party}" aparece na lista de grupos depois de recarregar.`;
        }),
    },
    {
      id: "theme",
      title: "Trocar o tema",
      startPath: "/app/profile",
      stepBudget: 6,
      goal: "No perfil, ative o modo escuro e confira que a tela ficou escura.",
      verify: (page) =>
        verification(async () => {
          await page.goto("/app", { timeout: NAV_TIMEOUT, waitUntil: "domcontentloaded" });
          await page.reload({ timeout: NAV_TIMEOUT });
          await expect(page.locator("html")).toHaveClass(/dark/, { timeout: NAV_TIMEOUT });
          const theme = await page.evaluate(() => localStorage.getItem("theme"));
          if (theme !== "dark") throw new Error(`localStorage.theme é ${JSON.stringify(theme)}, esperado "dark".`);
          return "O modo escuro continua ativo depois de recarregar (classe dark no html e localStorage).";
        }),
    },
    {
      id: "notifications",
      title: "Abrir as notificações",
      startPath: "/app",
      stepBudget: 6,
      goal: 'Abra o painel de notificações (o sino "Notificações") e veja se as atividades recentes aparecem.',
      verify: (page) =>
        verification(async () => {
          await page.goto(`/app/groups/${groupId}`, { timeout: NAV_TIMEOUT, waitUntil: "domcontentloaded" });
          await page.getByRole("button", { name: /^Notificações/ }).click({ timeout: NAV_TIMEOUT });
          const sheet = page.getByRole("dialog", { name: "Notificações", exact: true });
          await expect(sheet).toBeVisible({ timeout: NAV_TIMEOUT });
          const rows = await sheet.locator("a, li, [role='listitem']").count();
          const empty = await sheet.getByText("Nenhuma notificação").count();
          if (rows === 0 && empty === 0) throw new Error("O painel abriu sem linhas e sem o aviso de caixa vazia.");
          return rows > 0
            ? `O painel de notificações abriu com ${rows} linha(s).`
            : "O painel de notificações abriu mostrando o estado vazio.";
        }),
    },
  ];
}
