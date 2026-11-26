import { randomBytes } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import type { SeedHelper, SeededUser } from "../seed-helper";
import { test, expect } from "../fixtures";

const OTHER_DEVICE = "Aprovar em outro aparelho";
const WAITING_TITLE = "Aprove no outro aparelho";
const REQUEST_TITLE = "Novo aparelho quer acessar suas contas";
const PENDING_BELL = /^Notificações, 1 pendente/;

async function readCode(scope: Page | Locator): Promise<string> {
  const [text = ""] = await scope.locator("p > span.sr-only").allTextContents();
  return text.replace(/\D/g, "");
}

async function registeredApprover(seed: SeedHelper, user: SeededUser): Promise<SeededUser> {
  const approver = await seed.createDeviceSession(user);
  await seed.registerDevice(approver, "Celular antigo");
  return approver;
}

async function pendingRequests(seed: SeedHelper, user: SeededUser): Promise<{ id: string }[]> {
  const { data, error } = await seed.sessionClient(user).rpc("list_device_approval_requests");
  if (error || !Array.isArray(data)) throw new Error(error?.message ?? "Invalid request list");
  return data;
}

async function startRequest(page: Page, start = "/app"): Promise<void> {
  await page.goto(start);
  await page.getByRole("button", { name: OTHER_DEVICE }).click();
  await expect(page.getByRole("heading", { name: WAITING_TITLE })).toBeVisible({ timeout: 15000 });
}

async function openRequest(page: Page): Promise<Locator> {
  await page.getByRole("button", { name: PENDING_BELL }).click({ timeout: 15000 });
  const sheet = page.getByLabel("Notificações", { exact: true });
  await sheet.getByRole("button", { name: REQUEST_TITLE }).click();
  const dialog = page.getByRole("dialog", { name: REQUEST_TITLE });
  await expect(dialog).toBeVisible({ timeout: 15000 });
  return dialog;
}

async function mountApprover(page: Page): Promise<void> {
  await page.goto("/app");
  await expect(page.getByRole("button", { name: /^Notificações/ })).toBeVisible({
    timeout: 30000,
  });
}

test.describe("Device approval", () => {
  test("an approved request registers the new device and opens the group", async ({
    seed,
    newSession,
  }) => {
    test.setTimeout(120_000);
    const ana = await seed.createUser({ name: "Ana Aprova" });
    const group = await seed.createGroup(ana.id, [], "Grupo aprovado");
    const approver = await registeredApprover(seed, ana);
    const requester = await seed.createDeviceSession(ana);
    const { page: approverPage } = await newSession(approver);
    await mountApprover(approverPage);
    const { page: requesterPage } = await newSession(requester, { installAccountKeys: false });

    await requesterPage.goto(`/auth/unlock?next=/app/groups/${group.id}`);
    const start = requesterPage.getByRole("button", { name: OTHER_DEVICE });
    await expect(start).toBeVisible();
    await start.click();
    await expect(requesterPage.getByRole("status")).toHaveText("Esperando o outro aparelho…");

    const reveal = Promise.withResolvers<void>();
    await requesterPage.route("**/rpc/reveal_device_approval", async (route) => {
      await reveal.promise;
      await route.continue();
    });
    let dialog: Locator;
    try {
      await approverPage.getByRole("button", { name: PENDING_BELL }).click({ timeout: 15000 });
      await approverPage.getByLabel("Notificações", { exact: true }).getByRole("button", { name: REQUEST_TITLE }).click();
      dialog = approverPage.getByRole("dialog", { name: REQUEST_TITLE });
      await expect(dialog.getByRole("button", { name: "Aprovar", exact: true })).toBeDisabled();
      await expect(dialog.getByRole("status")).toHaveText("Esperando o código do novo aparelho…");
    } finally {
      reveal.resolve();
    }
    await expect.poll(() => readCode(dialog), { timeout: 30000 }).toHaveLength(6);
    await expect.poll(() => readCode(requesterPage), { timeout: 30000 }).toHaveLength(6);
    expect(await readCode(requesterPage)).toBe(await readCode(dialog));

    const keyring = Promise.withResolvers<void>();
    await requesterPage.route("**/rpc/get_my_keyring_state", async (route) => {
      await keyring.promise;
      await route.continue();
    });
    try {
      await dialog.getByRole("button", { name: "Aprovar", exact: true }).click();
      await expect(requesterPage.getByRole("heading", { name: "Carregando suas contas…" })).toBeVisible();
    } finally {
      keyring.resolve();
    }
    await expect
      .poll(() => seed.deviceRowFor(requester), { timeout: 30000 })
      .toEqual(expect.objectContaining({ revoked_at: null }));

    await expect(requesterPage).toHaveURL(new RegExp(`/app/groups/${group.id}(?:[?#]|$)`), {
      timeout: 30000,
    });
    await expect(requesterPage.getByRole("radiogroup", { name: "Seções do grupo" })).toBeVisible({
      timeout: 30000,
    });
    const { data: directory, error } = await seed.sessionClient(requester).rpc("get_account_keys", { p_user_ids: [ana.id] });
    expect(error).toBeNull();
    expect(directory).toEqual([expect.objectContaining({ generation: ana.accountKeys?.generation, supersededAt: null })]);
  });

  test("cancelling the wait returns to the options and registers nothing", async ({
    seed,
    newSession,
  }) => {
    test.setTimeout(120_000);
    const ana = await seed.createUser({ name: "Ana Cancela" });
    await registeredApprover(seed, ana);
    const requester = await seed.createDeviceSession(ana);
    const { page } = await newSession(requester, { installAccountKeys: false });

    await startRequest(page);
    await page.getByRole("button", { name: "Cancelar", exact: true }).click();
    await expect(page.getByRole("button", { name: OTHER_DEVICE })).toBeVisible({ timeout: 15000 });
    expect(await seed.deviceRowFor(requester)).toBeNull();
  });

  test("declining keeps the new device waiting and registers nothing", async ({
    seed,
    newSession,
  }) => {
    test.setTimeout(120_000);
    const ana = await seed.createUser({ name: "Ana Recusa" });
    const approver = await registeredApprover(seed, ana);
    const requester = await seed.createDeviceSession(ana);
    const { page: approverPage } = await newSession(approver);
    await mountApprover(approverPage);
    const { page: requesterPage } = await newSession(requester, { installAccountKeys: false });

    await startRequest(requesterPage);
    const dialog = await openRequest(approverPage);
    await dialog.getByRole("button", { name: "Recusar", exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 15000 });

    await expect(requesterPage.getByRole("heading", { name: WAITING_TITLE })).toBeVisible();
    expect(await seed.deviceRowFor(requester)).toBeNull();
    expect(await pendingRequests(seed, approver)).toHaveLength(1);
  });

  test("a mismatched commitment gives no code and transfers nothing", async ({
    seed,
    newSession,
    adminClient,
  }) => {
    test.setTimeout(120_000);
    const ana = await seed.createUser({ name: "Ana Diverge" });
    const approver = await registeredApprover(seed, ana);
    const requester = await seed.createDeviceSession(ana);
    const { page: approverPage } = await newSession(approver);
    await mountApprover(approverPage);
    const { page: requesterPage } = await newSession(requester, { installAccountKeys: false });

    await startRequest(requesterPage);
    const listed = await pendingRequests(seed, approver);
    expect(listed).toHaveLength(1);
    const { error: tamperError } = await adminClient
      .from("device_approval_requests")
      .update({ commitment: `\\x${randomBytes(32).toString("hex")}` })
      .eq("id", listed[0].id);
    expect(tamperError).toBeNull();

    const dialog = await openRequest(approverPage);
    await expect.poll(() => readCode(requesterPage), { timeout: 30000 }).toHaveLength(6);
    await expect(approverPage.getByText("Não deu pra conferir o código. Peça uma nova aprovação.")).toBeVisible();
    await expect(dialog).toBeHidden();
    expect(await readCode(dialog)).toBe("");

    await expect(requesterPage.getByRole("heading", { name: WAITING_TITLE })).toBeVisible();
    const { data: outcome } = await seed
      .sessionClient(requester)
      .rpc("consume_device_approval", { p_request_id: listed[0].id });
    expect(outcome).toEqual({ status: "pending", sealedBundle: null });
    expect(await seed.deviceRowFor(requester)).toBeNull();
  });

  test("an expired request leaves the inbox and cannot be consumed", async ({
    seed,
    newSession,
    adminClient,
  }) => {
    test.setTimeout(120_000);
    const ana = await seed.createUser({ name: "Ana Expira" });
    const approver = await registeredApprover(seed, ana);
    const requester = await seed.createDeviceSession(ana);
    const { page: approverPage } = await newSession(approver);
    await mountApprover(approverPage);
    const { page: requesterPage } = await newSession(requester, { installAccountKeys: false });

    await startRequest(requesterPage);
    await expect(approverPage.getByRole("button", { name: PENDING_BELL })).toBeVisible({
      timeout: 15000,
    });
    const listed = await pendingRequests(seed, approver);
    expect(listed).toHaveLength(1);

    const { error: expireError } = await adminClient
      .from("device_approval_requests")
      .update({ expires_at: new Date(Date.now() - 60_000).toISOString() })
      .eq("user_id", ana.id);
    expect(expireError).toBeNull();

    const { data: outcome, error: consumeError } = await seed
      .sessionClient(requester)
      .rpc("consume_device_approval", { p_request_id: listed[0].id });
    expect(consumeError).toBeNull();
    expect(outcome).toEqual({ status: "expired", sealedBundle: null });

    expect(await pendingRequests(seed, approver)).toEqual([]);
    expect(await seed.deviceRowFor(requester)).toBeNull();

    await approverPage.goto("/app");
    const bell = approverPage.getByRole("button", { name: /^Notificações/ });
    await expect(bell).not.toHaveAccessibleName(/pendente/);
  });
});
