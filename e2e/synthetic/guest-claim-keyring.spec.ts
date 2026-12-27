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

  test("the host puts a claimer's account on the bill and saves it", async ({ newSession, seed }) => {
    test.setTimeout(120_000);
    const noemi = await seed.createUser({ name: "Noemi Anfitriã" });
    const rute = await seed.createUser({ name: "Rute Sales" });
    const group = await seed.createGroup(noemi.id, [], "Grupo da moqueca");
    const guest = (displayName: string) => ({ kind: "guest" as const, guestId: null, displayName });
    const expense = await seed.createExpense(group.id, noemi.id, [noemi.id], {
      title: "Moqueca com convidados",
      totalCents: 10186,
      expenseType: "itemized",
      serviceFeeBps: 1000,
      items: [{ description: "Moqueca", quantityMilliunits: 1000, unitPriceCents: 9260, totalPriceCents: 9260 }],
      itemAssignments: [0, 1, 2, 3].map((participantIndex) => ({ itemIndex: 0, participantIndex, amountCents: 2315 })),
      participants: [{ kind: "user", userId: noemi.id }, guest("Nando"), guest("Rutinha"), guest("Zuleica")],
      shares: [2547, 2547, 2546, 2546],
      payers: [{ participantIndex: 0, amountCents: 10186 }],
    });
    const detail = await seed.getExpense(noemi.id, expense.id);
    const guestId = detail.participants.find((participant) => participant.guest?.displayName === "Rutinha")?.guest?.id;
    if (!guestId) throw new Error("the seeded expense has no guest");
    const { token, linkKey } = await seed.createGuestClaimToken(noemi.id, group.id, guestId);

    const { page: claimPage } = await newSession(rute);
    await claimPage.goto(`/claim#${token}~${linkKey}`);
    await claimPage.getByRole("button", { name: "Confirmar minha parte" }).click({ timeout: 20_000 });
    await claimPage.waitForURL(new RegExp(`/app/bill/${expense.id}`), { timeout: 20_000 });

    const { page } = await newSession(noemi);
    await page.goto(`/app/bill/${expense.id}`);
    await page.getByRole("button", { name: "Editar conta" }).click({ timeout: 20_000 });
    await page.getByRole("button", { name: /^Divide/ }).click({ timeout: 20_000 });
    const people = page.getByRole("list", { name: "Quem participou" });
    await expect(people.getByRole("button", { name: "Rute", exact: true })).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: "Outra pessoa" }).click();
    await page.getByRole("button", { name: "Adicionar Rute Sales" }).click();
    await page.getByRole("button", { name: "Salvar alterações" }).click();

    await expect(page).toHaveURL(new RegExp(`/app/bill/${expense.id}$`), { timeout: 20_000 });
    const { current } = await seed.getExpense(noemi.id, expense.id);
    expect(current.versionNo).toBe(2);
    expect(current.payload.participants[2]).toEqual({ kind: "user", userId: rute.id });
    expect(current.payload.shares).toEqual([2547, 2547, 2546, 2546]);
  });

  test("somebody claims a guest while the host is adding their account and is charged once", async ({ newSession, seed }) => {
    test.setTimeout(120_000);
    const noemi = await seed.createUser({ name: "Noemi Anfitriã" });
    const rute = await seed.createUser({ name: "Rute Sales" });
    const group = await seed.createGroup(noemi.id, [rute.id], "Grupo do caju");
    const expense = await seed.createExpense(group.id, noemi.id, [noemi.id], {
      title: "Caju com convidada",
      totalCents: 7307,
      expenseType: "itemized",
      items: [{ description: "Caju", quantityMilliunits: 1000, unitPriceCents: 7307, totalPriceCents: 7307 }],
      itemAssignments: [
        { itemIndex: 0, participantIndex: 0, amountCents: 3654 },
        { itemIndex: 0, participantIndex: 1, amountCents: 3653 },
      ],
      participants: [
        { kind: "user", userId: noemi.id },
        { kind: "guest", guestId: null, displayName: "Rutinha" },
      ],
      shares: [3654, 3653],
      payers: [{ participantIndex: 0, amountCents: 7307 }],
    });
    const detail = await seed.getExpense(noemi.id, expense.id);
    const guestId = detail.participants.find((participant) => participant.guest?.displayName === "Rutinha")?.guest?.id;
    if (!guestId) throw new Error("the seeded expense has no guest");
    const { token, linkKey } = await seed.createGuestClaimToken(noemi.id, group.id, guestId);

    const { page } = await newSession(noemi);
    await page.goto(`/app/bill/${expense.id}`);
    await page.getByRole("button", { name: "Editar conta" }).click({ timeout: 20_000 });
    await page.getByRole("button", { name: /^Divide/ }).click({ timeout: 20_000 });
    const people = page.getByRole("list", { name: "Quem participou" });
    await people.getByRole("button", { name: "Rute", exact: true }).click();
    await page.getByRole("button", { name: "Tudo igual pra todos" }).click();
    const faces = people.getByRole("button", { name: /^Rut/ });
    await expect(faces).toHaveCount(2);

    const { page: claimPage } = await newSession(rute);
    await claimPage.goto(`/claim#${token}~${linkKey}`);
    await claimPage.getByRole("button", { name: "Confirmar minha parte" }).click({ timeout: 20_000 });
    await claimPage.waitForURL(new RegExp(`/app/bill/${expense.id}`), { timeout: 20_000 });

    await expect(faces).toHaveCount(1, { timeout: 20_000 });
    await page.getByRole("button", { name: "Salvar alterações" }).click();
    await expect(page).toHaveURL(new RegExp(`/app/bill/${expense.id}$`), { timeout: 20_000 });
    const { current } = await seed.getExpense(noemi.id, expense.id);
    expect(current.payload.participants).toEqual([
      { kind: "user", userId: noemi.id },
      { kind: "user", userId: rute.id },
    ]);
    expect(current.payload.shares).toEqual([3654, 3653]);
  });
});
