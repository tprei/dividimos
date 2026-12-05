import { test, expect } from "../fixtures";

test.describe("Group keys after someone leaves", () => {
  test("the next member to open the group moves it to a key the leaver never had", async ({
    seed,
    newSession,
    adminClient,
  }) => {
    const ana = await seed.createUser({ name: "Ana Gira" });
    const bruno = await seed.createUser({ name: "Bruno Fica" });
    const carla = await seed.createUser({ name: "Carla Sai" });
    const group = await seed.createGroup(ana.id, [bruno.id, carla.id], "Grupo que gira");
    const carlaClient = await seed.authenticateAs(carla.id);
    const { error } = await carlaClient.rpc("leave_group", { p_group_id: group.id });
    expect(error).toBeNull();

    const { context, page } = await newSession(ana);
    await page.goto(`/app/groups/${group.id}`);

    await expect
      .poll(
        async () => {
          const { data } = await adminClient
            .from("groups")
            .select("current_epoch, rotation_required_at")
            .eq("id", group.id)
            .single();
          return data;
        },
        { timeout: 15000 },
      )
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
    adminClient,
  }) => {
    const ana = await seed.createUser({ name: "Ana Atenta" });
    const bruno = await seed.createUser({ name: "Bruno Fica Também" });
    const carla = await seed.createUser({ name: "Carla Vai Embora" });
    const group = await seed.createGroup(ana.id, [bruno.id, carla.id], "Grupo ao vivo");

    const { context, page } = await newSession(ana);
    await page.goto(`/app/groups/${group.id}`);
    await expect(page.getByRole("heading", { name: "Grupo ao vivo" })).toBeVisible({ timeout: 15000 });

    const carlaClient = await seed.authenticateAs(carla.id);
    const { error } = await carlaClient.rpc("leave_group", { p_group_id: group.id });
    expect(error).toBeNull();

    await expect
      .poll(
        async () => {
          const { data } = await adminClient
            .from("groups")
            .select("current_epoch, rotation_required_at")
            .eq("id", group.id)
            .single();
          return data;
        },
        { timeout: 20000 },
      )
      .toEqual({ current_epoch: 2, rotation_required_at: null });

    await context.close();
  });
});
