import { loginInContext, test, expect } from "../fixtures";

test.describe("Invite links carry the group keyring", () => {
  test("a joiner opens the link's keyring and keeps their own wraps", async ({ context, page, seed, adminClient }) => {
    const ana = await seed.createUser({ name: "Ana Chaveiro" });
    const bruno = await seed.createUser({ name: "Bruno Pelo Link" });
    const group = await seed.createGroup(ana.id, [], "Grupo com chaveiro");
    const { token, linkKey } = await seed.createInviteLink(ana.id, group.id);
    if (linkKey === null) throw new Error("the seeded group has no keyring");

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

  test("a joiner without the fragment still joins and waits for a member to release the group", async ({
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
    await page.getByRole("button", { name: "Entrar no grupo" }).click();
    await page.waitForURL(new RegExp(`/app/groups/${group.id}`), { timeout: 15000 });

    const { data: membership } = await adminClient
      .from("group_members")
      .select("status")
      .eq("group_id", group.id)
      .eq("user_id", bruno.id);
    expect(membership).toEqual([{ status: "accepted" }]);
    const { data: wraps } = await adminClient
      .from("keyring_wraps")
      .select("epoch")
      .eq("group_id", group.id)
      .eq("recipient_id", bruno.id);
    expect(wraps).toEqual([]);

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
    if (linkKey === null) throw new Error("the seeded group has no keyring");

    const { context, page } = await newSession(bruno);
    await page.goto(`/join/${token}#${linkKey}`);
    await expect.poll(() => new URL(page.url()).hash).toBe("");
    await page.getByRole("button", { name: "Entrar no grupo" }).click();
    await page.waitForURL(new RegExp(`/app/groups/${group.id}`), { timeout: 15000 });

    await loginInContext(context, page, carla);
    await page.goto(`/join/${token}?handoff=1`);
    await expect(page.getByText("Reabra o link do convite.")).toBeVisible({ timeout: 10000 });
    expect(await page.evaluate(() => JSON.stringify({ ...sessionStorage }))).not.toContain(linkKey);

    const { data: wraps } = await adminClient
      .from("keyring_wraps")
      .select("epoch")
      .eq("group_id", group.id)
      .eq("recipient_id", carla.id);
    expect(wraps).toEqual([]);
  });
});
