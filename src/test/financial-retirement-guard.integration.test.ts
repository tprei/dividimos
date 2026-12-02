import { describe, expect, it } from "vitest";
import {
  FINANCIAL_RETIREMENT_GUARD, FINANCIAL_RETIREMENT_LOCKS,
} from "../../scripts/verify-migrations.mjs";
import { withPg } from "./integration-helpers";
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

async function retireAfter(): Promise<Retirement> {
  return withPg(async (pg) => {
    await pg.query("BEGIN");
    try {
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

describe.skipIf(!isIntegrationTestReady)("financial retirement guard", () => {
  it("lets the retirement DDL run on a database without clear finance", async () => {
    expect(await retireAfter()).toEqual({ refusal: null, applied: true });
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
    expect(await retireAfter()).toEqual({ refusal: null, applied: true });
  });
});
