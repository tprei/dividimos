import { describe, expect, it } from "vitest";
import { adminClient, isIntegrationTestReady } from "@/test/integration-setup";
import { authenticateAs, createTestUser, withPg } from "@/test/integration-helpers";

// Exact identity arguments: the keyed finalize_assignment_room overload shares a name with a retired one.
const RETIRED_FINANCIAL_WRITES = [
  "public.finalize_assignment_room(uuid,bigint,jsonb)",
  "public.finalize_assignment_room(uuid,bigint,jsonb,jsonb)",
  "public.create_expense_with_group(uuid,text,uuid[],date,text,text,public.expense_type,integer,integer,integer,jsonb,text)",
  "public.create_expense(uuid,uuid,date,text,text,public.expense_type,integer,integer,integer,jsonb,text)",
  "public.edit_expense(uuid,integer,date,text,text,public.expense_type,integer,integer,integer,jsonb)",
  "public.delete_expense(uuid)",
  "public.restore_expense(uuid)",
  "public.record_settlement(uuid,uuid,uuid,uuid,integer,boolean)",
  "public.void_settlement(uuid)",
  "public.complete_onboarding(text,text,text,text,public.pix_key_type)",
  "public.assignment_room_expense_payload(uuid,uuid,jsonb)",
  "public.invalidate_assignment_room_expense()",
  "public.resolve_expense_participants(uuid,jsonb)",
  "public.expense_change_summary(uuid,integer,integer)",
  "public.effective_expense_payload(uuid,integer)",
  "public.validate_expense_payload(jsonb,public.expense_type,integer,integer,integer)",
  "public.lock_receipt_key(uuid,text)",
  "public.recompute_group_balances(uuid)",
  "public.group_pairwise_edges(uuid)",
  "public.group_transfers(uuid)",
  "public.pairwise_from_nets(public.participant_kind[],uuid[],bigint[])",
  "public.is_former_member(uuid,uuid)",
];

describe.skipIf(!isIntegrationTestReady)("retired financial write absence", () => {
  it("keeps every retired financial write signature out of the catalog", async () => {
    const present = await withPg(async (pg) => {
      const { rows } = await pg.query<{ signature: string }>(
        "select sig as signature from unnest($1::text[]) as sig where to_regprocedure(sig) is not null",
        [RETIRED_FINANCIAL_WRITES],
      );
      return rows.map((row) => row.signature);
    });
    expect(present).toEqual([]);
  });

  it("keeps the assignment room expense realtime trigger out of the catalog", async () => {
    const { rows } = await withPg((pg) => pg.query<{ count: number }>(
      "select count(*)::int as count from pg_trigger where tgrelid = to_regclass('public.expenses') and tgname = 'assignment_room_expense_realtime' and not tgisinternal",
    ));
    expect(rows).toEqual([{ count: 0 }]);
  });

  it("keeps the retired finance relations and columns out of the catalog", async () => {
    const { rows } = await withPg((pg) => pg.query(`
      SELECT name FROM (VALUES
        ('public.current_expense_participants'), ('public.expense_participants_any_status'),
        ('guest_credentials.claim_tokens'), ('public.guests'), ('public.expense_versions'),
        ('public.expenses'), ('public.settlements'), ('public.group_balances')
      ) AS retired(name)
      WHERE to_regclass(name) IS NOT NULL
      UNION ALL
      SELECT format('%s.%I', retired.rel, retired.col) FROM (VALUES
        ('public.assignment_rooms', 'expense_id'),
        ('public.assignment_room_participants', 'expense_participant_index'),
        ('public.group_events', 'expense_id'), ('public.group_events', 'settlement_id'),
        ('public.users', 'pix_key_encrypted'), ('public.users', 'pix_key_type'),
        ('public.users', 'pix_key_hint')
      ) AS retired(rel, col)
      JOIN pg_attribute a ON a.attrelid = to_regclass(retired.rel) AND a.attname = retired.col
      WHERE a.attnum > 0 AND NOT a.attisdropped
      ORDER BY 1
    `));
    expect(rows).toEqual([]);
  });
});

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

describe.skipIf(!isIntegrationTestReady)("final RPC execution boundaries", () => {
  it("preserves the service and browser execution boundaries of the final RPCs", async () => {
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
