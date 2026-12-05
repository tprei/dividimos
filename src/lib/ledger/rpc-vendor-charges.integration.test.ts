import { beforeAll, describe, expect, it } from "vitest";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { authenticateAs, createTestUsers, withPg, type TestUser } from "@/test/integration-helpers";

const KEY = Buffer.alloc(32, 1);
const SEED_KEY_SQL =
  "insert into public.account_keys (user_id, generation, identity_public_key, encryption_public_key) values ($1, $2, $3, $4)";
const INSERT_CHARGE_SQL =
  "insert into public.vendor_charges (id, user_id, amount_cents, account_generation) values (gen_random_uuid(), $1, 1200, $2) returning account_generation";
const COLUMNS_SQL =
  "select column_name, data_type, is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'vendor_charges' and column_name in ('ct', 'account_generation') order by column_name";
const FK_SQL =
  "select convalidated from pg_constraint where conrelid = 'public.vendor_charges'::regclass and conname = 'vendor_charges_account_generation_fk' and contype = 'f'";

function queryRows(sql: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  return withPg(async (pg) => (await pg.query(sql, params)).rows);
}

describe.skipIf(!isIntegrationTestReady)("vendor charge ciphertext storage", () => {
  let owner: TestUser;
  let other: TestUser;

  beforeAll(async () => {
    [owner, other] = await createTestUsers(2);
    await queryRows(SEED_KEY_SQL, [owner.id, 1, KEY, KEY]);
    await queryRows(SEED_KEY_SQL, [other.id, 2, KEY, KEY]);
  });

  it("records a pending charge through the record RPC with the amount", async () => {
    const { data, error } = await authenticateAs(owner).rpc("record_vendor_charge", {
      p_amount_cents: 1200,
      p_description: "lunch",
    });
    expect(error).toBeNull();
    expect(data).toMatchObject({ userId: owner.id, amountCents: 1200, status: "pending" });
  });

  it("keeps the ciphertext tuple nullable with a NOT VALID generation foreign key", async () => {
    expect(await queryRows(COLUMNS_SQL)).toEqual([
      { column_name: "account_generation", data_type: "integer", is_nullable: "YES" },
      { column_name: "ct", data_type: "bytea", is_nullable: "YES" },
    ]);
    expect(await queryRows(FK_SQL)).toEqual([{ convalidated: false }]);
  });

  it("accepts the owner's seeded generation and denies another account's generation", async () => {
    expect(await queryRows(INSERT_CHARGE_SQL, [owner.id, 1])).toEqual([{ account_generation: 1 }]);
    await expect(queryRows(INSERT_CHARGE_SQL, [owner.id, 2])).rejects.toMatchObject({
      code: "23503",
      constraint: "vendor_charges_account_generation_fk",
    });
  });
});
