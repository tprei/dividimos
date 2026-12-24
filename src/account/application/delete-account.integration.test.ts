import "fake-indexeddb/auto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fromBase64Url } from "@/shared/kernel/bytes";
import { loadAccount, saveAccountBundle, wipeKeystore } from "@/keys/infrastructure/key-storage";
import type { ValidationResult } from "@/shared/kernel/result";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { previewAccountDeletion } from "@/account/application/delete-account";
import { wipeLedgerCache } from "@/ledger/infrastructure/ledger-cache";
import { invalidateReadAttempts } from "@/store/read-status";
import { useAppStore } from "@/store/app-store";
import { useKeyStore } from "@/keys/application/keys-store";
import type { E2eeActor } from "@/test/e2ee-actor";
import { createKeyedGroup, lunchExpense, payment } from "@/test/e2ee-actor-fixtures";
import { browserSession } from "@/test/e2ee-browser";
import {
  acceptInvitation,
  createE2eeActor,
  createTestUsers,
  dmArgs,
  rpcDecoded,
  withPg,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { Database } from "@/shared/backend/database";
import type { WireIssue } from "@/shared/kernel/wire";

type FunctionName = keyof Database["public"]["Functions"];

const browser = vi.hoisted((): { client: SupabaseClient<Database> | null; auth: number } => ({ client: null, auth: 0 }));

vi.mock("@/shared/backend/session", () => ({
  getAuthGeneration: () => browser.auth,
  onAuthGenerationChange: () => () => undefined,
}));

vi.mock("@/shared/backend/rpc", async () => {
  // A mock factory runs before this file's own imports are bound.
  const { actorRpcValue: rpcValue, actorRpcVoid } = await import("@/test/e2ee-actor-rpc");
  const signedIn = (): SupabaseClient<Database> => {
    if (browser.client === null) throw new Error("the browser has no session");
    return browser.client;
  };
  return {
    getSupabase: signedIn,
    rpc: async <T,>(name: FunctionName, args: unknown, decode: (raw: unknown) => ValidationResult<T, WireIssue>) =>
      rpcValue(await signedIn().rpc(name, args as never), decode),
    rpcVoid: async (name: FunctionName, args: unknown) => actorRpcVoid(await signedIn().rpc(name, args as never)),
  };
});

const unlockedOwnerIds = new Set<string>();

async function unlock(actor: E2eeActor): Promise<void> {
  const { generation, bundle } = actor.bundle();
  await saveAccountBundle({ userId: actor.userId, generation, bundle: fromBase64Url(bundle) });
  unlockedOwnerIds.add(actor.userId);
  useKeyStore.getState().setAccount(await loadAccount(actor.userId));
}

function byId<T extends { id: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => (a.id < b.id ? -1 : 1));
}

beforeEach(async () => {
  browser.auth += 1;
  browser.client = null;
  invalidateReadAttempts();
  useAppStore.getState().reset();
  useKeyStore.getState().reset();
  const ownerIds = [...unlockedOwnerIds];
  await Promise.all([...ownerIds.map((ownerId) => wipeKeystore(ownerId)), wipeLedgerCache()]);
  unlockedOwnerIds.clear();
});

describe.skipIf(!isIntegrationTestReady)("previewAccountDeletion", () => {
  it("warns about nonzero verified nets and unverifiable folds, and omits settled groups", async () => {
    const [ana, bruno] = await createTestUsers(2, { name: "Prévia" });
    const [owed, settled, unwrapped, invited] = await Promise.all([
      createKeyedGroup({ owner: ana, accepted: [bruno], name: "Grupo devendo" }),
      createKeyedGroup({ owner: ana, accepted: [bruno], name: "Grupo quitado" }),
      createKeyedGroup({ owner: ana, accepted: [bruno], name: "Grupo sem chave" }),
      createKeyedGroup({ owner: ana, accepted: [], invited: [bruno], name: "Grupo convidado" }),
    ]);
    const [owner, viewer] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const dm = await rpcDecoded(owner.client, "get_or_create_dm", await dmArgs(ana, bruno.id), decodeMutationAck);
    await acceptInvitation(bruno, dm.groupId);
    for (const groupId of [owed, settled, invited, dm.groupId]) {
      await owner.createExpense(lunchExpense(groupId, [ana.id, bruno.id]));
    }
    await viewer.recordSettlement(payment({ groupId: settled, fromId: bruno.id, toUserId: ana.id, amountCents: 800 }));
    await withPg((pg) => pg.query(
      "DELETE FROM public.keyring_wraps WHERE group_id = $1 AND recipient_id = $2", [unwrapped, bruno.id],
    ));

    browser.client = await browserSession(bruno);
    await unlock(viewer);
    const { affectedGroups } = await previewAccountDeletion(bruno.id);

    expect(byId(affectedGroups)).toEqual(byId([
      { id: owed, name: "Grupo devendo", state: "outstanding" },
      { id: unwrapped, name: "Grupo", state: "unavailable" },
      { id: invited, name: "Grupo convidado", state: "outstanding" },
      { id: dm.groupId, name: `Conversa com ${ana.name}`, state: "outstanding" },
    ]));
  });

  it("never reports a settled group as safe while this device holds no account keys", async () => {
    const [ana, bruno] = await createTestUsers(2, { name: "Trancado" });
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno], name: "Grupo zerado" });
    await createE2eeActor(bruno);

    browser.client = await browserSession(bruno);
    await expect(previewAccountDeletion(bruno.id)).resolves.toEqual({
      affectedGroups: [{ id: groupId, name: "Grupo", state: "unavailable" }],
    });
  });
});
