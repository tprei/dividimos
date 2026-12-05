import { randomBytes } from "node:crypto";
import type { BrowserContext, CDPSession, Page } from "@playwright/test";
import { loginInContext, test, expect } from "../fixtures";

const USE_PASSKEY = "Usar chave de acesso";

async function addPrfAuthenticator(context: BrowserContext, page: Page): Promise<{ cdp: CDPSession; authenticatorId: string }> {
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2", transport: "internal", hasResidentKey: true,
      hasUserVerification: true, isUserVerified: true, hasPrf: true,
    },
  });
  return { cdp, authenticatorId };
}

test.describe("Passkey recovery", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "PRF virtual authenticators exist only in Chromium DevTools");

  test("a second backup leaves the original passkey able to restore a browser without keys", async ({ seed, newSession }) => {
    test.setTimeout(150_000);
    const ana = await seed.createUser({ name: "Ana Chave" });
    const { context, page } = await newSession(ana);
    const { cdp, authenticatorId } = await addPrfAuthenticator(context, page);

    await page.goto("/app/groups");
    await page.getByRole("button", { name: "Novo grupo" }).click();
    await page.getByRole("textbox", { name: "Nome do grupo" }).fill("Só eu");
    await page.getByRole("textbox", { name: "Nome do grupo" }).press("Enter");
    await expect(page).toHaveURL(/\/app\/groups\/[0-9a-f-]{36}$/, { timeout: 30000 });
    const app = new URL(page.url());
    await page.getByRole("button", { name: "Criar chave de acesso" }).click();
    await expect(page.getByText("Chave de acesso criada. Se perder o celular, você desbloqueia suas contas com ela.")).toBeVisible({ timeout: 30000 });

    const first = (await cdp.send("WebAuthn.getCredentials", { authenticatorId })).credentials[0];
    expect(first).toMatchObject({ isResidentCredential: true, rpId: app.hostname });
    expect(Buffer.from(first.userHandle ?? "", "base64")).toHaveLength(32);

    await page.goto("/app/settings");
    await page.getByRole("button", { name: "Adicionar outra chave" }).click();
    await expect(page.getByText("2 chaves de acesso salvas")).toBeVisible({ timeout: 30000 });
    const { credentials } = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
    expect(credentials).toHaveLength(2);
    const second = credentials.find(({ credentialId }) => credentialId !== first.credentialId);
    if (second === undefined) throw new Error("the second credential replaced the first");
    expect(second.userHandle).not.toBe(first.userHandle);
    await cdp.send("WebAuthn.removeCredential", { authenticatorId, credentialId: second.credentialId });

    await page.goto("about:blank");
    await cdp.send("Storage.clearDataForOrigin", { origin: app.origin, storageTypes: "all" });
    const device = await seed.createDeviceSession(ana);
    await loginInContext(context, page, device, { installAccountKeys: false });
    await page.goto(`/auth/unlock?next=${encodeURIComponent(app.pathname)}`);
    await page.getByRole("button", { name: USE_PASSKEY }).click();

    await expect(page).toHaveURL(new RegExp(`${app.pathname}(?:[?#]|$)`), { timeout: 30000 });
    await expect(page.getByRole("radiogroup", { name: "Seções do grupo" })).toBeVisible({ timeout: 30000 });
    await expect(page.getByRole("heading", { name: "Proteja suas contas" })).toHaveCount(0);
    await expect
      .poll(() => seed.deviceRowFor(device), { timeout: 30000 })
      .toEqual(expect.objectContaining({ revoked_at: null }));
  });

  test("a browser without the backup passkey stays locked and registers nothing", async ({ seed, newSession }) => {
    test.setTimeout(120_000);
    const ana = await seed.createUser({ name: "Ana Sem Chave" });
    const { error } = await seed.sessionClient(ana).rpc("store_account_key_backup", {
      p_generation: ana.accountKeys?.generation,
      p_credential_id_digest: `\\x${randomBytes(32).toString("hex")}`,
      p_sealed_bundle: `\\x${randomBytes(64).toString("hex")}`,
    });
    expect(error).toBeNull();
    const device = await seed.createDeviceSession(ana);
    const { context, page } = await newSession(device, { installAccountKeys: false });
    await addPrfAuthenticator(context, page);

    await page.goto("/auth/unlock?next=/app");
    await page.getByRole("button", { name: USE_PASSKEY }).click();
    await expect(page.getByText("A chave de acesso não foi usada. Dá pra tentar de novo quando quiser.")).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("button", { name: USE_PASSKEY })).toBeEnabled();
    await expect(page).toHaveURL(/\/auth\/unlock/);
    expect(await seed.deviceRowFor(device)).toBeNull();
  });
});
