import { test, expect } from "../fixtures";

/**
 * Issue #495 checklist items 23-25: browser-driven proof that payer/guest
 * removal through the expense form persists correctly through the real
 * database, and that a stale concurrent view cannot silently overwrite a
 * winning removal.
 */
test.describe("Expense payer cleanup (browser)", () => {
  test("removing Bob before finalization persists the exact reviewed payer set and the active ledger credits only that set (#495 item 23)", async ({
    page,
    seed,
    loginAs,
    adminClient,
  }) => {
    const alice = await seed.createUser({ name: "Alice Cleanup" });
    const bob = await seed.createUser({ name: "Bob Cleanup" });
    const carol = await seed.createUser({ name: "Carol Cleanup" });

    const group = await seed.createGroup(
      alice.id,
      [bob.id, carol.id],
      "Cleanup Group 23",
    );

    await loginAs(alice, { navigate: false });
    await page.goto(
      `/app/bill/new?groupId=${group.id}&title=Cleanup%20Dinner&amount=10000`,
    );
    await page.waitForLoadState("networkidle");

    // Group members are auto-added to the participants step.
    await expect(page.getByText("Bob Cleanup")).toBeVisible({ timeout: 5000 });
    await expect(page.getByText("Carol Cleanup")).toBeVisible();

    const bobToggle = page.getByRole("button", { name: "Bob Cleanup" });
    await bobToggle.click();
    await expect(bobToggle).toHaveAttribute("aria-pressed", "false");
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await page.getByRole("button", { name: "Continuar", exact: true }).click();

    await page.getByRole("button", { name: "Salvar conta" }).click();

    await expect(page).toHaveURL(/\/app\/bill\/[0-9a-f-]{8,}/i, {
      timeout: 15000,
    });

    await expect
      .poll(
        async () => {
          const { data } = await adminClient
            .from("expenses")
            .select("id")
            .eq("group_id", group.id);
          return data?.length ?? 0;
        },
        { timeout: 10000 },
      )
      .toBeGreaterThan(0);

    const { data: expenses } = await adminClient
      .from("expenses")
      .select("id")
      .eq("group_id", group.id);
    const expenseId = expenses?.[0]?.id;
    if (typeof expenseId !== "string") throw new Error("No saved expense");

    const { data: versions } = await adminClient
      .from("expense_versions")
      .select("version_no")
      .eq("expense_id", expenseId);
    expect(versions).toHaveLength(1);

    const detail = await seed.getExpense(alice.id, expenseId);
    expect(detail.expense.status).toBe("active");
    expect(detail.current.totalCents).toBe(10000);

    const participantUserIds = detail.participants.map((p) => p.user?.id).sort();
    expect(participantUserIds).toEqual([alice.id, carol.id].sort());
    expect(
      detail.participants.reduce((sum, p) => sum + p.shareCents, 0),
    ).toBe(10000);

    const paidByUser = Object.fromEntries(
      detail.participants.map((p) => [p.user?.id ?? "", p.paidCents]),
    );
    expect(paidByUser[alice.id]).toBe(10000);
    expect(paidByUser[carol.id]).toBe(0);

    // The reviewed set excluded Bob entirely -- the active ledger must
    // credit only Alice/Carol, never touch Bob.
    const balances = await seed.getBalances(alice.id, group.id);

    const netByParticipant = Object.fromEntries(
      balances.map((b) => [b.participantId, b.netCents]),
    );
    expect(netByParticipant[alice.id]).toBe(5000);
    expect(netByParticipant[carol.id]).toBe(-5000);
    expect(netByParticipant[bob.id]).toBeUndefined();
  });

  test("a stale editor cannot overwrite a newer expense version (#495 item 23)", async ({
    seed,
  }) => {
    const alice = await seed.createUser({ name: "Alice Stale" });
    const bob = await seed.createUser({ name: "Bob Stale" });
    const carol = await seed.createUser({ name: "Carol Stale" });
    const group = await seed.createGroup(alice.id, [bob.id, carol.id], "Stale Group");

    const expense = await seed.createExpense(
      group.id,
      alice.id,
      [alice.id, bob.id, carol.id],
      { title: "Split", totalCents: 9000 },
    );
    expect(expense.versionNo).toBe(1);

    const initial = await seed.getExpense(alice.id, expense.id);
    await seed.editExpense(alice.id, {
      groupId: group.id, expenseId: expense.id, expectedVersionNo: 1,
      header: { ...initial.current, title: "Split without Bob" },
      payload: {
        items: [],
        participants: [
          { kind: "user", userId: alice.id },
          { kind: "user", userId: carol.id },
        ],
        shares: [4500, 4500],
        payers: [{ participantIndex: 0, amountCents: 9000 }],
        itemAssignments: null,
      },
    });

    await expect(seed.editExpense(alice.id, {
      groupId: group.id, expenseId: expense.id, expectedVersionNo: 1,
      header: initial.current, payload: initial.current.payload,
    })).rejects.toMatchObject({ code: "stale_version" });

    const detail = await seed.getExpense(alice.id, expense.id);
    expect(detail.expense.currentVersionNo).toBe(2);
    expect(detail.participants.map((p) => p.user?.id).sort()).toEqual(
      [alice.id, carol.id].sort(),
    );
  });

  test("removing a guest deletes guest/share references and preserves the valid registered payer when total is unchanged (#495 item 25)", async ({
    page,
    seed,
    loginAs,
    adminClient,
  }) => {
    const alice = await seed.createUser({ name: "Alice Guest Cleanup" });
    const bob = await seed.createUser({ name: "Bob Guest Cleanup" });

    const group = await seed.createGroup(alice.id, [bob.id], "Guest Cleanup Group");

    await loginAs(alice, { navigate: false });
    await page.goto(
      `/app/bill/new?groupId=${group.id}&title=Guest%20Dinner&amount=9000`,
    );
    await page.waitForLoadState("networkidle");
    // Group members are auto-added to the participants step.
    await expect(page.getByText("Bob Guest Cleanup")).toBeVisible({ timeout: 5000 });

    // Add a guest from the same step.
    const guestName = "Temporary Guest";
    const people = page.getByRole("textbox", { name: "Adicionar pessoas" });
    await people.fill(guestName);
    await page.getByRole("button", { name: `Adicionar ${guestName} como convidado`, exact: true }).click();
    await expect(page.getByText(guestName)).toBeVisible();

    // Same visit: the guest is added and removed in one pass.
    await page.getByLabel(`Remover ${guestName}`).click();
    await expect(page.getByText(guestName)).not.toBeVisible();

    // The form keeps the draft local: nothing is persisted before submit.
    const { data: beforeSubmit } = await adminClient
      .from("expenses")
      .select("id")
      .eq("group_id", group.id);
    expect(beforeSubmit ?? []).toHaveLength(0);

    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    const payers = page.getByRole("list", { name: "Quem pagou" });
    await payers.getByRole("button", { name: "Bob" }).click();
    await payers.getByRole("button", { name: "Você" }).click();
    await page.getByRole("button", { name: "Salvar conta" }).click();

    await expect(page).toHaveURL(/\/app\/bill\/[0-9a-f-]{8,}/i, { timeout: 15000 });

    await expect
      .poll(
        async () => {
          const { data } = await adminClient
            .from("expenses")
            .select("id")
            .eq("group_id", group.id);
          return data?.length ?? 0;
        },
        { timeout: 10000 },
      )
      .toBe(1);

    const { data: expenses } = await adminClient
      .from("expenses")
      .select("id")
      .eq("group_id", group.id);
    expect(expenses).toHaveLength(1);
    const expenseId = expenses?.[0]?.id;
    if (typeof expenseId !== "string") throw new Error("No saved expense");

    const { data: versions } = await adminClient
      .from("expense_versions")
      .select("version_no")
      .eq("expense_id", expenseId);
    expect(versions).toHaveLength(1);

    // The removed guest leaves no row behind, so it cannot retain a claim.
    const { data: guestsAfter } = await adminClient
      .from("guests")
      .select("id")
      .eq("expense_id", expenseId);
    expect(guestsAfter ?? []).toHaveLength(0);

    const detail = await seed.getExpense(alice.id, expenseId);
    expect(detail.expense.status).toBe("active");
    expect(detail.current.totalCents).toBe(9000);

    expect(detail.participants.every((p) => p.kind === "user")).toBe(true);
    expect(detail.participants.map((p) => p.user?.id).sort()).toEqual(
      [alice.id, bob.id].sort(),
    );
    expect(
      detail.participants.reduce((sum, p) => sum + p.shareCents, 0),
    ).toBe(9000);

    const paidByUser = Object.fromEntries(
      detail.participants.map((p) => [p.user?.id ?? "", p.paidCents]),
    );
    expect(paidByUser[bob.id]).toBe(9000);
    expect(paidByUser[alice.id]).toBe(0);

    const balances = await seed.getBalances(alice.id, group.id);
    const netByParticipant = Object.fromEntries(
      balances.map((b) => [b.participantId, b.netCents]),
    );
    expect(netByParticipant[bob.id]).toBe(4500);
    expect(netByParticipant[alice.id]).toBe(-4500);
  });
});
