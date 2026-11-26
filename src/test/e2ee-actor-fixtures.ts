import { createGroupArgs, withPg, type TestUser } from "./integration-helpers";

export async function createAcceptedGroupBySql(
  creator: TestUser,
  members: TestUser[],
  name = "Grupo teste",
): Promise<string> {
  const memberIds = [...new Set([creator.id, ...members.map((member) => member.id)])];
  const args = await createGroupArgs(creator, name, memberIds);
  const groupId = args.p_group_id;
  await withPg(async (client) => {
    await client.query("BEGIN");
    try {
      await client.query(
        `INSERT INTO public.groups (id, kind, name, creator_id, current_epoch)
         VALUES ($1, 'group', $2, $3, 1)`, [groupId, name, creator.id]);
      await client.query(
        `INSERT INTO public.group_members (group_id, user_id, status, accepted_at)
         SELECT $1, u, 'accepted', now() FROM unnest($2::uuid[]) AS u`, [groupId, memberIds]);
      await client.query(
        `INSERT INTO public.group_epochs (group_id, epoch, created_by, commitment, signature, creator_generation)
         VALUES ($1, 1, $2, $3::bytea, $4::bytea, $5)`,
        [groupId, creator.id, args.p_commitment, args.p_signature, args.p_creator_generation]);
      const { rows } = await client.query<{ count: number }>(
        "SELECT public.store_keyring_wraps($1, $2, $3::jsonb) AS count",
        [groupId, creator.id, JSON.stringify(args.p_wraps)]);
      if (rows[0]?.count !== memberIds.length) throw new Error("Incomplete accepted-group keyring");
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  });
  return groupId;
}
