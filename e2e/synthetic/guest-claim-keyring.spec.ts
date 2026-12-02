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
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await page.waitForURL(/\/auth\?next=/);
    expect(new URL(page.url()).searchParams.get("next")).toBe("/claim?handoff=1");

    await loginInContext(context, page, bruno);
    await page.goto("/claim?handoff=1");
    await expect.poll(() => new URL(page.url()).search).toBe("");
    await page.getByRole("button", { name: "Confirmar participação" }).click();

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
});
