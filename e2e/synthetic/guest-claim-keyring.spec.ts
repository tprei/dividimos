import { loginInContext, test, expect } from "../fixtures";

test.describe("Guest claim links carry the group keyring", () => {
  test("a claimer opens the link's keyring and keeps their own wraps", async ({ context, page, seed, adminClient }) => {
    const ana = await seed.createUser({ name: "Ana Anfitriã" });
    const bruno = await seed.createUser({ name: "Bruno Convidado", onboarded: false });
    const group = await seed.createGroup(ana.id, [], "Grupo do convidado");
    const expense = await seed.createExpense(group.id, ana.id, [ana.id], {
      title: "Pastel com convidado",
      totalCents: 4000,
      expenseType: "single_amount",
      participants: [
        { kind: "user", userId: ana.id },
        { kind: "guest", guestId: null, displayName: "Bruno" },
      ],
      shares: [2000, 2000],
      payers: [{ participantIndex: 0, amountCents: 4000 }],
    });
    const detail = await seed.getExpense(ana.id, expense.id);
    const guestId = detail.participants.find((participant) => participant.guest?.displayName === "Bruno")?.guest?.id;
    if (!guestId) throw new Error("the seeded expense has no guest");
    const { token, linkKey } = await seed.createGuestClaimToken(ana.id, group.id, guestId);
    expect(linkKey).not.toBeNull();

    await page.goto(`/claim#${token}~${linkKey}`);
    await expect.poll(() => new URL(page.url()).hash).toBe("");
    await page.getByRole("button", { name: "Entrar pra confirmar" }).click();
    await page.waitForURL(/\/auth\?next=/);
    expect(new URL(page.url()).searchParams.get("next")).toBe("/claim?handoff=1");

    await loginInContext(context, page, bruno);
    await page.goto("/claim?handoff=1");
    await expect.poll(() => new URL(page.url()).search).toBe("");
    await page.getByRole("button", { name: "Confirmar minha parte" }).click();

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
  });

  test("a claimer whose account opens on another phone unlocks this one and finishes", async ({
    seed,
    newSession,
    adminClient,
  }) => {
    test.setTimeout(120_000);
    const iara = await seed.createUser({ name: "Iara Anfitriã" });
    const davi = await seed.createUser({ name: "Davi Convidado" });
    const group = await seed.createGroup(iara.id, [], "Grupo do açaí");
    const expense = await seed.createExpense(group.id, iara.id, [iara.id], {
      title: "Açaí com convidado",
      totalCents: 8425,
      expenseType: "single_amount",
      participants: [
        { kind: "user", userId: iara.id },
        { kind: "guest", guestId: null, displayName: "Davi" },
      ],
      shares: [5368, 3057],
      payers: [{ participantIndex: 0, amountCents: 8425 }],
    });
    const detail = await seed.getExpense(iara.id, expense.id);
    const guestId = detail.participants.find((participant) => participant.guest?.displayName === "Davi")?.guest?.id;
    if (!guestId) throw new Error("the seeded expense has no guest");
    const { token, linkKey } = await seed.createGuestClaimToken(iara.id, group.id, guestId);
    const { page } = await newSession(await seed.createDeviceSession(davi), { installAccountKeys: false });

    await page.goto(`/claim#${token}~${linkKey}`);
    await page.getByRole("button", { name: "Confirmar minha parte" }).click({ timeout: 15000 });
    await page.waitForURL(/\/auth\/unlock\?next=/, { timeout: 15000 });
    const { data: membership } = await adminClient
      .from("group_members")
      .select("status")
      .eq("group_id", group.id)
      .eq("user_id", davi.id);
    expect(membership).toEqual([]);

    await page.getByRole("button", { name: "Continuar sem backup" }).click({ timeout: 15000 });
    await page.getByRole("button", { name: "Confirmar minha parte" }).click({ timeout: 15000 });
    await page.waitForURL(new RegExp(`/app/bill/${expense.id}`), { timeout: 15000 });
    await expect(page.getByText("Açaí com convidado").first()).toBeVisible({ timeout: 30000 });
  });
});
