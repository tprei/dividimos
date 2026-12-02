import type { Client } from "pg";
import { describe, expect, it } from "vitest";
import {
  FINANCIAL_RETIREMENT_GUARD, FINANCIAL_RETIREMENT_LOCKS, PIX_FIXTURE_CIPHERTEXT,
} from "../../scripts/verify-migrations.mjs";
import { createTestUser, withPg } from "./integration-helpers";
import { isIntegrationTestReady } from "./integration-setup";

const RETIREMENT = [
  "SET LOCAL lock_timeout = '5s'",
  FINANCIAL_RETIREMENT_LOCKS,
  "SELECT public.assert_financial_retirement_empty()",
  "ALTER TABLE public.expenses DROP CONSTRAINT expenses_current_version_fk",
  "DROP TABLE guest_credentials.claim_tokens",
  "ALTER TABLE public.users DROP COLUMN pix_key_encrypted",
].join(";\n");

type Retirement = { refusal: { code: string; message: string; detail: string } | null; applied: boolean };

async function retireAfter(seed: (pg: Client) => Promise<void>): Promise<Retirement> {
  return withPg(async (pg) => {
    await pg.query("BEGIN");
    try {
      await seed(pg);
      await pg.query(RETIREMENT);
      const { rows: [state] } = await pg.query<{ applied: boolean }>(
        `SELECT to_regclass('guest_credentials.claim_tokens') IS NULL
            AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'expenses_current_version_fk')
            AND NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.users'::regclass
                              AND attname = 'pix_key_encrypted' AND NOT attisdropped) AS applied`,
      );
      return { refusal: null, applied: state.applied };
    } catch (error) {
      if (!(error instanceof Error) || !("code" in error) || typeof error.code !== "string" || !("detail" in error) || typeof error.detail !== "string") throw error;
      return { refusal: { code: error.code, message: error.message, detail: error.detail }, applied: false };
    } finally {
      await pg.query("ROLLBACK");
    }
  });
}

async function actAs(pg: Client, userId: string) {
  await pg.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId, role: "authenticated" })]);
}

async function clearBill(pg: Client, userId: string, participants: object[]) {
  await actAs(pg, userId);
  const { rows: [group] } = await pg.query<{ id: string }>(
    "SELECT public.create_group(p_name => 'Guarda', p_member_ids => '{}'::uuid[]) ->> 'groupId' AS id",
  );
  await pg.query(
    `SELECT public.create_expense(p_client_id => gen_random_uuid(), p_group_id => $1, p_occurred_on => '2026-11-27',
       p_title => 'Conta antiga', p_merchant_name => NULL, p_expense_type => 'single_amount', p_total_cents => 1000,
       p_service_fee_bps => 0, p_fixed_fee_cents => 0, p_payload => $2::jsonb, p_chave_acesso => NULL)`,
    [group.id, JSON.stringify({
      items: [], participants, shares: participants.length === 1 ? [1000] : [500, 500],
      payers: [{ participantIndex: 0, amountCents: 1000 }], itemAssignments: null,
    })],
  );
}

describe.skipIf(!isIntegrationTestReady)("financial retirement guard", () => {
  it("lets the retirement DDL run on a database without clear finance", async () => {
    expect(await retireAfter(async () => {})).toEqual({ refusal: null, applied: true });
  });

  it("stops before any DDL when one clear bill exists", async () => {
    const user = await createTestUser();
    const result = await retireAfter((pg) => clearBill(pg, user.id, [{ kind: "user", userId: user.id }]));
    expect(result.applied).toBe(false);
    expect(result.refusal?.message).toBe("financial_rows_present");
    expect(result.refusal?.detail.split(", ")).toContain("public.expenses");
  });

  it("stops before any DDL when one clear guest claim token exists", async () => {
    const user = await createTestUser();
    const result = await retireAfter(async (pg) => {
      await clearBill(pg, user.id, [{ kind: "user", userId: user.id }, { kind: "guest", displayName: "Convidada guarda" }]);
      const { rows: [guest] } = await pg.query<{ id: string }>(
        "SELECT id FROM public.guests WHERE display_name = 'Convidada guarda'",
      );
      await pg.query("SELECT public.create_guest_claim_token(p_guest_id => $1)", [guest.id]);
    });
    expect(result.applied).toBe(false);
    expect(result.refusal?.message).toBe("financial_rows_present");
    expect(result.refusal?.detail.split(", ")).toContain("guest_credentials.claim_tokens");
  });

  it("stops before any DDL when one old server-encrypted Pix key exists", async () => {
    const user = await createTestUser();
    const result = await retireAfter(async (pg) => {
      await pg.query("UPDATE public.users SET pix_key_encrypted = $1 WHERE id = $2", [PIX_FIXTURE_CIPHERTEXT, user.id]);
    });
    expect(result).toEqual({
      refusal: { code: "P0001", message: "financial_rows_present", detail: "public.users.pix_key_encrypted" },
      applied: false,
    });
  });

  it("installs the guard as a function no client role can execute", async () => {
    const { rows: [guard] } = await withPg((pg) =>
      pg.query<{ prosrc: string; anon: boolean; authenticated: boolean; service_role: boolean; public_execute: boolean }>(
        `SELECT p.prosrc,
                has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
                has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated,
                has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role,
                EXISTS (SELECT 1 FROM aclexplode(p.proacl) AS a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_execute
           FROM pg_proc p
          WHERE p.oid = 'public.assert_financial_retirement_empty()'::regprocedure`,
      ),
    );
    expect(guard).toEqual({
      prosrc: FINANCIAL_RETIREMENT_GUARD,
      anon: false,
      authenticated: false,
      service_role: false,
      public_execute: false,
    });
  });

  it("names every present object in guard order", async () => {
    const user = await createTestUser();
    const result = await retireAfter(async (pg) => {
      await clearBill(pg, user.id, [{ kind: "user", userId: user.id }]);
      await pg.query("UPDATE public.users SET pix_key_encrypted = $1 WHERE id = $2", [PIX_FIXTURE_CIPHERTEXT, user.id]);
    });
    expect(result).toEqual({
      refusal: {
        code: "P0001",
        message: "financial_rows_present",
        detail: "public.expenses, public.expense_versions, public.group_events.expense_id, public.users.pix_key_encrypted",
      },
      applied: false,
    });
  });

  it("keeps every object when the table lock is not granted in time", async () => {
    const outcome = await withPg(async (holder) => {
      await holder.query("BEGIN");
      try {
        await holder.query("SELECT 1 FROM public.expenses");
        return await withPg(async (pg) => {
          await pg.query("BEGIN");
          let code: string | undefined;
          try {
            await pg.query(RETIREMENT);
          } catch (error) {
            code = error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : undefined;
          }
          await pg.query("ROLLBACK");
          const { rows: [probe] } = await pg.query<{ intact: boolean }>(
            `SELECT to_regclass('guest_credentials.claim_tokens') IS NOT NULL
                AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'expenses_current_version_fk')
                AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.users'::regclass
                              AND attname = 'pix_key_encrypted' AND NOT attisdropped) AS intact`,
          );
          return { code, intact: probe.intact };
        });
      } finally {
        await holder.query("ROLLBACK");
      }
    });
    expect(outcome).toEqual({ code: "55P03", intact: true });
    expect(await retireAfter(async () => {})).toEqual({ refusal: null, applied: true });
  });
});
