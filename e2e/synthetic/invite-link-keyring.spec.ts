import { loginInContext, test, expect } from "../fixtures";
import { answerGoogleSignIn } from "../google-sign-in";
import { loseNextAnswer } from "../lost-answer";

test.describe("Invite links carry the group keyring", () => {
  test("a friend gets in with the link the invite screen made, and its secret never leaves their phone", async ({ seed, newSession }) => {
    const ana = await seed.createUser({ name: "Ana Convida" });
    const bruno = await seed.createUser({ name: "Bruno Convidado" });
    const group = await seed.createGroup(ana.id, [], "Grupo do link curto");

    const { page: host } = await newSession(ana);
    await host.addInitScript(() => {
      navigator.clipboard.writeText = async (text: string) => { window.__copiedText = text; };
    });
    await host.goto(`/app/groups/${group.id}`);
    await host.getByRole("radio", { name: "Membros" }).click();
    await host.getByRole("button", { name: "Compartilhar link e QR code do grupo" }).click();
    await host.getByRole("button", { name: "Copiar link" }).click({ timeout: 15000 });
    await expect(host.getByRole("button", { name: "Link copiado" })).toBeVisible();
    const link = new URL(await host.evaluate(() => window.__copiedText ?? ""));
    expect(link.pathname).toMatch(/^\/join\/[\w-]{8}$/);
    expect(link.hash).toMatch(/^#[\w-]{22}$/);

    const { page: friend } = await newSession(bruno);
    const sent: string[] = [];
    friend.on("request", (request) => sent.push(`${request.url()} ${request.postData() ?? ""}`));
    await friend.goto(link.href);
    await expect(friend.getByRole("heading", { name: "Grupo do link curto" })).toBeVisible({ timeout: 10000 });
    await friend.getByRole("button", { name: "Entrar no grupo" }).click();
    await friend.waitForURL(new RegExp(`/app/groups/${group.id}`), { timeout: 15000 });
    await expect(friend.getByText("Grupo do link curto", { exact: true }).first()).toBeVisible({ timeout: 15000 });
    expect(sent.some((request) => request.includes("join_via_link"))).toBe(true);
    expect(sent.filter((request) => request.includes(link.hash.slice(1)))).toEqual([]);
  });

  test("a joiner opens the link's keyring and keeps their own wraps", async ({ context, page, seed, adminClient }) => {
    const ana = await seed.createUser({ name: "Ana Chaveiro" });
    const bruno = await seed.createUser({ name: "Bruno Pelo Link" });
    const group = await seed.createGroup(ana.id, [], "Grupo com chaveiro");
    const { token, linkKey } = await seed.createInviteLink(ana.id, group.id);

    await page.goto(`/join/${token}#${linkKey}`);
    await expect(page.getByRole("heading", { name: "Grupo com chaveiro" })).toBeVisible({ timeout: 10000 });
    await expect.poll(() => new URL(page.url()).hash).toBe("");
    await page.getByRole("button", { name: "Entrar no grupo" }).click();
    await page.waitForURL(/\/auth\?next=/);
    const next = new URL(page.url()).searchParams.get("next") ?? "";
    expect(next).toBe(`/join/${token}?handoff=1`);

    await loginInContext(context, page, bruno);
    await page.goto(`/auth/continue?next=${encodeURIComponent(next)}`);
    await page.getByRole("button", { name: "Entrar no grupo" }).click();
    await page.waitForURL(new RegExp(`/app/groups/${group.id}`), { timeout: 15000 });

    const { data: wraps } = await adminClient
      .from("keyring_wraps")
      .select("epoch")
      .eq("group_id", group.id)
      .eq("recipient_id", bruno.id);
    expect(wraps).toEqual([{ epoch: 1 }]);
    expect(await page.evaluate(() => JSON.stringify({ ...sessionStorage }))).not.toContain(linkKey);

    await context.close();
  });

  test("a joiner without the fragment is asked for the complete link", async ({
    seed,
    newSession,
    adminClient,
  }) => {
    const ana = await seed.createUser({ name: "Ana Sem Fragmento" });
    const bruno = await seed.createUser({ name: "Bruno Sem Fragmento" });
    const group = await seed.createGroup(ana.id, [], "Grupo sem fragmento");
    const { token } = await seed.createInviteLink(ana.id, group.id);

    const { context, page } = await newSession(bruno);
    await page.goto(`/join/${token}`);
    await expect(
      page.getByRole("heading", { name: "Falta um pedaço do link" }),
    ).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole("button", { name: "Entrar no grupo" })).not.toBeVisible();

    const { data: membership } = await adminClient
      .from("group_members")
      .select("status")
      .eq("group_id", group.id)
      .eq("user_id", bruno.id);
    expect(membership).toEqual([]);

    await context.close();
  });

  test("a first-time joiner gets account keys before entering a keyringed group", async ({
    seed,
    newSession,
    adminClient,
  }) => {
    const ana = await seed.createUser({ name: "Ana Estreia" });
    const bruno = await seed.createUser({ name: "Bruno Estreante", onboarded: false });
    expect(bruno.accountKeys).toBeNull();
    const group = await seed.createGroup(ana.id, [], "Grupo da estreia");
    const { token, linkKey } = await seed.createInviteLink(ana.id, group.id);

    const { context, page } = await newSession(bruno);
    await page.goto(`/join/${token}#${linkKey}`);
    await page.getByRole("button", { name: "Entrar no grupo" }).click();

    await expect
      .poll(
        async () => {
          const { data } = await adminClient
            .from("keyring_wraps")
            .select("epoch")
            .eq("group_id", group.id)
            .eq("recipient_id", bruno.id);
          return data;
        },
        { timeout: 15000 },
      )
      .toEqual([{ epoch: 1 }]);

    await context.close();
  });

  test("someone who cancels at Google and tries again still lands on the invite", async ({ page, seed }) => {
    const ana = await seed.createUser({ name: "Ana Paciente" });
    const bruno = await seed.createUser({ name: "Bruno Indeciso", onboarded: false });
    const session = await seed.createDeviceSession(bruno);
    const group = await seed.createGroup(ana.id, [], "Grupo da segunda chance");
    const { token, linkKey } = await seed.createInviteLink(ana.id, group.id);

    await answerGoogleSignIn(page, session, ["error=access_denied", "id_token=google-token"]);

    await page.goto(`/join/${token}#${linkKey}`);
    await page.getByRole("button", { name: "Entrar no grupo" }).click();
    const google = page.getByRole("button", { name: "Continuar com o Google" });
    await google.click();
    await expect(page.getByText("Não conseguimos concluir a entrada.")).toBeVisible({ timeout: 15000 });
    await google.click();

    await page.getByRole("button", { name: "Continuar", exact: true }).click({ timeout: 15000 });
    await page.getByRole("button", { name: "Pular por agora" }).click();
    await page.getByRole("button", { name: "Entrar no grupo" }).click({ timeout: 15000 });
    await page.waitForURL(new RegExp(`/app/groups/${group.id}`), { timeout: 15000 });
  });

  test("someone whose first sign-up save lost its answer keeps the Pix key typed next and lands on the invite", async ({ page, seed }) => {
    const ana = await seed.createUser({ name: "Ana Praia" });
    const iracema = await seed.createUser({ name: "Iracema Duarte", onboarded: false });
    const session = await seed.createDeviceSession(iracema);
    const group = await seed.createGroup(ana.id, [], "Grupo do sinal fraco");
    const { token, linkKey } = await seed.createInviteLink(ana.id, group.id);
    await answerGoogleSignIn(page, session);
    await loseNextAnswer(page, "complete_onboarding");

    await page.goto(`/join/${token}#${linkKey}`);
    await page.getByRole("button", { name: "Entrar no grupo" }).click();
    await page.getByRole("button", { name: "Continuar com o Google" }).click();
    await page.getByRole("button", { name: "Continuar", exact: true }).click({ timeout: 15000 });
    await page.getByRole("button", { name: "Usar meu e-mail" }).click();
    await page.getByRole("button", { name: "Começar a usar" }).click();
    await expect(page.getByText("Não foi possível salvar sua conta. Tente novamente.")).toBeVisible({ timeout: 15000 });

    await page.getByRole("radio", { name: "Telefone" }).click();
    await page.getByLabel("Chave", { exact: true }).fill("11981234567");
    await page.getByRole("button", { name: "Começar a usar" }).click();

    await page.getByRole("button", { name: "Entrar no grupo" }).click({ timeout: 15000 });
    await page.waitForURL(new RegExp(`/app/groups/${group.id}`), { timeout: 15000 });
    await page.goto("/app/profile");
    await expect(page.getByRole("button", { name: "Chave Pix" })).toHaveAccessibleDescription(/^Telefone/, { timeout: 15000 });
  });

  test("an account switch starts over and a replayed return asks for the link again", async ({
    seed,
    newSession,
    adminClient,
  }) => {
    const ana = await seed.createUser({ name: "Ana Troca" });
    const bruno = await seed.createUser({ name: "Bruno Troca" });
    const carla = await seed.createUser({ name: "Carla Troca" });
    const group = await seed.createGroup(ana.id, [], "Grupo da troca");
    const { token, linkKey } = await seed.createInviteLink(ana.id, group.id);

    const { context, page } = await newSession(bruno);
    await page.goto(`/join/${token}#${linkKey}`);
    await expect.poll(() => new URL(page.url()).hash).toBe("");
    await page.getByRole("button", { name: "Entrar no grupo" }).click();
    await page.waitForURL(new RegExp(`/app/groups/${group.id}`), { timeout: 15000 });

    await loginInContext(context, page, carla);
    await page.goto(`/join/${token}?handoff=1`);
    await expect(page.getByRole("heading", { name: "Abra o convite de novo" })).toBeVisible({ timeout: 10000 });
    expect(await page.evaluate(() => JSON.stringify({ ...sessionStorage }))).not.toContain(linkKey);

    const { data: wraps } = await adminClient
      .from("keyring_wraps")
      .select("epoch")
      .eq("group_id", group.id)
      .eq("recipient_id", carla.id);
    expect(wraps).toEqual([]);
  });
});
