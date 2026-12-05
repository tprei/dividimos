import { describe, expect, it } from "vitest";
import { createAcceptedGroupBySql, createTestUser, withPg } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

describe.skipIf(!isIntegrationTestReady)("ledger storage catalog", () => {
  it("keeps the signed ledger and related storage inaccessible to browser roles", async () => {
    const { rows } = await withPg((pg) => pg.query(`
      SELECT name FROM (VALUES
        ('public.ledger_expenses'), ('public.ledger_expense_versions'),
        ('public.ledger_settlements'), ('public.ledger_guests'), ('public.ledger_membership_facts')
      ) AS required(name)
      LEFT JOIN pg_class c ON c.oid = to_regclass(required.name)
      WHERE c.oid IS NULL OR c.relkind <> 'r' OR NOT c.relrowsecurity OR EXISTS (
        SELECT 1 FROM (VALUES ('anon'::name), ('authenticated'::name)) AS roles(role_name)
        WHERE has_table_privilege(roles.role_name, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
           OR has_any_column_privilege(roles.role_name, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
      )
      ORDER BY 1
    `));
    expect(rows).toEqual([]);
  });

  it("retains encrypted storage, signed void fields, and validated foreign keys", async () => {
    const { rows } = await withPg((pg) => pg.query(`
      SELECT format('%s.%I', required.rel, required.col) AS name FROM (VALUES
        ('public.group_events', 'ledger_seq'), ('public.ledger_expense_versions', 'room_bill_ct'),
        ('public.ledger_settlements', 'void_seq'), ('public.ledger_settlements', 'void_author_id'),
        ('public.ledger_settlements', 'void_author_generation'),
        ('public.ledger_settlements', 'void_signature'), ('public.ledger_settlements', 'voided_at')
      ) AS required(rel, col)
      WHERE NOT EXISTS (
        SELECT 1 FROM pg_attribute a
        WHERE a.attrelid = to_regclass(required.rel) AND a.attname = required.col
          AND a.attnum > 0 AND NOT a.attisdropped
      )
      UNION ALL
      SELECT required.name FROM (VALUES
        ('assignment_rooms_ledger_expense_fk', 'public.assignment_rooms', 'ledger_expense_id', 'public.ledger_expenses', 'c'),
        ('assignment_room_participants_ledger_guest_fk', 'public.assignment_room_participants', 'ledger_guest_id', 'public.ledger_guests', 'n'),
        ('group_events_ledger_expense_fk', 'public.group_events', 'ledger_expense_id', 'public.ledger_expenses', 'n'),
        ('group_events_ledger_settlement_fk', 'public.group_events', 'ledger_settlement_id', 'public.ledger_settlements', 'n')
      ) AS required(name, src_rel, src_col, dst_rel, delete_action)
      WHERE NOT EXISTS (
        SELECT 1 FROM pg_constraint c
        JOIN pg_attribute src ON src.attrelid = c.conrelid AND ARRAY[src.attnum] = c.conkey
        JOIN pg_attribute dst ON dst.attrelid = c.confrelid AND ARRAY[dst.attnum] = c.confkey
        WHERE c.conrelid = to_regclass(required.src_rel) AND src.attname = required.src_col
          AND c.confrelid = to_regclass(required.dst_rel) AND dst.attname = 'id'
          AND c.conname = required.name AND c.contype = 'f' AND c.convalidated
          AND c.confdeltype::text = required.delete_action
      )
      ORDER BY 1
    `));
    expect(rows).toEqual([]);
  });

  it("accepts service-written expense links and rejects references to missing expenses", async () => {
    const creator = await createTestUser();
    const groupId = await createAcceptedGroupBySql(creator, []);
    const expenseId = crypto.randomUUID();
    await withPg((pg) => pg.query(`
      INSERT INTO public.ledger_expenses (id, client_id, group_id, creator_id, status, current_version_no)
      VALUES ($1, gen_random_uuid(), $2, $3, 'active', 1)
    `, [expenseId, groupId, creator.id]));
    const linked = await withPg((pg) => pg.query<{ ledger_expense_id: string }>(`
      INSERT INTO public.group_events (group_id, kind, ledger_expense_id) VALUES ($1, 'expense_created', $2)
      RETURNING ledger_expense_id
    `, [groupId, expenseId]));
    expect(linked.rows).toEqual([{ ledger_expense_id: expenseId }]);
    await expect(withPg((pg) => pg.query(`
      INSERT INTO public.group_events (group_id, kind, ledger_expense_id) VALUES ($1, 'expense_created', gen_random_uuid())
    `, [groupId]))).rejects.toMatchObject({ code: "23503", constraint: "group_events_ledger_expense_fk" });
  });
});
