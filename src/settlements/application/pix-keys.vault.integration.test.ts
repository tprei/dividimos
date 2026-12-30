import "fake-indexeddb/auto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { PixVaultV1 } from "../domain/pix-key";
import { wipeKeystore } from "@/keys/infrastructure/key-database";
import { generatePixCopiaECola } from "@/settlements/domain/pix-code";
import { decodeOnboardingAck } from "@/account/infrastructure/onboarding-wire";
import { decodeGroupPix, decodeMyPix } from "@/settlements/infrastructure/pix-key-wire";
import { JsonObject } from "@/shared/kernel/wire";
import { wipeLedgerCache } from "@/ledger/infrastructure/ledger-cache";
import { readGroup } from "@/groups/application/read-group";
import { openLedgerBootstrap } from "@/groups/application/open-group-metadata";
import {
  generateSelfPixCode,
  openPixCode,
  type OwnPixSeal,
  publishGroupPix,
  loadGroupPix,
  loadMyPix,
  loadMyPixCopies,
  saveMyPix,
  PixRequestError,
} from "@/settlements/application/pix-keys";
import { completeOnboarding } from "@/account/application/finish-onboarding";
import { readSealedBootstrap } from "@/groups/infrastructure/group-rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { refreshOwnPix, saveVaultProfilePix } from "@/settlements/application/keep-pix-shared";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import { dispatchInOrder, forceLockContentionRace } from "@/test/db-race-barrier";
import type { E2eeActor } from "@/test/e2ee-actor";
import { createKeyedGroup, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { browserSession, enterBrowserAs } from "@/test/e2ee-browser";
import {
  authenticateAs,
  createE2eeActor,
  createTestUser,
  createTestUsers,
  expectRpcError,
  registerTestKeys,
  requireGroupRotation,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { Database } from "@/shared/backend/database";
import { startNewSession } from "@/shared/backend/session";

type BrowserRpc = SupabaseClient<Database>["rpc"];
const browser = vi.hoisted((): { client: SupabaseClient<Database> | null } => ({ client: null }));

vi.mock("@supabase/ssr", () => ({
  createBrowserClient: () => ({
    rpc: (...args: Parameters<BrowserRpc>) => {
      if (browser.client === null) throw new Error("the browser has no session");
      return browser.client.rpc(...args);
    },
    get auth() {
      if (browser.client === null) throw new Error("the browser has no session");
      return browser.client.auth;
    },
  }),
}));

vi.mock("server-only", () => ({}));

const RANDOM_KEY = "0f1e2d3c-4b5a-6978-8976-a5b4c3d2e1f0";
const OTHER_KEY = "8a7b6c5d-4e3f-2918-8976-a5b4c3d2e1f0";
const PIX: PixVaultV1 = { v: 1, type: "random", key: RANDOM_KEY };
const OTHER_PIX: PixVaultV1 = { v: 1, type: "random", key: OTHER_KEY };
const READY_PIX = { kind: "ready", pix: PIX, hint: "0f1e2d3c...e1f0" } as const;
const BLOB = (bytes: number) => `\\x${"ab".repeat(bytes)}`;

function decodedKind(raw: unknown): { kind: string } {
  const decoded = decodeOnboardingAck(raw);
  if (!decoded.ok) throw new Error("keyed onboarding returned an unexpected wire shape");
  return decoded.value;
}

function rawRpc(client: SupabaseClient, fn: string, args: Record<string, unknown>) {
  return client.rpc(fn, args);
}

async function rawRpcError(client: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<string> {
  return expectRpcError(rawRpc(client, fn, args));
}

function wireKeys(value: unknown): string[] {
  if (Array.isArray(value)) return Object.keys(value);
  const parsed = JsonObject.safeParse(value);
  return parsed.success ? Object.keys(parsed.data) : [];
}

function anonClient(): SupabaseClient<Database> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("the anon client needs the Supabase URL and anon key");
  return createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function signIn(actor: E2eeActor): Promise<void> {
  startNewSession();
  browser.client = actor.client;
  await enterBrowserAs(actor);
}

async function signInWithoutKeys(actor: E2eeActor): Promise<void> {
  startNewSession();
  browser.client = actor.client;
  useAppStore.getState().reset();
  useKeyStore.getState().reset();
  useKeyStore.getState().setStatus("needs_unlock");
  await Promise.all([wipeKeystore(actor.userId), wipeLedgerCache()]);
  const { me, groups } = await openLedgerBootstrap(await readSealedBootstrap());
  useAppStore.setState({ me });
  useAppStore.getState().applyLedgerMetadata(groups);
}

async function storedOwnPix(userId: string): Promise<string | null> {
  const rows = await withPg((db) =>
    db.query<{ pix_hex: string | null }>("select encode(pix_ct, 'hex') as pix_hex from public.users where id = $1", [
      userId,
    ]),
  );
  const hex = rows.rows[0]?.pix_hex ?? null;
  return hex === null ? null : `\\x${hex}`;
}

async function savedOwnSeal(): Promise<OwnPixSeal> {
  const saved = await loadMyPix();
  if (saved.kind !== "ready") throw new Error("the own key is not saved");
  return { pix: saved.pix, ct: saved.ct };
}

async function payCode({ amountCents, ...payee }: Parameters<typeof openPixCode>[0] & { amountCents: number }) {
  return (await openPixCode(payee))(amountCents);
}

async function sharedPixCount(userId: string): Promise<number> {
  const rows = await withPg((db) =>
    db.query<{ count: string }>("select count(*)::text as count from public.group_member_pix where user_id = $1", [
      userId,
    ]),
  );
  return Number(rows.rows[0]?.count ?? "0");
}

async function storedCopies(userId: string): Promise<Map<string, { epoch: number; updated_at: string }>> {
  const { rows } = await withPg((db) =>
    db.query<{ group_id: string; epoch: number; updated_at: string }>(
      "select group_id, epoch, updated_at::text from public.group_member_pix where user_id = $1",
      [userId],
    ),
  );
  return new Map(rows.map(({ group_id, ...copy }) => [group_id, copy]));
}

describe.skipIf(!isIntegrationTestReady)("pix vault", () => {
  it("stores the own ciphertext and reads it back through the actor", async () => {
    const [ana] = await createTestUsers(1);
    const actor = await createE2eeActor(ana);
    await signIn(actor);

    expect(await loadMyPix()).toEqual({ kind: "missing" });
    await saveMyPix(PIX, null);

    const stored = await storedOwnPix(ana.id);
    expect(stored).toMatch(/^\\x[0-9a-f]+$/);
    const mine = await actor.client.rpc("get_my_pix");
    expect(mine.error).toBeNull();
    expect(wireKeys(mine.data)).toEqual(["ct"]);
    expect(decodeMyPix(mine.data).ok).toBe(true);

    expect(await loadMyPix()).toMatchObject(READY_PIX);
    expect(JSON.stringify(useAppStore.getState())).not.toContain(RANDOM_KEY);
  });

  it("publishes a group-epoch ciphertext another accepted member opens", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);

    await signIn(anaActor);
    await saveMyPix(PIX, null);
    await publishGroupPix(groupId, await savedOwnSeal());

    await signIn(brunoActor);
    const shared = await brunoActor.client.rpc("get_group_pix", { p_group_id: groupId, p_user_id: ana.id });
    expect(shared.error).toBeNull();
    expect(wireKeys(shared.data)).toEqual(["ct", "epoch"]);
    expect(decodeGroupPix(shared.data).ok).toBe(true);

    expect(await loadGroupPix(groupId, ana.id)).toEqual(READY_PIX);
    expect(JSON.stringify(useAppStore.getState())).not.toContain(RANDOM_KEY);
  });

  it("re-shares the saved key to every accepted group after the save", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const weekend = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const trip = await createKeyedGroup({ owner: carla, accepted: [ana] });
    const anaActor = await createE2eeActor(ana);
    const brunoActor = await createE2eeActor(bruno);

    await signIn(anaActor);
    await saveVaultProfilePix(ana.id, PIX);

    await signIn(brunoActor);
    expect(await loadGroupPix(weekend, ana.id)).toEqual(READY_PIX);
    await signIn(anaActor);
    expect(await loadGroupPix(trip, ana.id)).toEqual(READY_PIX);
  });

  it("lists the copies the caller's groups can use now, and no one else's", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const weekend = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const trip = await createKeyedGroup({ owner: bruno, accepted: [ana] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const listed = async () => [...(await loadMyPixCopies()).keys()].sort();
    await signIn(anaActor);
    expect(await listed()).toEqual([]);

    await saveVaultProfilePix(ana.id, PIX);
    expect(await listed()).toEqual([trip, weekend].sort());
    expect((await brunoActor.client.rpc("get_my_pix_copies")).data).toEqual([]);

    await requireGroupRotation(weekend);
    expect(await listed()).toEqual([trip]);
    await anaActor.rotate(weekend);
    expect(await listed()).toEqual([trip]);

    await saveMyPix(OTHER_PIX, (await savedOwnSeal()).ct);
    expect(await listed()).toEqual([]);
  });

  it("sends copies when the app opens again only to a group that lost its own and to one waiting for a new epoch", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const kept = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const lost = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const waiting = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const anaActor = await createE2eeActor(ana);
    await signIn(anaActor);
    await saveVaultProfilePix(ana.id, PIX);
    const before = await storedCopies(ana.id);
    await withPg((db) => db.query("delete from public.group_member_pix where group_id = $1", [lost]));
    await requireGroupRotation(waiting);

    await signIn(anaActor);
    // Renewing a group's key reads the account from the auth session.
    browser.client = await browserSession(ana);
    await refreshOwnPix();

    await vi.waitFor(
      async () => {
        const copies = await storedCopies(ana.id);
        expect([copies.get(lost)?.epoch, copies.get(waiting)?.epoch]).toEqual([1, 2]);
      },
      { timeout: 15_000, interval: 200 },
    );
    expect((await storedCopies(ana.id)).get(kept)).toEqual(before.get(kept));
  });

  it("drops every sharing row when the own ciphertext changes, and keeps them when it does not", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const anaActor = await createE2eeActor(ana);

    await signIn(anaActor);
    await saveMyPix(PIX, null);
    await publishGroupPix(groupId, await savedOwnSeal());
    expect(await sharedPixCount(ana.id)).toBe(1);

    const unchanged = await storedOwnPix(ana.id);
    if (unchanged === null) throw new Error("the own ciphertext was not stored");
    expect(
      (await anaActor.client.rpc("put_my_pix", { p_ct: unchanged, p_account_generation: await registerTestKeys(ana) }))
        .error,
    ).toBeNull();
    expect(await sharedPixCount(ana.id)).toBe(1);

    expect(
      (await anaActor.client.rpc("put_my_pix", { p_ct: BLOB(200), p_account_generation: await registerTestKeys(ana) }))
        .error,
    ).toBeNull();
    expect(await sharedPixCount(ana.id)).toBe(0);
    await signIn(anaActor);
    expect(await loadMyPix()).toEqual({ kind: "invalid", ct: new Uint8Array(200).fill(0xab) });
  });

  it("reads a rotated post as unavailable until the payee reseals at the new epoch", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);

    await signIn(anaActor);
    await saveMyPix(PIX, null);
    await requireGroupRotation(groupId);
    expect(await anaActor.rotate(groupId)).toBe(2);

    await signIn(brunoActor);
    expect(await loadGroupPix(groupId, ana.id)).toEqual({ kind: "missing" });

    await signIn(anaActor);
    await publishGroupPix(groupId, await savedOwnSeal());
    await signIn(brunoActor);
    expect(await loadGroupPix(groupId, ana.id)).toEqual(READY_PIX);
  });

  it("denies anonymous callers every vault RPC", async () => {
    const [ana] = await createTestUsers(1);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const anon = anonClient();

    expect(await rawRpcError(anon, "put_my_pix", { p_ct: BLOB(100), p_account_generation: 1 })).toMatch(
      /permission denied for function put_my_pix/,
    );
    expect(await rawRpcError(anon, "get_my_pix", {})).toMatch(/permission denied for function get_my_pix/);
    expect(await rawRpcError(anon, "get_my_pix_copies", {})).toMatch(
      /permission denied for function get_my_pix_copies/,
    );
    expect(
      await rawRpcError(anon, "put_group_pix", {
        p_group_id: groupId,
        p_epoch: 1,
        p_ct: BLOB(100),
        p_own_ct: BLOB(100),
      }),
    ).toMatch(/permission denied for function put_group_pix/);
    expect(await rawRpcError(anon, "get_group_pix", { p_group_id: groupId, p_user_id: ana.id })).toMatch(
      /permission denied for function get_group_pix/,
    );
    expect(
      await rawRpcError(anon, "complete_onboarding", { p_handle: "sem_chave", p_name: "Anon", p_pix_ct: BLOB(100) }),
    ).toMatch(/permission denied for function complete_onboarding/);
  });

  it("denies outsiders, invited members, unaccepted payees and unknown groups", async () => {
    const [ana, bruno, carla, dora] = await createTestUsers(4);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno], invited: [dora] });

    expect(await rawRpcError(authenticateAs(carla), "get_group_pix", { p_group_id: groupId, p_user_id: ana.id })).toBe(
      "not_a_member",
    );
    expect(
      await rawRpcError(authenticateAs(carla), "put_group_pix", {
        p_group_id: groupId,
        p_epoch: 1,
        p_ct: BLOB(100),
        p_own_ct: BLOB(100),
      }),
    ).toBe("not_a_member");
    expect(await rawRpcError(authenticateAs(dora), "get_group_pix", { p_group_id: groupId, p_user_id: ana.id })).toBe(
      "not_a_member",
    );
    expect(await rawRpcError(authenticateAs(bruno), "get_group_pix", { p_group_id: groupId, p_user_id: dora.id })).toBe(
      "user_not_found",
    );
    expect(
      await rawRpcError(authenticateAs(bruno), "get_group_pix", { p_group_id: crypto.randomUUID(), p_user_id: ana.id }),
    ).toBe("group_not_found");
    expect(
      await rawRpcError(authenticateAs(ana), "put_group_pix", {
        p_group_id: crypto.randomUUID(),
        p_epoch: 1,
        p_ct: BLOB(100),
        p_own_ct: BLOB(100),
      }),
    ).toBe("group_not_found");
  });

  it("refuses a blocked pair even between accepted members", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);

    await signIn(anaActor);
    await saveMyPix(PIX, null);
    await publishGroupPix(groupId, await savedOwnSeal());
    await withPg((db) =>
      db.query("insert into public.user_blocks (blocker_id, blocked_id) values ($1, $2)", [bruno.id, ana.id]),
    );

    await signIn(brunoActor);
    expect(await rawRpcError(brunoActor.client, "get_group_pix", { p_group_id: groupId, p_user_id: ana.id })).toBe(
      "member_excluded",
    );
  });

  it("enforces the ciphertext bounds, the epoch and the table foreign keys", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const client = authenticateAs(ana);
    const generation = await registerTestKeys(ana);

    expect(await rawRpcError(client, "put_my_pix", { p_ct: BLOB(0), p_account_generation: generation })).toBe(
      "invalid_argument",
    );
    expect(await rawRpcError(client, "put_my_pix", { p_ct: BLOB(1025), p_account_generation: generation })).toBe(
      "invalid_argument",
    );
    expect(await rawRpcError(client, "put_my_pix", { p_ct: BLOB(100), p_account_generation: 0 })).toBe(
      "invalid_argument",
    );
    expect(await rawRpcError(client, "put_my_pix", { p_ct: BLOB(100), p_account_generation: null })).toBe(
      "invalid_argument",
    );
    expect(
      await rawRpcError(client, "put_group_pix", {
        p_group_id: groupId,
        p_epoch: 0,
        p_ct: BLOB(100),
        p_own_ct: BLOB(100),
      }),
    ).toBe("invalid_argument");
    expect(
      await rawRpcError(client, "put_group_pix", {
        p_group_id: groupId,
        p_epoch: 2,
        p_ct: BLOB(100),
        p_own_ct: BLOB(100),
      }),
    ).toBe("stale_epoch");
    expect(
      await rawRpcError(client, "put_group_pix", {
        p_group_id: groupId,
        p_epoch: 1,
        p_ct: BLOB(1025),
        p_own_ct: BLOB(100),
      }),
    ).toBe("invalid_argument");
    expect((await client.rpc("put_my_pix", { p_ct: BLOB(100), p_account_generation: generation })).error).toBeNull();
    await expect(
      client.rpc("put_group_pix", { p_group_id: groupId, p_epoch: 1, p_ct: BLOB(100), p_own_ct: BLOB(100) }),
    ).resolves.toMatchObject({ data: null });

    await expect(
      withPg((db) =>
        db.query("insert into public.group_member_pix (group_id, user_id, epoch, ct) values ($1, $2, 99, $3)", [
          groupId,
          bruno.id,
          Buffer.from("ab"),
        ]),
      ),
    ).rejects.toMatchObject({ code: "23503" });
  });

  it("refuses an own save under a superseded generation and accepts the active one", async () => {
    const [ana] = await createTestUsers(1);
    const client = authenticateAs(ana);
    const stale = await registerTestKeys(ana);
    expect((await rawRpc(client, "put_my_pix", { p_ct: BLOB(100), p_account_generation: stale })).error).toBeNull();

    const rotated = await client.rpc("register_account_keys", {
      p_identity_public_key: BLOB(32),
      p_encryption_public_key: BLOB(32),
      p_device_label: "Navegador de teste",
    });
    expect(rotated.error).toBeNull();
    const active = await registerTestKeys(ana);
    expect(active).toBe(stale + 1);

    expect(await rawRpcError(client, "put_my_pix", { p_ct: BLOB(120), p_account_generation: stale })).toBe(
      "stale_account_key",
    );
    expect(await storedOwnPix(ana.id)).toBe(BLOB(100));

    expect((await rawRpc(client, "put_my_pix", { p_ct: BLOB(120), p_account_generation: active })).error).toBeNull();
    expect(await storedOwnPix(ana.id)).toBe(BLOB(120));
  });

  it("refuses a group publish while a rotation is pending", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });

    await withPg((db) => db.query("update public.groups set rotation_required_at = now() where id = $1", [groupId]));
    expect(
      await rawRpcError(authenticateAs(ana), "put_group_pix", {
        p_group_id: groupId,
        p_epoch: 1,
        p_ct: BLOB(100),
        p_own_ct: BLOB(100),
      }),
    ).toBe("epoch_rotation_required");
  });

  it("rate limits own vault reads per caller", async () => {
    const [ana] = await createTestUsers(1);
    const client = authenticateAs(ana);

    for (let attempt = 0; attempt < 60; attempt += 1) {
      expect((await client.rpc("get_my_pix")).error).toBeNull();
    }
    expect(await rawRpcError(client, "get_my_pix", {})).toBe("pix_rate_limited");
    expect(await rawRpcError(client, "get_my_pix_copies", {})).toBe("pix_rate_limited");
  });

  it("completes keyed onboarding with the own ciphertext and never clears a saved key on skip", async () => {
    const fresh = await createTestUser({ handle: "chaveada", onboarded: false });
    const skipping = await createTestUser({ handle: "sem_chave", onboarded: false });
    const clashing = await createTestUser({ handle: "quem_quer", onboarded: false });
    const owner = await createTestUser({ handle: "dono_do_handle" });

    const first = await authenticateAs(fresh).rpc("complete_onboarding", {
      p_handle: "chaveada",
      p_name: "Chaveada",
      p_pix_ct: BLOB(120),
    });
    expect(first.error).toBeNull();
    expect(decodedKind(first.data)).toEqual({ kind: "completed" });
    expect(await storedOwnPix(fresh.id)).toBe(BLOB(120));
    const repeated = await rawRpc(authenticateAs(fresh), "complete_onboarding", {
      p_handle: "outra",
      p_name: "Chaveada",
      p_pix_ct: BLOB(120),
    });
    expect(repeated.error).toBeNull();
    expect(decodedKind(repeated.data)).toEqual({ kind: "already_completed" });
    expect(
      await rawRpcError(authenticateAs(fresh), "complete_onboarding", {
        p_handle: "chaveada2",
        p_name: "Chaveada",
        p_pix_ct: BLOB(1025),
      }),
    ).toBe("invalid_argument");
    expect(
      await rawRpcError(authenticateAs(clashing), "complete_onboarding", {
        p_handle: owner.handle,
        p_name: "Chaveada",
        p_pix_ct: BLOB(120),
      }),
    ).toBe("handle_taken");
    const settled = await rawRpc(authenticateAs(owner), "complete_onboarding", {
      p_handle: "chaveada3",
      p_name: "Chaveada",
      p_pix_ct: BLOB(120),
    });
    expect(settled.error).toBeNull();
    expect(decodedKind(settled.data)).toEqual({ kind: "already_completed" });

    await withPg((db) =>
      db.query("update public.users set pix_ct = $1::bytea where id = $2", [
        Buffer.from("cd".repeat(40), "hex"),
        skipping.id,
      ]),
    );
    const skipped = await rawRpc(authenticateAs(skipping), "complete_onboarding", {
      p_handle: "sem_chave",
      p_name: "Sem Chave",
      p_pix_ct: null,
    });
    expect(skipped.error).toBeNull();
    expect(decodedKind(skipped.data)).toEqual({ kind: "completed" });
    expect(await storedOwnPix(skipping.id)).toBe(`\\x${"cd".repeat(40)}`);
  });

  it("returns handle_taken to the loser of concurrent onboarding for one handle", async () => {
    const [first, second] = await Promise.all([
      createTestUser({ onboarded: false }),
      createTestUser({ onboarded: false }),
    ]);
    const handle = `comum_${crypto.randomUUID().slice(0, 8)}`;
    const { result, contention } = await forceLockContentionRace(
      process.env.SUPABASE_DB_URL ?? "",
      {
        lockSql: "select id from public.users where id in ($1, $2) for update",
        lockParams: [first.id, second.id],
        queryContains: ["complete_onboarding"],
        expectedRacers: 2,
      },
      () =>
        Promise.all([
          rawRpc(authenticateAs(first), "complete_onboarding", {
            p_handle: `  ${handle.toUpperCase()}  `,
            p_name: "Primeira Pessoa",
            p_pix_ct: null,
          }),
          authenticateAs(second).rpc("complete_onboarding", {
            p_handle: handle,
            p_name: "Segunda Pessoa",
            p_pix_ct: BLOB(120),
          }),
        ]),
    );

    expect(contention.observed).toBe(true);
    expect(result).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ error: null, data: { kind: "completed" } }),
        expect.objectContaining({ error: expect.objectContaining({ code: "P0001", message: "handle_taken" }) }),
      ]),
    );
    const loser = result[0].error === null ? second : first;
    expect(await authenticateAs(loser).rpc("get_my_profile")).toMatchObject({
      error: null,
      data: { handle: loser.handle, name: loser.name, onboarded: false },
    });
    expect(await storedOwnPix(loser.id)).toBeNull();
  });

  it("publishes only the caller's own row to the group", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const anaActor = await createE2eeActor(ana);
    const brunoActor = await createE2eeActor(bruno);

    await signIn(brunoActor);
    await saveMyPix(OTHER_PIX, null);
    await publishGroupPix(groupId, await savedOwnSeal());

    await signIn(anaActor);
    expect(await loadGroupPix(groupId, bruno.id)).toEqual({ kind: "ready", pix: OTHER_PIX, hint: "8a7b6c5d...e1f0" });

    const rows = await withPg((db) =>
      db.query<{ user_id: string }>("select user_id from public.group_member_pix where group_id = $1", [groupId]),
    );
    expect(rows.rows.map(({ user_id }) => user_id)).toEqual([bruno.id]);
  });

  it("accepts a group post sealed from the saved own ciphertext", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const client = authenticateAs(ana);
    expect(
      (await rawRpc(client, "put_my_pix", { p_ct: BLOB(100), p_account_generation: await registerTestKeys(ana) }))
        .error,
    ).toBeNull();

    const posted = await rawRpc(client, "put_group_pix", {
      p_group_id: groupId,
      p_epoch: 1,
      p_ct: BLOB(100),
      p_own_ct: BLOB(100),
    });
    expect(posted.error).toBeNull();
    expect(await sharedPixCount(ana.id)).toBe(1);
  });

  it("refuses a group post when no own ciphertext is saved", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    expect(await storedOwnPix(ana.id)).toBeNull();

    expect(
      await rawRpcError(authenticateAs(ana), "put_group_pix", {
        p_group_id: groupId,
        p_epoch: 1,
        p_ct: BLOB(100),
        p_own_ct: BLOB(100),
      }),
    ).toBe("pix_changed");
    expect(await sharedPixCount(ana.id)).toBe(0);
  });

  it("refuses a group post sealed from a different own ciphertext", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const client = authenticateAs(ana);
    expect(
      (await rawRpc(client, "put_my_pix", { p_ct: BLOB(120), p_account_generation: await registerTestKeys(ana) }))
        .error,
    ).toBeNull();

    expect(
      await rawRpcError(client, "put_group_pix", {
        p_group_id: groupId,
        p_epoch: 1,
        p_ct: BLOB(100),
        p_own_ct: BLOB(100),
      }),
    ).toBe("pix_changed");
    expect(await sharedPixCount(ana.id)).toBe(0);
  });

  it("refuses a group post sealed from an own ciphertext that was replaced", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const client = authenticateAs(ana);
    expect(
      (await rawRpc(client, "put_my_pix", { p_ct: BLOB(100), p_account_generation: await registerTestKeys(ana) }))
        .error,
    ).toBeNull();
    expect(
      (await rawRpc(client, "put_my_pix", { p_ct: BLOB(120), p_account_generation: await registerTestKeys(ana) }))
        .error,
    ).toBeNull();

    expect(
      await rawRpcError(client, "put_group_pix", {
        p_group_id: groupId,
        p_epoch: 1,
        p_ct: BLOB(100),
        p_own_ct: BLOB(100),
      }),
    ).toBe("pix_changed");
    expect(await sharedPixCount(ana.id)).toBe(0);
  });

  it("refuses a group post whose own ciphertext is missing or oversized", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const client = authenticateAs(ana);
    expect(
      (await rawRpc(client, "put_my_pix", { p_ct: BLOB(100), p_account_generation: await registerTestKeys(ana) }))
        .error,
    ).toBeNull();

    expect(
      await rawRpcError(client, "put_group_pix", {
        p_group_id: groupId,
        p_epoch: 1,
        p_ct: BLOB(100),
        p_own_ct: null,
      }),
    ).toBe("invalid_argument");
    expect(
      await rawRpcError(client, "put_group_pix", {
        p_group_id: groupId,
        p_epoch: 1,
        p_ct: BLOB(100),
        p_own_ct: BLOB(1025),
      }),
    ).toBe("invalid_argument");
    expect(await sharedPixCount(ana.id)).toBe(0);
  });

  it("grants the own-key group post to signed-in users only", async () => {
    const grants = await withPg((db) =>
      db.query<{ three_arg: boolean; four_arg: boolean; anon: boolean; authenticated: boolean }>(
        `select to_regprocedure('public.put_group_pix(uuid, integer, bytea)') is not null as three_arg,
                to_regprocedure('public.put_group_pix(uuid, integer, bytea, bytea)') is not null as four_arg,
                has_function_privilege('anon', 'public.put_group_pix(uuid, integer, bytea, bytea)', 'EXECUTE') as anon,
                has_function_privilege('authenticated', 'public.put_group_pix(uuid, integer, bytea, bytea)', 'EXECUTE') as authenticated`,
      ),
    );
    expect(grants.rows[0]).toEqual({ three_arg: false, four_arg: true, anon: false, authenticated: true });
  });

  it.each([
    { order: "the save lands first", postFirst: false },
    { order: "the group post lands first", postFirst: true },
  ])("settles a racing group post and own-key save when $order", async ({ postFirst }) => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const client = authenticateAs(ana);
    const generation = await registerTestKeys(ana);
    expect(
      (await rawRpc(client, "put_my_pix", { p_ct: BLOB(100), p_account_generation: generation })).error,
    ).toBeNull();
    const databaseUrl = process.env.SUPABASE_DB_URL ?? "";
    const save = () =>
      Promise.resolve(rawRpc(client, "put_my_pix", { p_ct: BLOB(120), p_account_generation: generation }));
    const post = () =>
      Promise.resolve(
        rawRpc(client, "put_group_pix", {
          p_group_id: groupId,
          p_epoch: 1,
          p_ct: BLOB(100),
          p_own_ct: BLOB(100),
        }),
      );

    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: "select id from public.users where id = $1 for update",
        lockParams: [ana.id],
        queryContains: ["put_my_pix", "put_group_pix"],
        expectedRacers: 2,
        expectedLockWaiters: 2,
      },
      () =>
        dispatchInOrder({
          databaseUrl,
          queryContains: postFirst ? "put_group_pix" : "put_my_pix",
          first: postFirst ? post : save,
          second: postFirst ? save : post,
        }),
    );

    expect(contention.observed).toBe(true);
    const [saveOutcome, postOutcome] = postFirst ? [result[1], result[0]] : [result[0], result[1]];
    expect(saveOutcome).toMatchObject({ status: "fulfilled", value: { error: null } });
    expect(postOutcome).toMatchObject({
      status: "fulfilled",
      value: { error: postFirst ? null : { message: "pix_changed" } },
    });
    expect(await storedOwnPix(ana.id)).toBe(BLOB(120));
    expect(await sharedPixCount(ana.id)).toBe(0);
  });

  it.each(["suporte_oficial", "admin", "sup0rte", "pix_oficial"])(
    "refuses the reserved handle %s in keyed onboarding",
    async (handle) => {
      const newcomer = await createTestUser({ onboarded: false });

      expect(
        await rawRpcError(authenticateAs(newcomer), "complete_onboarding", {
          p_handle: handle,
          p_name: "Novo",
          p_pix_ct: BLOB(100),
        }),
      ).toBe("handle_taken");
      expect(await storedOwnPix(newcomer.id)).toBeNull();
      const row = await withPg((db) =>
        db.query<{ onboarded: boolean; handle: string }>("select onboarded, handle from public.users where id = $1", [
          newcomer.id,
        ]),
      );
      expect(row.rows[0]).toEqual({ onboarded: false, handle: newcomer.handle });
    },
  );

  it("keeps a reserved handle the account already holds in keyed onboarding", async () => {
    const handle = `suporte_${Math.random().toString(36).slice(2, 8)}`;
    const holder = await createTestUser({ handle, onboarded: false });

    const completed = await rawRpc(authenticateAs(holder), "complete_onboarding", {
      p_handle: handle,
      p_name: "Titular",
      p_pix_ct: BLOB(100),
    });
    expect(completed.error).toBeNull();
    expect(decodedKind(completed.data)).toEqual({ kind: "completed" });
  });
});

describe.skipIf(!isIntegrationTestReady)("replacing the own key", () => {
  async function keyedAccount(user: TestUser) {
    const client = authenticateAs(user);
    const generation = await registerTestKeys(user);
    const put = async (ct: string, expected: string | null, owner = user.id) =>
      rawRpc(client, "put_my_pix", {
        p_ct: ct,
        p_account_generation: generation,
        p_owner_id: owner,
        p_expected_ct: expected,
      });
    return { client, generation, put };
  }

  it("stores a key only over the copy it names", async () => {
    const [ana] = await createTestUsers(1);
    const { put } = await keyedAccount(ana);

    expect(await expectRpcError(put(BLOB(100), BLOB(90)))).toBe("pix_changed");
    expect(await storedOwnPix(ana.id)).toBeNull();
    expect((await put(BLOB(100), null)).error).toBeNull();

    expect(await expectRpcError(put(BLOB(120), null))).toBe("pix_changed");
    expect(await expectRpcError(put(BLOB(120), BLOB(90)))).toBe("pix_changed");
    expect(await storedOwnPix(ana.id)).toBe(BLOB(100));
    expect((await put(BLOB(120), BLOB(100))).error).toBeNull();
    expect(await storedOwnPix(ana.id)).toBe(BLOB(120));
  });

  it("drops what was shared when the key changes, and keeps it when the stored copy is sent again", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const { client, put } = await keyedAccount(ana);
    expect((await put(BLOB(100), null)).error).toBeNull();
    expect(
      (await client.rpc("put_group_pix", { p_group_id: groupId, p_epoch: 1, p_ct: BLOB(100), p_own_ct: BLOB(100) }))
        .error,
    ).toBeNull();

    expect((await put(BLOB(100), null)).error).toBeNull();
    expect(await sharedPixCount(ana.id)).toBe(1);
    expect((await put(BLOB(120), BLOB(100))).error).toBeNull();
    expect(await sharedPixCount(ana.id)).toBe(0);
  });

  it("refuses a key sealed for an account that is not the one signed in", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const { put } = await keyedAccount(ana);

    expect(await expectRpcError(put(BLOB(100), null, bruno.id))).toBe("unauthenticated");
    expect(await storedOwnPix(ana.id)).toBeNull();
    expect(await storedOwnPix(bruno.id)).toBeNull();
  });

  it("never stores this page's key in the account another tab signed in to", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    await signIn(anaActor);
    browser.client = brunoActor.client;

    await expect(saveMyPix(PIX, null)).rejects.toMatchObject({ code: "unauthenticated" });
    expect(await storedOwnPix(ana.id)).toBeNull();
    expect(await storedOwnPix(bruno.id)).toBeNull();
  });

  it("refuses the same bounds, generations and callers as before", async () => {
    const [ana] = await createTestUsers(1);
    const { client, generation, put } = await keyedAccount(ana);
    const args = { p_ct: BLOB(100), p_account_generation: generation, p_owner_id: ana.id, p_expected_ct: null };

    expect(await expectRpcError(put(BLOB(0), null))).toBe("invalid_argument");
    expect(await expectRpcError(put(BLOB(1025), null))).toBe("invalid_argument");
    expect(await rawRpcError(client, "put_my_pix", { ...args, p_owner_id: null })).toBe("invalid_argument");
    expect(await rawRpcError(client, "put_my_pix", { ...args, p_account_generation: null })).toBe("invalid_argument");
    expect(await rawRpcError(client, "put_my_pix", { ...args, p_account_generation: generation + 1 })).toBe(
      "stale_account_key",
    );
    expect(await rawRpcError(anonClient(), "put_my_pix", args)).toMatch(/permission denied for function put_my_pix/);
    expect(await storedOwnPix(ana.id)).toBeNull();
  });

  it("lets only the first of two saves over the same copy through", async () => {
    const [ana] = await createTestUsers(1);
    const { put } = await keyedAccount(ana);
    expect((await put(BLOB(100), null)).error).toBeNull();
    const databaseUrl = process.env.SUPABASE_DB_URL ?? "";

    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: "select id from public.users where id = $1 for update",
        lockParams: [ana.id],
        queryContains: ["put_my_pix"],
        expectedRacers: 2,
        expectedLockWaiters: 2,
      },
      () =>
        dispatchInOrder({
          databaseUrl,
          queryContains: "put_my_pix",
          first: () => put(BLOB(120), BLOB(100)),
          second: () => put(BLOB(140), BLOB(100)),
        }),
    );

    expect(contention.observed).toBe(true);
    expect(result).toMatchObject([
      { status: "fulfilled", value: { error: null } },
      { status: "fulfilled", value: { error: { message: "pix_changed" } } },
    ]);
    expect(await storedOwnPix(ana.id)).toBe(BLOB(120));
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
  await saveMyPix(PIX, null);
  await publishGroupPix(groupId, await savedOwnSeal());
  await signIn(brunoActor);
  await readGroup(groupId);
  return { groupId, ana, bruno, anaActor, brunoActor };
}

describe.skipIf(!isIntegrationTestReady)("local pix generation", () => {
  it("generates the creditor's copia e cola locally across an open payable edge", async () => {
    const { groupId, ana } = await payableEdgeFixture();

    const state = useAppStore.getState();
    expect(state.ledgerRead[groupId]).toMatchObject({ kind: "ready" });
    const payeeName = state.groups[groupId]?.members.find((member) => member.userId === ana.id)?.user.name;
    if (payeeName === undefined) throw new Error("the creditor is not in the debtor's projection");

    const code = await payCode({ groupId, recipientUserId: ana.id, amountCents: 800 });
    expect(code).toBe(
      generatePixCopiaECola({
        pixKey: RANDOM_KEY,
        merchantName: payeeName,
        merchantCity: "SAO PAULO",
        amountCents: 800,
      }),
    );
    expect(JSON.stringify(useAppStore.getState())).not.toContain(RANDOM_KEY);
  });

  it("refuses an over-edge amount, a dissolved edge and the creditor direction", async () => {
    const { groupId, ana, bruno, anaActor, brunoActor } = await payableEdgeFixture();

    const refusal = await payCode({ groupId, recipientUserId: ana.id, amountCents: 801 }).catch(
      (error: unknown) => error,
    );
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
    await readGroup(groupId);
    await expect(payCode({ groupId, recipientUserId: ana.id, amountCents: 1 })).rejects.toMatchObject({ status: 403 });

    await signIn(anaActor);
    await readGroup(groupId);
    await expect(payCode({ groupId, recipientUserId: bruno.id, amountCents: 100 })).rejects.toMatchObject({
      status: 403,
    });
  });

  it("maps a missing payee key and a missing own key to their PT-BR refusals", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    await anaActor.createExpense(lunchExpense(groupId, [ana.id, bruno.id]));

    await signIn(brunoActor);
    await readGroup(groupId);
    await expect(payCode({ groupId, recipientUserId: ana.id, amountCents: 800 })).rejects.toMatchObject({
      status: 404,
      message: "Destinatário sem chave Pix configurada",
    });
    await expect(generateSelfPixCode({ amountCents: 500 })).rejects.toMatchObject({
      status: 404,
      message: "Voce nao tem chave Pix configurada",
    });
  });

  it("reports a locked group instead of a payable guess", async () => {
    const { groupId, ana, brunoActor } = await payableEdgeFixture();

    await signInWithoutKeys(brunoActor);
    await readGroup(groupId);
    expect(useAppStore.getState().ledgerRead[groupId]).toMatchObject({ kind: "locked" });
    const failure = await payCode({ groupId, recipientUserId: ana.id, amountCents: 800 }).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(RequestError);
    expect(failure).toMatchObject({ code: "group_locked", message: "As chaves deste grupo ainda não chegaram." });
  });

  it("returns nothing when the generation is aborted mid-flight", async () => {
    const { groupId, ana } = await payableEdgeFixture();

    const controller = new AbortController();
    const pending = payCode({ groupId, recipientUserId: ana.id, amountCents: 800, signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(JSON.stringify(useAppStore.getState())).not.toContain(RANDOM_KEY);
  });

  it("charges through the own key without any edge", async () => {
    const [bruno] = await createTestUsers(1);
    const brunoActor = await createE2eeActor(bruno);

    await signIn(brunoActor);
    await saveMyPix(OTHER_PIX, null);

    const name = useAppStore.getState().me?.name;
    if (name === undefined) throw new Error("the browser has no profile");
    await expect(generateSelfPixCode({ amountCents: 500 })).resolves.toBe(
      generatePixCopiaECola({ pixKey: OTHER_KEY, merchantName: name, merchantCity: "SAO PAULO", amountCents: 500 }),
    );
  });

  it("refuses an unsigned browser and a blocked pair without a code", async () => {
    const { groupId, ana, bruno, brunoActor } = await payableEdgeFixture();

    useAppStore.getState().reset();
    await expect(generateSelfPixCode({ amountCents: 500 })).rejects.toMatchObject({
      status: 401,
      message: "Não autenticado",
    });

    await signIn(brunoActor);
    await readGroup(groupId);
    await withPg((db) =>
      db.query("insert into public.user_blocks (blocker_id, blocked_id) values ($1, $2)", [bruno.id, ana.id]),
    );
    await expect(payCode({ groupId, recipientUserId: ana.id, amountCents: 800 })).rejects.toMatchObject({
      code: "member_excluded",
    });
  });

  it("completes keyed onboarding with a sealed key and never clears it on a later skip", async () => {
    const fresh = await createTestUser({ handle: "guarda_chave", onboarded: false });
    const actor = await createE2eeActor(fresh);

    await signIn(actor);
    browser.client = await browserSession(fresh);
    await expect(
      completeOnboarding({ expectedUserId: fresh.id, handle: "Guarda_Chave", name: "Chaveada", pix: PIX }),
    ).resolves.toEqual({ kind: "completed" });

    const stored = await storedOwnPix(fresh.id);
    expect(stored).toMatch(/^\\x[0-9a-f]+$/);
    expect(await loadMyPix()).toMatchObject(READY_PIX);
    expect(JSON.stringify(useAppStore.getState())).not.toContain(RANDOM_KEY);

    await expect(
      completeOnboarding({ expectedUserId: fresh.id, handle: "outra", name: "Outro Nome", pix: null }),
    ).resolves.toEqual({ kind: "already_completed" });
    expect(await storedOwnPix(fresh.id)).toBe(stored);
    expect(await authenticateAs(fresh).rpc("get_my_profile")).toMatchObject({
      error: null,
      data: { handle: "guarda_chave", name: "Chaveada", onboarded: true },
    });
  });

  it("completes browser onboarding without an account key", async () => {
    const fresh = await createTestUser({ onboarded: false });
    startNewSession();
    useKeyStore.getState().reset();
    browser.client = await browserSession(fresh);

    await expect(
      completeOnboarding({
        expectedUserId: fresh.id,
        handle: "suporte_oficial",
        name: "Sem Chave",
        pix: null,
      }),
    ).rejects.toMatchObject({ code: "handle_taken" });
    await expect(
      completeOnboarding({
        expectedUserId: fresh.id,
        handle: fresh.handle,
        name: "Sem Chave",
        pix: null,
      }),
    ).resolves.toEqual({ kind: "completed" });
    expect(await authenticateAs(fresh).rpc("get_my_profile")).toMatchObject({
      error: null,
      data: { handle: fresh.handle, name: "Sem Chave", onboarded: true },
    });
    expect(useKeyStore.getState().account).toBeNull();
    expect(await storedOwnPix(fresh.id)).toBeNull();
  });
});
