import { test, expect, type SyntheticFixtures } from "../fixtures";

async function rotationState(seed: SyntheticFixtures["seed"], groupId: string) {
  const { data } = await seed.admin
    .from("groups")
    .select("current_epoch, rotation_required_at")
    .eq("id", groupId)
    .single();
  return data;
}

test.describe("Group keys after someone leaves", () => {
  test("the next member to open the group moves it to a key the leaver never had", async ({
    seed,
    newSession,
    adminClient,
  }) => {
    const { users: [ana, bruno, carla], group } = await seed.createGroupOf(
      "Grupo que gira", "Ana Gira", "Bruno Fica", "Carla Sai",
    );
    const carlaClient = await seed.authenticateAs(carla.id);
    const { error } = await carlaClient.rpc("leave_group", { p_group_id: group.id });
    expect(error).toBeNull();

    const { context, page } = await newSession(ana);
    await page.goto(`/app/groups/${group.id}`);

    await expect
      .poll(() => rotationState(seed, group.id), { timeout: 15000 })
      .toEqual({ current_epoch: 2, rotation_required_at: null });
    const { data: wraps } = await adminClient
      .from("keyring_wraps")
      .select("recipient_id")
      .eq("group_id", group.id)
      .eq("epoch", 2);
    expect(wraps?.map((wrap) => wrap.recipient_id).sort()).toEqual([ana.id, bruno.id].sort());

    await context.close();
  });

  test("a member already on the group screen rotates as soon as someone leaves", async ({
    seed,
    newSession,
  }) => {
    const { users: [ana, , carla], group } = await seed.createGroupOf(
      "Grupo ao vivo", "Ana Atenta", "Bruno Fica Também", "Carla Vai Embora",
    );

    const { context, page } = await newSession(ana);
    await page.goto(`/app/groups/${group.id}`);
    await expect(page.getByRole("heading", { name: "Grupo ao vivo" })).toBeVisible({ timeout: 15000 });

    const carlaClient = await seed.authenticateAs(carla.id);
    const { error } = await carlaClient.rpc("leave_group", { p_group_id: group.id });
    expect(error).toBeNull();

    await expect
      .poll(() => rotationState(seed, group.id), { timeout: 20000 })
      .toEqual({ current_epoch: 2, rotation_required_at: null });

    await context.close();
  });
});
