import "fake-indexeddb/auto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { ValidationResult } from "@/lib/expense-money";
import type { PixVaultV1 } from "@/lib/e2ee/pix-vault";
import { wipeKeystore } from "@/lib/e2ee/keystore";
import { generatePixCopiaECola } from "@/lib/pix";
import { decodeGroupPix, decodeMyPix } from "@/lib/ledger/decode";
import { decodeLedgerBootstrap } from "@/lib/ledger/decode-group-overview";
import { exactKeys, fail, isRecord, ok, str, type Path } from "@/lib/ledger/decode-expense";
import { advanceAuthGeneration, rpc } from "@/lib/sync/client";
import { wipeLedgerCache } from "@/lib/sync/ledger-cache";
import { refreshLedgerProjection } from "@/lib/sync/encrypted-ledger-refresh";
import {
  completeKeyedOnboarding,
  generatePixCode,
  generateSelfPixCode,
  publishGroupPix,
  readGroupPix,
  readMyPix,
  saveMyPix,
} from "@/lib/sync/encrypted-pix";
import { LedgerError } from "@/lib/sync/errors";
import { PixRequestError } from "@/lib/sync/pix";
import { useAppStore } from "@/stores/app-store";
import { useKeyStore } from "@/stores/key-store";
import type { E2eeActor } from "@/test/e2ee-actor";
import { createKeyedGroup, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { enterBrowserAs } from "@/test/e2ee-browser";
import {
  authenticateAs,
  createE2eeActor,
  createTestUser,
  createTestUsers,
  expectRpcError,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { Database } from "@/types/database";
import type { WireIssue } from "@/types/ledger";

type BrowserRpc = SupabaseClient<Database>["rpc"];
const browser = vi.hoisted((): { client: SupabaseClient<Database> | null } => ({ client: null }));

vi.mock("@supabase/ssr", () => ({
  createBrowserClient: () => ({
    rpc: (...args: Parameters<BrowserRpc>) => {
      if (browser.client === null) throw new Error("the browser has no session");
      return browser.client.rpc(...args);
    },
  }),
}));

const RANDOM_KEY = "0f1e2d3c-4b5a-6978-8976-a5b4c3d2e1f0";
const OTHER_KEY = "8a7b6c5d-4e3f-2918-8976-a5b4c3d2e1f0";
const PIX: PixVaultV1 = { v: 1, type: "random", key: RANDOM_KEY };
const OTHER_PIX: PixVaultV1 = { v: 1, type: "random", key: OTHER_KEY };
const READY_PIX = { kind: "ready", pix: PIX, hint: "0f1e2d3c...e1f0" } as const;
const BLOB = (bytes: number) => `\\x${"ab".repeat(bytes)}`;

function decodeOnboardingKind(raw: unknown, path: Path = []): ValidationResult<{ kind: string }, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, ["kind"] as const, path);
  if (!keys.ok) return keys;
  const kind = str(raw.kind, [...path, "kind"]);
  if (!kind.ok) return kind;
  return kind.value === "completed" || kind.value === "already_completed" ? ok({ kind: kind.value }) : fail(path);
}

function decodedKind(raw: unknown): { kind: string } {
  const decoded = decodeOnboardingKind(raw);
  if (!decoded.ok) throw new Error("keyed onboarding returned an unexpected wire shape");
  return decoded.value;
}

// The generated types refuse null for a bytea argument; the server must still refuse it.
function rawRpc(client: SupabaseClient, fn: string, args: Record<string, unknown>) {
  return client.rpc(fn, args);
}

async function rawRpcError(client: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<string> {
  return expectRpcError(rawRpc(client, fn, args));
}

function wireKeys(value: unknown): string[] {
  return typeof value === "object" && value !== null ? Object.keys(value) : [];
}

function anonClient(): SupabaseClient<Database> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("the anon client needs the Supabase URL and anon key");
  return createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function signIn(actor: E2eeActor): Promise<void> {
  advanceAuthGeneration();
  browser.client = actor.client;
  await enterBrowserAs(actor);
}

async function signInWithoutKeys(actor: E2eeActor): Promise<void> {
  advanceAuthGeneration();
  browser.client = actor.client;
  useAppStore.getState().reset();
  useKeyStore.getState().reset();
  await Promise.all([wipeKeystore(), wipeLedgerCache()]);
  const { me, groups } = await rpc("bootstrap_ledger", {}, decodeLedgerBootstrap);
  useAppStore.setState({ me });
  useAppStore.getState().applyLedgerMetadata(groups);
}

async function storedOwnPix(userId: string): Promise<string | null> {
  const rows = await withPg((db) =>
    db.query<{ pix_hex: string | null }>("select encode(pix_ct, 'hex') as pix_hex from public.users where id = $1", [userId]));
  const hex = rows.rows[0]?.pix_hex ?? null;
  return hex === null ? null : `\\x${hex}`;
}

async function sharedPixCount(userId: string): Promise<number> {
  const rows = await withPg((db) =>
    db.query<{ count: string }>("select count(*)::text as count from public.group_member_pix where user_id = $1", [userId]));
  return Number(rows.rows[0]?.count ?? "0");
}

describe.skipIf(!isIntegrationTestReady)("pix vault", () => {
  it("stores the own ciphertext and reads it back through the actor", async () => {
    const [ana] = await createTestUsers(1);
    const actor = await createE2eeActor(ana);
    await signIn(actor);

    expect(await readMyPix()).toEqual({ kind: "missing" });
    await saveMyPix(PIX);

    const stored = await storedOwnPix(ana.id);
    expect(stored).toMatch(/^\\x[0-9a-f]+$/);
    const mine = await actor.client.rpc("get_my_pix");
    expect(mine.error).toBeNull();
    expect(wireKeys(mine.data)).toEqual(["ct"]);
    expect(decodeMyPix(mine.data).ok).toBe(true);

    expect(await readMyPix()).toEqual(READY_PIX);
    expect(JSON.stringify(useAppStore.getState())).not.toContain(RANDOM_KEY);
  });

  it("publishes a group-epoch ciphertext another accepted member opens", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);

    await signIn(anaActor);
    await saveMyPix(PIX);

    await signIn(brunoActor);
    const shared = await brunoActor.client.rpc("get_group_pix", { p_group_id: groupId, p_user_id: ana.id });
    expect(shared.error).toBeNull();
    expect(wireKeys(shared.data)).toEqual(["ct", "epoch"]);
    expect(decodeGroupPix(shared.data).ok).toBe(true);

    expect(await readGroupPix(groupId, ana.id)).toEqual(READY_PIX);
    expect(JSON.stringify(useAppStore.getState())).not.toContain(RANDOM_KEY);
  });

  it("re-shares the saved key to every accepted group after the save", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const weekend = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const trip = await createKeyedGroup({ owner: carla, accepted: [ana] });
    const anaActor = await createE2eeActor(ana);
    const brunoActor = await createE2eeActor(bruno);

    await signIn(anaActor);
    await saveMyPix(PIX);

    await signIn(brunoActor);
    expect(await readGroupPix(weekend, ana.id)).toEqual(READY_PIX);
    await signIn(anaActor);
    expect(await readGroupPix(trip, ana.id)).toEqual(READY_PIX);
  });

  it("drops every sharing row when the own ciphertext changes, and keeps them when it does not", async () => {
    const [ana, bruno] = await createTestUsers(2);
    await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const anaActor = await createE2eeActor(ana);

    await signIn(anaActor);
    await saveMyPix(PIX);
    expect(await sharedPixCount(ana.id)).toBe(1);

    const unchanged = await storedOwnPix(ana.id);
    if (unchanged === null) throw new Error("the own ciphertext was not stored");
    expect((await anaActor.client.rpc("put_my_pix", { p_ct: unchanged })).error).toBeNull();
    expect(await sharedPixCount(ana.id)).toBe(1);

    expect((await anaActor.client.rpc("put_my_pix", { p_ct: BLOB(200) })).error).toBeNull();
    expect(await sharedPixCount(ana.id)).toBe(0);
    await signIn(anaActor);
    expect(await readMyPix()).toEqual({ kind: "invalid" });
  });

  it("reads a rotated post as unavailable until the payee reseals at the new epoch", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);

    await signIn(anaActor);
    await saveMyPix(PIX);
    expect(await anaActor.rotate(groupId)).toBe(2);

    await signIn(brunoActor);
    expect(await readGroupPix(groupId, ana.id)).toEqual({ kind: "missing" });

    await signIn(anaActor);
    await publishGroupPix(groupId, PIX);
    await signIn(brunoActor);
    expect(await readGroupPix(groupId, ana.id)).toEqual(READY_PIX);
  });

  it("denies anonymous callers every vault RPC", async () => {
    const [ana] = await createTestUsers(1);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const anon = anonClient();

    expect(await rawRpcError(anon, "put_my_pix", { p_ct: BLOB(100) })).toMatch(/permission denied for function put_my_pix/);
    expect(await rawRpcError(anon, "get_my_pix", {})).toMatch(/permission denied for function get_my_pix/);
    expect(await rawRpcError(anon, "put_group_pix", { p_group_id: groupId, p_epoch: 1, p_ct: BLOB(100) }))
      .toMatch(/permission denied for function put_group_pix/);
    expect(await rawRpcError(anon, "get_group_pix", { p_group_id: groupId, p_user_id: ana.id }))
      .toMatch(/permission denied for function get_group_pix/);
    expect(await rawRpcError(anon, "complete_keyed_onboarding", { p_handle: "sem_chave", p_name: "Anon", p_pix_ct: BLOB(100) }))
      .toMatch(/permission denied for function complete_keyed_onboarding/);
  });

  it("denies outsiders, invited members, unaccepted payees and unknown groups", async () => {
    const [ana, bruno, carla, dora] = await createTestUsers(4);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno], invited: [dora] });

    expect(await rawRpcError(authenticateAs(carla), "get_group_pix", { p_group_id: groupId, p_user_id: ana.id }))
      .toBe("not_a_member");
    expect(await rawRpcError(authenticateAs(carla), "put_group_pix", { p_group_id: groupId, p_epoch: 1, p_ct: BLOB(100) }))
      .toBe("not_a_member");
    expect(await rawRpcError(authenticateAs(dora), "get_group_pix", { p_group_id: groupId, p_user_id: ana.id }))
      .toBe("not_a_member");
    expect(await rawRpcError(authenticateAs(bruno), "get_group_pix", { p_group_id: groupId, p_user_id: dora.id }))
      .toBe("user_not_found");
    expect(await rawRpcError(authenticateAs(bruno), "get_group_pix", { p_group_id: crypto.randomUUID(), p_user_id: ana.id }))
      .toBe("group_not_found");
    expect(await rawRpcError(authenticateAs(ana), "put_group_pix", { p_group_id: crypto.randomUUID(), p_epoch: 1, p_ct: BLOB(100) }))
      .toBe("group_not_found");
  });

  it("refuses a blocked pair even between accepted members", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);

    await signIn(anaActor);
    await saveMyPix(PIX);
    await withPg((db) =>
      db.query("insert into public.user_blocks (blocker_id, blocked_id) values ($1, $2)", [bruno.id, ana.id]));

    await signIn(brunoActor);
    expect(await rawRpcError(brunoActor.client, "get_group_pix", { p_group_id: groupId, p_user_id: ana.id }))
      .toBe("member_excluded");
  });

  it("enforces the ciphertext bounds, the epoch and the table foreign keys", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const client = authenticateAs(ana);

    expect(await rawRpcError(client, "put_my_pix", { p_ct: BLOB(0) })).toBe("invalid_argument");
    expect(await rawRpcError(client, "put_my_pix", { p_ct: BLOB(1025) })).toBe("invalid_argument");
    expect(await rawRpcError(client, "put_group_pix", { p_group_id: groupId, p_epoch: 0, p_ct: BLOB(100) }))
      .toBe("invalid_argument");
    expect(await rawRpcError(client, "put_group_pix", { p_group_id: groupId, p_epoch: 2, p_ct: BLOB(100) }))
      .toBe("stale_epoch");
    expect(await rawRpcError(client, "put_group_pix", { p_group_id: groupId, p_epoch: 1, p_ct: BLOB(1025) }))
      .toBe("invalid_argument");
    await expect(client.rpc("put_group_pix", { p_group_id: groupId, p_epoch: 1, p_ct: BLOB(100) }))
      .resolves.toMatchObject({ data: null });

    await expect(withPg((db) =>
      db.query("insert into public.group_member_pix (group_id, user_id, epoch, ct) values ($1, $2, 99, $3)",
        [groupId, bruno.id, Buffer.from("ab")]))).rejects.toMatchObject({ code: "23503" });
  });

  it("refuses a group publish while a rotation is pending", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });

    await withPg((db) =>
      db.query("update public.groups set rotation_required_at = now() where id = $1", [groupId]));
    expect(await rawRpcError(authenticateAs(ana), "put_group_pix", { p_group_id: groupId, p_epoch: 1, p_ct: BLOB(100) }))
      .toBe("epoch_rotation_required");
  });

  it("rate limits own vault reads per caller", async () => {
    const [ana] = await createTestUsers(1);
    const client = authenticateAs(ana);

    for (let attempt = 0; attempt < 60; attempt += 1) {
      expect((await client.rpc("get_my_pix")).error).toBeNull();
    }
    expect(await rawRpcError(client, "get_my_pix", {})).toBe("pix_rate_limited");
  });

  it("completes keyed onboarding with the own ciphertext and never clears a saved key on skip", async () => {
    const fresh = await createTestUser({ handle: "chaveada", onboarded: false });
    const skipping = await createTestUser({ handle: "sem_chave", onboarded: false });
    const clashing = await createTestUser({ handle: "quem_quer", onboarded: false });
    const owner = await createTestUser({ handle: "dono_do_handle" });

    const first = await authenticateAs(fresh).rpc("complete_keyed_onboarding", {
      p_handle: "chaveada", p_name: "Chaveada", p_pix_ct: BLOB(120),
    });
    expect(first.error).toBeNull();
    expect(decodedKind(first.data)).toEqual({ kind: "completed" });
    expect(await storedOwnPix(fresh.id)).toBe(BLOB(120));
    const repeated = await rawRpc(authenticateAs(fresh), "complete_keyed_onboarding", {
      p_handle: "outra", p_name: "Chaveada", p_pix_ct: BLOB(120),
    });
    expect(repeated.error).toBeNull();
    expect(decodedKind(repeated.data)).toEqual({ kind: "already_completed" });
    expect(await rawRpcError(authenticateAs(fresh), "complete_keyed_onboarding", {
      p_handle: "chaveada2", p_name: "Chaveada", p_pix_ct: BLOB(1025),
    })).toBe("invalid_argument");
    expect(await rawRpcError(authenticateAs(clashing), "complete_keyed_onboarding", {
      p_handle: owner.handle, p_name: "Chaveada", p_pix_ct: BLOB(120),
    })).toBe("handle_taken");
    const settled = await rawRpc(authenticateAs(owner), "complete_keyed_onboarding", {
      p_handle: "chaveada3", p_name: "Chaveada", p_pix_ct: BLOB(120),
    });
    expect(settled.error).toBeNull();
    expect(decodedKind(settled.data)).toEqual({ kind: "already_completed" });

    await withPg((db) =>
      db.query("update public.users set pix_ct = $1::bytea where id = $2", [Buffer.from("cd".repeat(40), "hex"), skipping.id]));
    const skipped = await rawRpc(authenticateAs(skipping), "complete_keyed_onboarding", {
      p_handle: "sem_chave", p_name: "Sem Chave", p_pix_ct: null,
    });
    expect(skipped.error).toBeNull();
    expect(decodedKind(skipped.data)).toEqual({ kind: "completed" });
    expect(await storedOwnPix(skipping.id)).toBe(`\\x${"cd".repeat(40)}`);
  });

  it("publishes only the caller's own row to the group", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const anaActor = await createE2eeActor(ana);
    const brunoActor = await createE2eeActor(bruno);

    await signIn(brunoActor);
    await publishGroupPix(groupId, OTHER_PIX);

    await signIn(anaActor);
    expect(await readGroupPix(groupId, bruno.id))
      .toEqual({ kind: "ready", pix: OTHER_PIX, hint: "8a7b6c5d...e1f0" });

    const rows = await withPg((db) =>
      db.query<{ user_id: string }>("select user_id from public.group_member_pix where group_id = $1", [groupId]));
    expect(rows.rows.map(({ user_id }) => user_id)).toEqual([bruno.id]);
  });
});

async function payableEdgeFixture(): Promise<{
  groupId: string;
  ana: TestUser;
  bruno: TestUser;
  anaActor: E2eeActor;
  brunoActor: E2eeActor;
}> {
  const [ana, bruno] = await createTestUsers(2);
  const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
  const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
  await anaActor.createExpense(lunchExpense(groupId, [ana.id, bruno.id]));
  await signIn(anaActor);
  await saveMyPix(PIX);
  await signIn(brunoActor);
  await refreshLedgerProjection(groupId);
  return { groupId, ana, bruno, anaActor, brunoActor };
}

describe.skipIf(!isIntegrationTestReady)("local pix generation", () => {
  it("generates the creditor's copia e cola locally across an open payable edge", async () => {
    const { groupId, ana } = await payableEdgeFixture();

    const state = useAppStore.getState();
    expect(state.ledgerRead[groupId]).toMatchObject({ kind: "ready" });
    const payeeName = state.groups[groupId]?.members.find((member) => member.userId === ana.id)?.user.name;
    if (payeeName === undefined) throw new Error("the creditor is not in the debtor's projection");

    const code = await generatePixCode({ groupId, recipientUserId: ana.id, amountCents: 800 });
    expect(code).toBe(
      generatePixCopiaECola({ pixKey: RANDOM_KEY, merchantName: payeeName, merchantCity: "SAO PAULO", amountCents: 800 }),
    );
    expect(JSON.stringify(useAppStore.getState())).not.toContain(RANDOM_KEY);
  });

  it("refuses an over-edge amount, a dissolved edge and the creditor direction", async () => {
    const { groupId, ana, bruno, anaActor, brunoActor } = await payableEdgeFixture();

    const refusal = await generatePixCode({ groupId, recipientUserId: ana.id, amountCents: 801 })
      .catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(PixRequestError);
    expect(refusal).toMatchObject({ status: 403, message: "Acesso negado" });

    await brunoActor.recordSettlement({
      groupId,
      settlementId: crypto.randomUUID(),
      operationId: crypto.randomUUID(),
      fromKind: "user",
      fromId: bruno.id,
      toUserId: ana.id,
      amountCents: 800,
      allowOverpay: false,
    });
    await refreshLedgerProjection(groupId);
    await expect(generatePixCode({ groupId, recipientUserId: ana.id, amountCents: 1 }))
      .rejects.toMatchObject({ status: 403 });

    await signIn(anaActor);
    await refreshLedgerProjection(groupId);
    await expect(generatePixCode({ groupId, recipientUserId: bruno.id, amountCents: 100 }))
      .rejects.toMatchObject({ status: 403 });
  });

  it("maps a missing payee key and a missing own key to their PT-BR refusals", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    await anaActor.createExpense(lunchExpense(groupId, [ana.id, bruno.id]));

    await signIn(brunoActor);
    await refreshLedgerProjection(groupId);
    await expect(generatePixCode({ groupId, recipientUserId: ana.id, amountCents: 800 }))
      .rejects.toMatchObject({ status: 404, message: "Destinatário sem chave Pix configurada" });
    await expect(generateSelfPixCode({ amountCents: 500 }))
      .rejects.toMatchObject({ status: 404, message: "Voce nao tem chave Pix configurada" });
  });

  it("reports a locked group instead of a payable guess", async () => {
    const { groupId, ana, brunoActor } = await payableEdgeFixture();

    await signInWithoutKeys(brunoActor);
    await refreshLedgerProjection(groupId);
    expect(useAppStore.getState().ledgerRead[groupId]).toMatchObject({ kind: "locked" });
    const failure = await generatePixCode({ groupId, recipientUserId: ana.id, amountCents: 800 })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(LedgerError);
    expect(failure).toMatchObject({ code: "group_locked", message: "As chaves deste grupo ainda não chegaram." });
  });

  it("returns nothing when the generation is aborted mid-flight", async () => {
    const { groupId, ana } = await payableEdgeFixture();

    const controller = new AbortController();
    const pending = generatePixCode({ groupId, recipientUserId: ana.id, amountCents: 800, signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(JSON.stringify(useAppStore.getState())).not.toContain(RANDOM_KEY);
  });

  it("charges through the own key without any edge", async () => {
    const [bruno] = await createTestUsers(1);
    const brunoActor = await createE2eeActor(bruno);

    await signIn(brunoActor);
    await saveMyPix(OTHER_PIX);

    const name = useAppStore.getState().me?.name;
    if (name === undefined) throw new Error("the browser has no profile");
    await expect(generateSelfPixCode({ amountCents: 500 })).resolves.toBe(
      generatePixCopiaECola({ pixKey: OTHER_KEY, merchantName: name, merchantCity: "SAO PAULO", amountCents: 500 }),
    );
  });

  it("refuses an unsigned browser and a blocked pair without a code", async () => {
    const { groupId, ana, bruno, brunoActor } = await payableEdgeFixture();

    useAppStore.getState().reset();
    await expect(generateSelfPixCode({ amountCents: 500 }))
      .rejects.toMatchObject({ status: 401, message: "Não autenticado" });

    await signIn(brunoActor);
    await refreshLedgerProjection(groupId);
    await withPg((db) =>
      db.query("insert into public.user_blocks (blocker_id, blocked_id) values ($1, $2)", [bruno.id, ana.id]));
    await expect(generatePixCode({ groupId, recipientUserId: ana.id, amountCents: 800 }))
      .rejects.toMatchObject({ code: "member_excluded" });
  });

  it("completes keyed onboarding with a sealed key and never clears it on a later skip", async () => {
    const fresh = await createTestUser({ handle: "guarda_chave", onboarded: false });
    const actor = await createE2eeActor(fresh);

    await signIn(actor);
    await expect(completeKeyedOnboarding({ handle: "Guarda_Chave", name: "Chaveada", pix: PIX }))
      .resolves.toEqual({ kind: "completed" });

    expect(await storedOwnPix(fresh.id)).toMatch(/^\\x[0-9a-f]+$/);
    expect(await readMyPix()).toEqual(READY_PIX);
    expect(JSON.stringify(useAppStore.getState())).not.toContain(RANDOM_KEY);

    await expect(completeKeyedOnboarding({ handle: "outra", name: "Chaveada", pix: null }))
      .resolves.toEqual({ kind: "completed" });
    expect(await readMyPix()).toEqual(READY_PIX);
  });
});
