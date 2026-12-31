import { messageSenders } from "../database-reads";
import { test, expect } from "../fixtures";

test.describe("DM text messages", () => {
  test("shows a sent text message in the sender's thread", async ({
    page,
    seed,
    loginAs,
  }) => {
    const { users: [alice, bob], dm } = await seed.createDmOf("Alice Message", "Bob Message");

    await loginAs(alice, { at: `/app/conversations/${bob.id}` });

    const input = page.getByTestId("chat-input");
    await expect(input).toBeVisible();

    const emptyChat = page.getByRole("heading", { name: "Nenhuma mensagem" });
    await expect(page.getByText("Bob entrou na conversa")).toBeVisible();
    await expect(emptyChat.locator("..").locator("img").first()).toBeVisible();

    await input.fill("Hi Bob, all good?");
    await input.press("Enter");

    await expect(page.getByText("Hi Bob, all good?")).toBeVisible({
      timeout: 5000,
    });
    await expect(emptyChat).toHaveCount(0);

    await expect(input).toHaveValue("");

    // The thread renders the message optimistically, so wait for the write
    // to land before asserting what was persisted.
    await expect
      .poll(
        async () => (await messageSenders(seed, dm.id)).filter((senderId) => senderId === alice.id).length,
        { timeout: 10000 },
      )
      .toBe(1);

    const senders = await messageSenders(seed, dm.id);

    expect(senders).toHaveLength(1);
    expect(senders[0]).toBe(alice.id);
  });

  test("delivers a message to the counterparty over realtime", async ({
    seed,
    loginAs,
    newSession,
  }) => {
    const { users: [alice, bob], dm } = await seed.createDmOf("Alice Realtime", "Bob Realtime");

    const { context: bobContext, page: bobPage } = await newSession(bob);

    await bobPage.goto(`/app/conversations/${alice.id}`);
    await bobPage.waitForLoadState("networkidle");

    await loginAs(alice, { at: `/app/conversations/${bob.id}` });

    await seed.sendChatMessage(dm.id, alice.id, "hello from realtime");

    await expect(bobPage.getByText("hello from realtime")).toBeVisible({
      timeout: 8000,
    });

    await bobContext.close();
  });

  test("does not send a message that is empty or whitespace only", async ({
    page,
    seed,
    loginAs,
  }) => {
    const { users: [alice, bob], dm } = await seed.createDmOf("Alice Empty", "Bob Empty");

    await loginAs(alice, { at: `/app/conversations/${bob.id}` });

    const sendButton = page.getByTestId("send-button");
    await expect(sendButton).toBeDisabled();

    const input = page.getByTestId("chat-input");
    await input.fill("   ");

    await expect(sendButton).toBeDisabled();

    await input.press("Enter");

    expect(await messageSenders(seed, dm.id)).toHaveLength(0);
  });

  test("loads pre-existing messages when the thread opens", async ({
    page,
    seed,
    loginAs,
  }) => {
    const { users: [alice, bob], dm } = await seed.createDmOf("Alice History", "Bob History");

    await seed.sendChatMessage(dm.id, alice.id, "message 1");
    await seed.sendChatMessage(dm.id, bob.id, "message 2");

    await loginAs(alice, { at: `/app/conversations/${bob.id}` });

    await expect(page.getByText("message 1")).toBeVisible({ timeout: 5000 });
    await expect(page.getByText("message 2")).toBeVisible({ timeout: 5000 });

    const msg1 = page.getByText("message 1");
    const msg2 = page.getByText("message 2");

    const box1 = await msg1.boundingBox();
    const box2 = await msg2.boundingBox();

    expect(box1).not.toBeNull();
    expect(box2).not.toBeNull();
    expect(box1!.y).toBeLessThan(box2!.y);
  });
});
