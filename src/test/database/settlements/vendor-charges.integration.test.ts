import { describe, expect, it } from "vitest";
import { JsonObject } from "@/shared/kernel/wire";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fromBase64Url, fromPgBytea, toPgBytea } from "@/shared/kernel/bytes";
import { validateAccountBundle } from "@/keys/infrastructure/key-storage";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import { openVendorCharge, sealVendorCharge } from "@/settlements/infrastructure/charge-format";
import type { VendorChargeV1 } from "@/settlements/infrastructure/charge-format";
import type { VendorCharge } from "@/settlements/domain/charge";
import type { VendorChargeStatus } from "@/settlements/domain/charge";
import { forceLockContentionRace } from "@/test/db-race-barrier";
import { adminClient, isIntegrationTestReady } from "@/test/integration-setup";
import { authenticateAs, createE2eeActor, createTestUser, withPg } from "@/test/integration-helpers";

type Obj = Record<string, unknown>;

type Owner = { id: string; client: SupabaseClient; account: UnlockedAccount };

type Sealed = { id: string; ct: Uint8Array };

const DAY_FROM = "2024-05-01T03:00:00.000000Z";
const DAY_UNTIL = "2024-05-02T03:00:00.000000Z";

const INSERT_CHARGE_SQL =
  "insert into public.vendor_charges (id, user_id, account_generation, ct, status, created_at) values ($1, $2, $3, $4, 'pending', now())";

function minuteAt(minute: number): string {
  return new Date(Date.UTC(2024, 4, 1, 12, minute)).toISOString();
}

// Postgres orders uuid values bytewise, the same order as their lowercase text.
function idsDescending(ids: readonly string[]): string[] {
  return [...ids].sort().reverse();
}

function asRecord(value: unknown): Obj {
  return JsonObject.parse(value);
}

function asList(value: unknown): Obj[] {
  if (!Array.isArray(value)) throw new Error("expected a JSON array");
  return value.map(asRecord);
}

function stringOf(value: unknown): string {
  if (typeof value !== "string") throw new Error("expected a string");
  return value;
}

function nullableStringOf(value: unknown): string | null {
  return value === null ? null : stringOf(value);
}

function numberOf(value: unknown): number {
  if (typeof value !== "number") throw new Error("expected a number");
  return value;
}

function statusOf(value: unknown): VendorChargeStatus {
  if (value === "pending" || value === "received") return value;
  throw new Error(`unexpected wire status ${String(value)}`);
}

function itemAt<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`no item at index ${index}`);
  return item;
}

function databaseUrl(): string {
  const url = process.env.SUPABASE_DB_URL;
  if (!url) throw new Error("SUPABASE_DB_URL is not set; direct database access is required.");
  return url;
}

function serviceClient(): SupabaseClient {
  if (!adminClient) throw new Error("service client needs the integration environment");
  return adminClient;
}

async function callRpc(client: SupabaseClient, fn: string, args: Obj): Promise<unknown> {
  const { data, error } = await client.rpc(fn, args);
  if (error) throw new Error(`${fn} failed: ${error.message}`);
  return data;
}

async function callObject(client: SupabaseClient, fn: string, args: Obj): Promise<Obj> {
  return asRecord(await callRpc(client, fn, args));
}

async function outcomeOf(client: SupabaseClient, fn: string, args: Obj): Promise<string> {
  const { error } = await client.rpc(fn, args);
  return error ? error.message : "ok";
}

function rowsOf(sql: string, params: unknown[] = []): Promise<Obj[]> {
  return withPg(async (client) => (await client.query<Obj>(sql, params)).rows);
}

async function runSql(sql: string, params: unknown[]): Promise<void> {
  await withPg((client) => client.query(sql, params));
}

async function newOwner(): Promise<Owner> {
  const user = await createTestUser();
  const actor = await createE2eeActor(user);
  const account = await validateAccountBundle(fromBase64Url(actor.bundle().bundle));
  return { id: user.id, client: authenticateAs(user), account };
}

function sealCharge(owner: Owner, id: string, amountCents: number, description: string | null): Promise<Uint8Array> {
  const value: VendorChargeV1 = { v: 1, amountCents, description };
  return sealVendorCharge({ account: owner.account, id, value });
}

async function sealNewCharge(owner: Owner): Promise<Sealed> {
  const id = crypto.randomUUID();
  return { id, ct: await sealCharge(owner, id, 1200, "Almoço") };
}

function chargeArgs(id: string | null, wire: number | null = 1): Obj {
  return { p_charge_id: id, p_wire_version: wire };
}

function recordArgs(owner: Owner, charge: Sealed): Obj {
  return {
    p_charge_id: charge.id,
    p_account_generation: owner.account.generation,
    p_ct: toPgBytea(charge.ct),
  };
}

function getArgs(limit: number | null, cursor: Obj | null = null): Obj {
  return {
    p_before_created_at: cursor === null ? null : cursor.createdAt,
    p_before_id: cursor === null ? null : cursor.id,
    p_limit: limit,
    p_wire_version: 1,
  };
}

function todayArgs(
  limit: number | null,
  cursor: Obj | null = null,
  from: string | null = DAY_FROM,
  until: string | null = DAY_UNTIL,
): Obj {
  return {
    p_confirmed_from: from,
    p_confirmed_until: until,
    p_before_confirmed_at: cursor === null ? null : cursor.confirmedAt,
    p_before_id: cursor === null ? null : cursor.id,
    p_limit: limit,
  };
}

function getPage(owner: Owner, args: Obj): Promise<Obj> {
  return callObject(owner.client, "get_vendor_charges", args);
}

function todayPage(owner: Owner, args: Obj): Promise<Obj> {
  return callObject(owner.client, "get_vendor_charges_today", args);
}

function chargesOf(page: Obj): Obj[] {
  return asList(page.charges);
}

function cursorOf(page: Obj): Obj | null {
  return page.nextCursor === null ? null : asRecord(page.nextCursor);
}

function idsOf(rows: Obj[]): string[] {
  return rows.map((row) => stringOf(row.id));
}

async function recordCharge(owner: Owner, charge: Sealed): Promise<Obj> {
  return callObject(owner.client, "record_vendor_charge", recordArgs(owner, charge));
}

async function confirmCharge(owner: Owner, id: string): Promise<Obj> {
  return callObject(owner.client, "confirm_vendor_charge", chargeArgs(id));
}

async function cancelCharge(owner: Owner, id: string): Promise<void> {
  await callRpc(owner.client, "cancel_vendor_charge", chargeArgs(id));
}

async function pendingCharge(owner: Owner, createdAt: string): Promise<Sealed> {
  const charge = await sealNewCharge(owner);
  await recordCharge(owner, charge);
  await setCreatedAt(charge.id, createdAt);
  return charge;
}

async function receivedCharge(owner: Owner, confirmedAt: string): Promise<Sealed> {
  const charge = await sealNewCharge(owner);
  await recordCharge(owner, charge);
  await confirmCharge(owner, charge.id);
  await setConfirmedAt(charge.id, confirmedAt);
  return charge;
}

async function viewOf(row: Obj, account: UnlockedAccount): Promise<VendorCharge> {
  const id = stringOf(row.id);
  const opened = await openVendorCharge({
    account,
    id,
    generation: numberOf(row.generation),
    ct: fromPgBytea(stringOf(row.ct)),
  });
  return {
    id,
    userId: stringOf(row.userId),
    locked: false,
    amountCents: opened.amountCents,
    description: opened.description,
    status: statusOf(row.status),
    createdAt: stringOf(row.createdAt),
    confirmedAt: nullableStringOf(row.confirmedAt),
  };
}

function setCreatedAt(id: string, at: string): Promise<void> {
  return runSql("update public.vendor_charges set created_at = $2 where id = $1", [id, at]);
}

function setConfirmedAt(id: string, at: string): Promise<void> {
  return runSql("update public.vendor_charges set confirmed_at = $2 where id = $1", [id, at]);
}

async function storedCharge(id: string): Promise<Obj> {
  return itemAt(
    await rowsOf(
      "select user_id, account_generation, status, ct::text as ct, created_at, confirmed_at from public.vendor_charges where id = $1",
      [id],
    ),
    0,
  );
}

function chargeRowsOf(userId: string): Promise<Obj[]> {
  return rowsOf("select id from public.vendor_charges where user_id = $1", [userId]);
}

async function insertFailure(params: unknown[]): Promise<{ code: unknown; constraint: unknown }> {
  try {
    await runSql(INSERT_CHARGE_SQL, params);
  } catch (error) {
    const failure = asRecord(error);
    return { code: failure.code, constraint: failure.constraint };
  }
  throw new Error("direct insert unexpectedly succeeded");
}

describe.skipIf(!isIntegrationTestReady)("vendor charges sealed RPCs", () => {
  describe("record_vendor_charge", () => {
    it("stores the sealed payload and returns the pending row", async () => {
      const owner = await newOwner();
      const charge = await sealNewCharge(owner);
      const row = await recordCharge(owner, charge);

      expect(await viewOf(row, owner.account)).toMatchObject({
        id: charge.id,
        userId: owner.id,
        amountCents: 1200,
        description: "Almoço",
        status: "pending",
        confirmedAt: null,
      });
      const stored = await storedCharge(charge.id);
      expect(stored).toMatchObject({
        user_id: owner.id,
        account_generation: owner.account.generation,
        status: "pending",
      });
      expect(fromPgBytea(stringOf(stored.ct))).toEqual(charge.ct);
    });

    it("replays an exact retry with the stored row", async () => {
      const owner = await newOwner();
      const charge = await sealNewCharge(owner);
      const first = await recordCharge(owner, charge);
      const second = await recordCharge(owner, charge);

      expect(second).toEqual(first);
      expect(await chargeRowsOf(owner.id)).toHaveLength(1);
    });

    it("returns the received row when the same charge is retried after confirmation", async () => {
      const owner = await newOwner();
      const charge = await sealNewCharge(owner);
      await recordCharge(owner, charge);
      const confirmed = await confirmCharge(owner, charge.id);

      const retry = await recordCharge(owner, charge);
      expect(retry).toEqual(confirmed);
      expect(retry).toMatchObject({ id: charge.id, status: "received" });
    });

    it("refuses a reused id with a different payload or account generation", async () => {
      const owner = await newOwner();
      const charge = await sealNewCharge(owner);
      await recordCharge(owner, charge);
      const otherPayload = await sealCharge(owner, charge.id, 999, "Almoço");

      expect(
        await outcomeOf(owner.client, "record_vendor_charge", recordArgs(owner, { id: charge.id, ct: otherPayload })),
      ).toBe("invalid_argument");
      expect(
        await outcomeOf(owner.client, "record_vendor_charge", {
          ...recordArgs(owner, charge),
          p_account_generation: owner.account.generation + 1,
        }),
      ).toBe("invalid_argument");
      expect(await storedCharge(charge.id)).toMatchObject({ user_id: owner.id, status: "pending" });
    });

    it("refuses a reused id owned by another user", async () => {
      const owner = await newOwner();
      const intruder = await newOwner();
      const charge = await sealNewCharge(owner);
      await recordCharge(owner, charge);
      const forged = await sealCharge(intruder, charge.id, 1200, "Almoço");

      expect(
        await outcomeOf(intruder.client, "record_vendor_charge", recordArgs(intruder, { id: charge.id, ct: forged })),
      ).toBe("invalid_argument");
      expect(await storedCharge(charge.id)).toMatchObject({ user_id: owner.id, status: "pending" });
    });

    it("refuses a retry after cancellation with charge_cancelled", async () => {
      const owner = await newOwner();
      const charge = await sealNewCharge(owner);
      await recordCharge(owner, charge);
      await cancelCharge(owner, charge.id);

      expect(await outcomeOf(owner.client, "record_vendor_charge", recordArgs(owner, charge))).toBe(
        "charge_cancelled",
      );
    });

    it("refuses new charges under an unknown or superseded account generation", async () => {
      const owner = await newOwner();
      const charge = await sealNewCharge(owner);

      expect(
        await outcomeOf(owner.client, "record_vendor_charge", { ...recordArgs(owner, charge), p_account_generation: 99 }),
      ).toBe("stale_account_key");

      await runSql("update public.account_keys set superseded_at = now() where user_id = $1 and generation = $2", [
        owner.id,
        owner.account.generation,
      ]);
      expect(await outcomeOf(owner.client, "record_vendor_charge", recordArgs(owner, charge))).toBe(
        "stale_account_key",
      );
      expect(await chargeRowsOf(owner.id)).toEqual([]);
    });

    it("refuses malformed arguments without writing a row", async () => {
      const owner = await newOwner();
      const charge = await sealNewCharge(owner);
      const malformed: Obj[] = [
        { ...recordArgs(owner, charge), p_charge_id: null },
        { ...recordArgs(owner, charge), p_account_generation: 0 },
        { ...recordArgs(owner, charge), p_account_generation: null },
        { ...recordArgs(owner, charge), p_ct: null },
        recordArgs(owner, { id: charge.id, ct: new Uint8Array(28) }),
        recordArgs(owner, { id: charge.id, ct: new Uint8Array(1025) }),
      ];

      const outcomes = await Promise.all(
        malformed.map((args) => outcomeOf(owner.client, "record_vendor_charge", args)),
      );
      expect(outcomes).toEqual(malformed.map(() => "invalid_argument"));
      expect(await chargeRowsOf(owner.id)).toEqual([]);
    });

    it("accepts ciphertext at the 29 and 1024 byte bounds", async () => {
      // Synthetic bytes: the server bounds ciphertext length and never opens it.
      const owner = await newOwner();
      const small = crypto.getRandomValues(new Uint8Array(29));
      const large = crypto.getRandomValues(new Uint8Array(1024));

      const smallRow = await recordCharge(owner, { id: crypto.randomUUID(), ct: small });
      const largeRow = await recordCharge(owner, { id: crypto.randomUUID(), ct: large });

      expect(fromPgBytea(stringOf(smallRow.ct))).toEqual(small);
      expect(fromPgBytea(stringOf(largeRow.ct))).toEqual(large);
    });

    it("keeps one row when identical retries race", async () => {
      const owner = await newOwner();
      const charge = await sealNewCharge(owner);

      const [first, second] = await Promise.all([recordCharge(owner, charge), recordCharge(owner, charge)]);

      expect(second).toEqual(first);
      expect(await chargeRowsOf(owner.id)).toHaveLength(1);
    });
  });

  describe("confirm_vendor_charge and cancel_vendor_charge", () => {
    it("confirms a pending charge once and repeats the received row", async () => {
      const owner = await newOwner();
      const charge = await sealNewCharge(owner);
      await recordCharge(owner, charge);

      const first = await confirmCharge(owner, charge.id);
      expect(first).toMatchObject({ id: charge.id, status: "received" });
      expect(first.confirmedAt).not.toBeNull();
      expect(await confirmCharge(owner, charge.id)).toEqual(first);
    });

    it("refuses to confirm a cancelled charge", async () => {
      const owner = await newOwner();
      const charge = await sealNewCharge(owner);
      await recordCharge(owner, charge);
      await cancelCharge(owner, charge.id);

      expect(await outcomeOf(owner.client, "confirm_vendor_charge", chargeArgs(charge.id))).toBe("charge_cancelled");
      expect(await storedCharge(charge.id)).toMatchObject({ status: "cancelled" });
    });

    it("reports another user's charge as not_owner on confirm and not found on cancel", async () => {
      const owner = await newOwner();
      const intruder = await newOwner();
      const charge = await sealNewCharge(owner);
      await recordCharge(owner, charge);

      expect(await outcomeOf(intruder.client, "confirm_vendor_charge", chargeArgs(charge.id))).toBe("not_owner");
      expect(await outcomeOf(intruder.client, "cancel_vendor_charge", chargeArgs(charge.id))).toBe(
        "charge_not_found",
      );
      expect(await storedCharge(charge.id)).toMatchObject({ user_id: owner.id, status: "pending" });
    });

    it("reports unknown and null ids", async () => {
      const owner = await newOwner();
      const unknown = crypto.randomUUID();

      expect(await outcomeOf(owner.client, "confirm_vendor_charge", chargeArgs(unknown))).toBe("charge_not_found");
      expect(await outcomeOf(owner.client, "confirm_vendor_charge", chargeArgs(null))).toBe("invalid_argument");
      expect(await outcomeOf(owner.client, "cancel_vendor_charge", chargeArgs(unknown))).toBe("charge_not_found");
      expect(await outcomeOf(owner.client, "cancel_vendor_charge", chargeArgs(null))).toBe("charge_not_found");
    });

    it("refuses any wire version other than 1 and leaves the charge pending", async () => {
      const owner = await newOwner();
      const charge = await sealNewCharge(owner);
      await recordCharge(owner, charge);
      const wires: (number | null)[] = [0, 2, null];

      const outcomes = await Promise.all(
        wires.flatMap((wire) => [
          outcomeOf(owner.client, "confirm_vendor_charge", chargeArgs(charge.id, wire)),
          outcomeOf(owner.client, "cancel_vendor_charge", chargeArgs(charge.id, wire)),
        ]),
      );
      expect(outcomes).toEqual(wires.flatMap(() => ["unsupported_schema", "unsupported_schema"]));
      expect(await storedCharge(charge.id)).toMatchObject({ status: "pending" });
    });

    it("cancels a pending charge idempotently and keeps its ciphertext", async () => {
      const owner = await newOwner();
      const charge = await sealNewCharge(owner);
      await recordCharge(owner, charge);

      await cancelCharge(owner, charge.id);
      await cancelCharge(owner, charge.id);

      const stored = await storedCharge(charge.id);
      expect(stored).toMatchObject({ status: "cancelled" });
      expect(fromPgBytea(stringOf(stored.ct))).toEqual(charge.ct);
    });

    it("refuses to cancel a received charge", async () => {
      const owner = await newOwner();
      const charge = await sealNewCharge(owner);
      await recordCharge(owner, charge);
      await confirmCharge(owner, charge.id);

      expect(await outcomeOf(owner.client, "cancel_vendor_charge", chargeArgs(charge.id))).toBe(
        "charge_already_received",
      );
      expect(await storedCharge(charge.id)).toMatchObject({ status: "received" });
    });

    it("serializes a confirm racing a cancel on the same pending charge", async () => {
      const owner = await newOwner();
      const charge = await sealNewCharge(owner);
      await recordCharge(owner, charge);

      const { result, contention } = await forceLockContentionRace(
        databaseUrl(),
        {
          lockSql: "select id from public.vendor_charges where id = $1 for update",
          lockParams: [charge.id],
          queryContains: ["confirm_vendor_charge", "cancel_vendor_charge"],
          expectedRacers: 2,
        },
        () =>
          Promise.all([
            outcomeOf(owner.client, "confirm_vendor_charge", chargeArgs(charge.id)),
            outcomeOf(owner.client, "cancel_vendor_charge", chargeArgs(charge.id)),
          ]),
      );

      expect(contention.observed).toBe(true);
      const [confirm, cancel] = result;
      const status = stringOf((await storedCharge(charge.id)).status);
      expect([
        ["ok", "charge_already_received", "received"],
        ["charge_cancelled", "ok", "cancelled"],
      ]).toContainEqual([confirm, cancel, status]);
    });
  });

  describe("get_vendor_charges", () => {
    it("pages newest first with exact cursors and whole-account counts", async () => {
      const owner = await newOwner();
      const c0 = await pendingCharge(owner, minuteAt(0));
      const c1 = await pendingCharge(owner, minuteAt(1));
      const c2 = await pendingCharge(owner, minuteAt(2));
      const c3 = await pendingCharge(owner, minuteAt(3));
      const c4 = await pendingCharge(owner, minuteAt(4));
      const newestFirst = [c4, c3, c2, c1, c0].map((charge) => charge.id);

      const first = await getPage(owner, getArgs(2));
      expect(idsOf(chargesOf(first))).toEqual(newestFirst.slice(0, 2));
      expect(first).toMatchObject({ complete: false, total: 5, receivedCount: 0 });
      expect(Object.keys(itemAt(chargesOf(first), 0)).sort()).toEqual([
        "confirmedAt",
        "createdAt",
        "ct",
        "generation",
        "id",
        "status",
        "userId",
      ]);

      const second = await getPage(owner, getArgs(2, cursorOf(first)));
      expect(idsOf(chargesOf(second))).toEqual(newestFirst.slice(2, 4));
      expect(second.complete).toBe(false);

      const third = await getPage(owner, getArgs(2, cursorOf(second)));
      expect(idsOf(chargesOf(third))).toEqual(newestFirst.slice(4));
      expect(third).toMatchObject({ complete: true, nextCursor: null });
    });

    it("walks equal created_at values in id descending order", async () => {
      const owner = await newOwner();
      const a = await pendingCharge(owner, minuteAt(7));
      const b = await pendingCharge(owner, minuteAt(7));
      const c = await pendingCharge(owner, minuteAt(7));
      const expected = idsDescending([a.id, b.id, c.id]);

      const first = await getPage(owner, getArgs(2));
      expect(idsOf(chargesOf(first))).toEqual(expected.slice(0, 2));
      const second = await getPage(owner, getArgs(2, cursorOf(first)));
      expect(idsOf(chargesOf(second))).toEqual(expected.slice(2));
      expect(second.complete).toBe(true);
    });

    it("returns complete with a null cursor when the page is exactly full", async () => {
      const owner = await newOwner();
      await pendingCharge(owner, minuteAt(0));
      await pendingCharge(owner, minuteAt(1));

      const page = await getPage(owner, getArgs(2));
      expect(chargesOf(page)).toHaveLength(2);
      expect(page).toMatchObject({ complete: true, nextCursor: null });
    });

    it("returns an empty complete page for a user with no charges", async () => {
      const owner = await newOwner();
      const other = await newOwner();
      await pendingCharge(other, minuteAt(0));

      expect(await getPage(owner, getArgs(10))).toEqual({
        charges: [],
        nextCursor: null,
        complete: true,
        total: 0,
        receivedCount: 0,
      });
    });

    it("hides cancelled charges from rows, total and receivedCount", async () => {
      const owner = await newOwner();
      const c0 = await pendingCharge(owner, minuteAt(0));
      const c1 = await pendingCharge(owner, minuteAt(1));
      const c2 = await pendingCharge(owner, minuteAt(2));
      await confirmCharge(owner, c0.id);
      await cancelCharge(owner, c1.id);

      const page = await getPage(owner, getArgs(10));
      expect(idsOf(chargesOf(page))).toEqual([c2.id, c0.id]);
      expect(page).toMatchObject({ total: 2, receivedCount: 1 });
    });

    it("rejects half cursors and out-of-range limits, and accepts limit 100", async () => {
      const owner = await newOwner();
      await pendingCharge(owner, minuteAt(0));

      expect(
        await outcomeOf(owner.client, "get_vendor_charges", { ...getArgs(2), p_before_id: crypto.randomUUID() }),
      ).toBe("invalid_argument");
      expect(
        await outcomeOf(owner.client, "get_vendor_charges", { ...getArgs(2), p_before_created_at: minuteAt(3) }),
      ).toBe("invalid_argument");

      const limits: (number | null)[] = [0, 101, null];
      const outcomes = await Promise.all(
        limits.map((limit) => outcomeOf(owner.client, "get_vendor_charges", getArgs(limit))),
      );
      expect(outcomes).toEqual(limits.map(() => "invalid_argument"));
      expect(chargesOf(await getPage(owner, getArgs(100)))).toHaveLength(1);
    });

    it("refuses any wire version other than 1", async () => {
      const owner = await newOwner();
      const wires: (number | null)[] = [0, 2, null];

      const outcomes = await Promise.all(
        wires.map((wire) => outcomeOf(owner.client, "get_vendor_charges", { ...getArgs(10), p_wire_version: wire })),
      );
      expect(outcomes).toEqual(wires.map(() => "unsupported_schema"));
    });
  });

  describe("get_vendor_charges_today", () => {
    it("returns the half-open confirmed window newest first", async () => {
      const owner = await newOwner();
      await receivedCharge(owner, "2024-05-01T02:59:59.999000Z");
      const atFrom = await receivedCharge(owner, DAY_FROM);
      const justBeforeUntil = await receivedCharge(owner, "2024-05-02T02:59:59.999000Z");
      await receivedCharge(owner, DAY_UNTIL);

      const page = await todayPage(owner, todayArgs(10));
      expect(idsOf(chargesOf(page))).toEqual([justBeforeUntil.id, atFrom.id]);
      expect(page.complete).toBe(true);
    });

    it("accepts 23 and 25 hour local days and rejects spans outside them", async () => {
      const owner = await newOwner();
      const early = await receivedCharge(owner, "2024-05-01T04:00:00.000000Z");
      const late = await receivedCharge(owner, "2024-05-02T03:30:00.000000Z");

      const twentyThree = await todayPage(owner, todayArgs(10, null, DAY_FROM, "2024-05-02T02:00:00.000000Z"));
      expect(idsOf(chargesOf(twentyThree))).toEqual([early.id]);
      const twentyFive = await todayPage(owner, todayArgs(10, null, DAY_FROM, "2024-05-02T04:00:00.000000Z"));
      expect(idsOf(chargesOf(twentyFive))).toEqual([late.id, early.id]);

      expect(
        await outcomeOf(
          owner.client,
          "get_vendor_charges_today",
          todayArgs(10, null, DAY_FROM, "2024-05-02T01:59:59.999999Z"),
        ),
      ).toBe("invalid_argument");
      expect(
        await outcomeOf(
          owner.client,
          "get_vendor_charges_today",
          todayArgs(10, null, DAY_FROM, "2024-05-02T04:00:00.000001Z"),
        ),
      ).toBe("invalid_argument");
    });

    it("rejects missing window ends, half cursors and out-of-range limits", async () => {
      const owner = await newOwner();
      await receivedCharge(owner, DAY_FROM);
      const invalid: Obj[] = [
        todayArgs(10, null, null, DAY_UNTIL),
        todayArgs(10, null, DAY_FROM, null),
        { ...todayArgs(10), p_before_confirmed_at: DAY_FROM, p_before_id: null },
        { ...todayArgs(10), p_before_confirmed_at: null, p_before_id: crypto.randomUUID() },
        todayArgs(0),
        todayArgs(101),
        todayArgs(null),
      ];

      const outcomes = await Promise.all(
        invalid.map((args) => outcomeOf(owner.client, "get_vendor_charges_today", args)),
      );
      expect(outcomes).toEqual(invalid.map(() => "invalid_argument"));
      expect(chargesOf(await todayPage(owner, todayArgs(100)))).toHaveLength(1);
    });

    it("walks equal confirmed_at values in id descending order", async () => {
      const owner = await newOwner();
      const at = "2024-05-01T12:00:00.000000Z";
      const a = await receivedCharge(owner, at);
      const b = await receivedCharge(owner, at);
      const c = await receivedCharge(owner, at);
      const expected = idsDescending([a.id, b.id, c.id]);

      const first = await todayPage(owner, todayArgs(2));
      expect(idsOf(chargesOf(first))).toEqual(expected.slice(0, 2));
      const second = await todayPage(owner, todayArgs(2, cursorOf(first)));
      expect(idsOf(chargesOf(second))).toEqual(expected.slice(2));
      expect(second.complete).toBe(true);
    });
  });

  describe("schema, grants and deletion", () => {
    it("stores sealed columns and drops the clear amount and description", async () => {
      const rows = await rowsOf(
        "select column_name from information_schema.columns where table_schema = 'public' and table_name = 'vendor_charges'",
      );
      const columns = rows.map((row) => stringOf(row.column_name));

      expect(columns).toEqual(expect.arrayContaining(["ct", "account_generation"]));
      expect(columns).not.toContain("amount_cents");
      expect(columns).not.toContain("description");
    });

    it("keeps exactly the sealed constraints, all validated", async () => {
      const rows = await rowsOf(
        `select conname, convalidated from pg_constraint
         where conrelid = 'public.vendor_charges'::regclass
           and conname in (
             'vendor_charges_account_generation_fk',
             'vendor_charges_amount_cents_check',
             'vendor_charges_description_check',
             'vendor_charges_representation_valid',
             'vendor_charges_sealed_tuple_valid')
         order by conname`,
      );

      expect(rows).toEqual([
        { conname: "vendor_charges_account_generation_fk", convalidated: true },
        { conname: "vendor_charges_sealed_tuple_valid", convalidated: true },
      ]);
    });

    it("pins the five wire signatures and results", async () => {
      const rows = await rowsOf(
        `select p.proname as name,
                pg_get_function_identity_arguments(p.oid) as args,
                pg_get_function_result(p.oid) as result
         from pg_proc p
         where p.pronamespace = 'public'::regnamespace
           and p.proname in (
             'record_vendor_charge', 'confirm_vendor_charge', 'cancel_vendor_charge',
             'get_vendor_charges', 'get_vendor_charges_today')
         order by p.proname`,
      );

      expect(rows).toEqual([
        { name: "cancel_vendor_charge", args: "p_charge_id uuid, p_wire_version smallint", result: "void" },
        { name: "confirm_vendor_charge", args: "p_charge_id uuid, p_wire_version smallint", result: "jsonb" },
        {
          name: "get_vendor_charges",
          args: "p_before_created_at timestamp with time zone, p_before_id uuid, p_limit integer, p_wire_version smallint",
          result: "jsonb",
        },
        {
          name: "get_vendor_charges_today",
          args: "p_confirmed_from timestamp with time zone, p_confirmed_until timestamp with time zone, p_before_confirmed_at timestamp with time zone, p_before_id uuid, p_limit integer",
          result: "jsonb",
        },
        {
          name: "record_vendor_charge",
          args: "p_charge_id uuid, p_account_generation integer, p_ct bytea",
          result: "jsonb",
        },
      ]);
    });

    it("grants the five RPCs to authenticated only and no grant on the row serializer", async () => {
      const rows = await rowsOf(
        `select p.proname as name,
                has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
                has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated,
                has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role
         from pg_proc p
         where p.pronamespace = 'public'::regnamespace
           and p.proname in (
             'record_vendor_charge', 'confirm_vendor_charge', 'cancel_vendor_charge',
             'get_vendor_charges', 'get_vendor_charges_today', 'sealed_vendor_charge_json')
         order by p.proname`,
      );

      expect(rows).toEqual([
        { name: "cancel_vendor_charge", anon: false, authenticated: true, service_role: false },
        { name: "confirm_vendor_charge", anon: false, authenticated: true, service_role: false },
        { name: "get_vendor_charges", anon: false, authenticated: true, service_role: false },
        { name: "get_vendor_charges_today", anon: false, authenticated: true, service_role: false },
        { name: "record_vendor_charge", anon: false, authenticated: true, service_role: false },
        { name: "sealed_vendor_charge_json", anon: false, authenticated: false, service_role: false },
      ]);
    });

    it("rejects a direct insert with a 28 byte ciphertext on the sealed tuple check", async () => {
      const owner = await newOwner();

      expect(
        await insertFailure([crypto.randomUUID(), owner.id, owner.account.generation, toPgBytea(new Uint8Array(28))]),
      ).toEqual({ code: "23514", constraint: "vendor_charges_sealed_tuple_valid" });
    });

    it("rejects a direct insert under a generation with no account key", async () => {
      const owner = await newOwner();

      expect(await insertFailure([crypto.randomUUID(), owner.id, 99, toPgBytea(new Uint8Array(29))])).toEqual({
        code: "23503",
        constraint: "vendor_charges_account_generation_fk",
      });
    });

    it("removes only the deleted user's charges when delete_account runs", async () => {
      const owner = await newOwner();
      const other = await newOwner();
      const kept = await pendingCharge(other, minuteAt(0));
      await pendingCharge(owner, minuteAt(0));

      await callRpc(serviceClient(), "delete_account", { p_user_id: owner.id });

      expect(await chargeRowsOf(owner.id)).toEqual([]);
      expect(idsOf(await chargeRowsOf(other.id))).toEqual([kept.id]);
    });

    it("cascades a deleted account key to its charges", async () => {
      const owner = await newOwner();
      await pendingCharge(owner, minuteAt(0));

      await runSql("delete from public.account_keys where user_id = $1 and generation = $2", [
        owner.id,
        owner.account.generation,
      ]);

      expect(await chargeRowsOf(owner.id)).toEqual([]);
    });
  });
});
