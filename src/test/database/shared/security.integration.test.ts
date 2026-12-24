import { describe, expect, it } from "vitest";
import { adminClient, isIntegrationTestReady } from "@/test/integration-setup";
import { authenticateAs, createTestUser, withPg } from "@/test/integration-helpers";

describe.skipIf(!isIntegrationTestReady)("user column privileges", () => {
  it("denies authenticated user from updating their own is_bot flag", async () => {
    const user = await createTestUser();
    const client = authenticateAs(user);
    const { error } = await client
      .from("users")
      .update({ is_bot: true })
      .eq("id", user.id);
    expect(error).not.toBeNull();

    const { data: row, error: readError } = await adminClient!
      .from("users")
      .select("is_bot")
      .eq("id", user.id)
      .single();
    expect(readError).toBeNull();
    expect(row?.is_bot).toBe(false);
  });
});

describe.skipIf(!isIntegrationTestReady)("RPC execution boundaries", () => {
  it("preserves the service and browser execution boundaries of the RPCs", async () => {
    const { rows } = await withPg((pg) => pg.query(`
      SELECT signature FROM (VALUES
        ('public.delete_account(uuid)', false),
        ('public.decline_invitation(uuid)', true),
        ('public.retire_closed_bot_group(uuid,bigint)', false)
      ) AS required(signature, authenticated)
      LEFT JOIN pg_proc p ON p.oid = to_regprocedure(required.signature)
      WHERE p.oid IS NULL OR p.prokind <> 'f' OR NOT p.prosecdef OR p.proowner <> 'postgres'::regrole
         OR has_function_privilege('anon', p.oid, 'EXECUTE')
         OR has_function_privilege('authenticated', p.oid, 'EXECUTE') <> required.authenticated
         OR NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
         OR EXISTS (
           SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) AS a
           WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
         )
      ORDER BY 1
    `));
    expect(rows).toEqual([]);
  });
});
