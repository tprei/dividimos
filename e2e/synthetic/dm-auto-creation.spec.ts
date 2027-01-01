import { test, expect } from "../fixtures";

test.describe("DM auto-creation", () => {
  test("opening a conversation creates one DM with a canonical user pair", async ({
    page,
    seed,
    loginAs,
    adminClient,
  }) => {
    // A conversation opened by id reaches someone the caller already shares a
    // group with; strangers are reached through their handle, which carries
    // the key the DM's keyring is wrapped for.
    const { users: [alice, bob] } = await seed.createGroupOf("Grupo em comum", "Alice DM Open", "Bob DM Open");

    await loginAs(alice, { at: `/app/conversations/${bob.id}` });

    await expect(page.getByText(bob.name, { exact: true })).toBeVisible();

    const [userA, userB] = [alice.id, bob.id].sort();

    const { data: groups } = await adminClient
      .from("groups")
      .select("id, kind, dm_user_a, dm_user_b")
      .eq("dm_user_a", userA)
      .eq("dm_user_b", userB);

    expect(groups).toHaveLength(1);
    expect(groups![0].kind).toBe("dm");

    const { data: members } = await adminClient
      .from("group_members")
      .select("user_id, status")
      .eq("group_id", groups![0].id);

    expect(members).toHaveLength(2);

    expect(members?.find((m) => m.user_id === alice.id)?.status).toBe("accepted");
    expect(members?.find((m) => m.user_id === bob.id)?.status).toBe("invited");
  });

  test("idempotent — repeated opens return the same DM group", async ({
    seed,
    adminClient,
  }) => {
    const { users: [alice, bob], dm: first } = await seed.createDmOf("Alice DM Idem", "Bob DM Idem");
    const second = await seed.createDmGroup(alice, bob);

    expect(first.id).toBe(second.id);

    const [userA, userB] = [alice.id, bob.id].sort();

    const { data: groups } = await adminClient
      .from("groups")
      .select("id")
      .eq("dm_user_a", userA)
      .eq("dm_user_b", userB);

    expect(groups).toHaveLength(1);
    expect(groups![0].id).toBe(first.id);
  });
});
