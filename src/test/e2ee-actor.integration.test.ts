import { describe, expect, it } from "vitest";
import { fromBase64Url, toPgBytea, utf8 } from "@/lib/e2ee/bytes";
import { sign, verifySignature } from "@/lib/e2ee/identity";
import { parseAccountBundle } from "@/lib/e2ee/labels";
import { decodeMutationAck } from "@/lib/ledger/decode";
import type { ExpenseFact } from "@/lib/ledger/model";
import { decodeRegisteredKeys } from "@/lib/sync/ledger-wire";
import { deriveTestActorGenerationKeys } from "./e2ee-actor-keys";
import { actorRpcValue, openActorAccount, type ActorAccountOpenings } from "./e2ee-actor-rpc";
import { expectActorsAgree } from "./e2ee-actor-assertions";
import {
  acceptInvitation, authenticateAs, createE2eeActor, createGroupArgs, createTestUser,
  equalSplitPayload, rpcDecoded, withPg,
} from "./integration-helpers";
import { isIntegrationTestReady } from "./integration-setup";

const seed = new Uint8Array(32).fill(42);

describe.skipIf(!isIntegrationTestReady)("actor account", () => {
  it("registers its own public keys and opens the same identity without replacing it", async () => {
    const user = await createTestUser();
    const session = { userId: user.id, seed, client: authenticateAs(user) };
    const openings: ActorAccountOpenings = new Map();
    await expect(openActorAccount({ ...session, userId: crypto.randomUUID() }, openings))
      .rejects.toMatchObject({ code: "unauthenticated" });
    const [first, concurrent] = await Promise.all([
      openActorAccount(session, openings),
      openActorAccount(session, openings),
    ]);
    expect(concurrent).toBe(first);
    const reopened = await openActorAccount(session, openings);
    expect(reopened.bundle).toBe(first.bundle);
    expect(parseAccountBundle(fromBase64Url(first.bundle))).toMatchObject({ userId: user.id, generation: 1 });
    expect(reopened.signingKey.extractable).toBe(false);
    expect(reopened.decryptionKey.extractable).toBe(false);
    const message = utf8("Dividimos");
    expect(await verifySignature(first.identityPublicRaw, message, await sign(reopened.signingKey, message))).toBe(true);

    await expect(openActorAccount({ ...session, seed: new Uint8Array(32) }, openings))
      .rejects.toMatchObject({ code: "identity_changed" });
    expect((await openActorAccount(session, openings)).generation).toBe(1);
  });

  it("opens a deliberately registered second generation and refuses a stale request", async () => {
    const user = await createTestUser();
    const session = { userId: user.id, seed, client: authenticateAs(user) };
    const openings: ActorAccountOpenings = new Map();
    const first = await openActorAccount(session, openings);
    const { identity, encryption } = await deriveTestActorGenerationKeys({ ...session, generation: 2 });
    const registered = actorRpcValue(await session.client.rpc("register_account_keys", {
      p_identity_public_key: toPgBytea(identity.publicRaw),
      p_encryption_public_key: toPgBytea(encryption.publicRaw),
      p_device_label: "Navegador de teste",
    }), decodeRegisteredKeys);
    expect(registered.generation).toBe(2);
    await expect(openActorAccount({ ...session, generation: 1 }, openings))
      .rejects.toMatchObject({ code: "stale_account_key" });
    const second = await openActorAccount({ ...session, generation: 2 }, openings);
    expect(second.identityPublicRaw).not.toEqual(first.identityPublicRaw);
    expect(second.encryptionPublicRaw).not.toEqual(first.encryptionPublicRaw);
  });
});

describe.skipIf(!isIntegrationTestReady)("encrypted actor ledger", () => {
  it("agrees with an independent model and skips each actor's invalid signed payment", async () => {
    const [ana, bruno] = await Promise.all([createTestUser(), createTestUser()]);
    const args = await createGroupArgs(ana, "Almoço", [bruno.id]);
    const [owner, peer] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const { groupId } = await rpcDecoded(owner.client, "create_group", args, decodeMutationAck);
    await acceptInvitation(bruno, groupId);
    const actors = [owner, peer];
    const expense = {
      groupId, expenseId: crypto.randomUUID(), clientId: crypto.randomUUID(),
      assignmentRoomId: null, receiptAccessKey: "1".repeat(44),
      header: {
        title: "Almoço", occurredOn: "2026-11-26", expenseType: "single_amount" as const,
        merchantName: null, totalCents: 1600, serviceFeeBasisPoints: 0, fixedFeeCents: 0,
      },
      payload: equalSplitPayload([ana.id, bruno.id], 1600),
    };
    const model: ExpenseFact = {
      kind: "expense", expenseId: expense.expenseId, clientId: expense.clientId, status: "active", versionNo: 1,
      rows: [{ participantId: ana.id, paidCents: 1600, shareCents: 800 }, { participantId: bruno.id, paidCents: 0, shareCents: 800 }],
    };
    const original = await owner.createExpense(expense);
    await expectActorsAgree(actors, groupId, [model]);
    await expect(owner.createExpense(expense)).resolves.toMatchObject({ ledgerVersion: original.ledgerVersion, eventId: null });
    const edited = await peer.editExpense({ ...expense, header: { ...expense.header, title: "Almoço e café" } });
    const payment = {
      groupId, settlementId: crypto.randomUUID(), operationId: crypto.randomUUID(),
      fromKind: "user" as const, fromId: bruno.id, toUserId: ana.id, amountCents: 800, allowOverpay: false,
    };
    await peer.recordSettlement(payment);
    expect((await owner.sync(groupId, edited.ledgerVersion)).lastSeq).toBe(edited.ledgerVersion);
    await expectActorsAgree(actors, groupId, []);
    const invalid = { ...payment, settlementId: crypto.randomUUID(), operationId: crypto.randomUUID() };
    const otherInvalid = { ...invalid, settlementId: crypto.randomUUID(), operationId: crypto.randomUUID() };
    const [badPeer, badOwner] = await Promise.all([peer.prepareSettlement(invalid), owner.prepareSettlement(otherInvalid)]);
    const [peerAck, ownerAck] = await Promise.all([badPeer.send(), badOwner.send()]);
    for (const actor of actors) {
      const fold = await actor.sync(groupId, Math.max(peerAck.ledgerVersion, ownerAck.ledgerVersion));
      for (const ack of [peerAck, ownerAck]) {
        expect(fold.settlements.get(ack.settlementId)).toMatchObject({
          seq: ack.ledgerVersion, valid: false, reason: "settlement_overpay",
        });
      }
    }
    await expect(peer.recordSettlement(invalid)).rejects.toMatchObject({ code: "fact_rejected", cause: "settlement_overpay" });
    const { settlements } = await expectActorsAgree(actors, groupId, []);
    expect(settlements.map(({ id }) => id)).toEqual([payment.settlementId]);
    await owner.voidSettlement(payment);
    await expectActorsAgree(actors, groupId, [{ ...model, versionNo: edited.versionNo }]);
    const deleted = await peer.deleteExpense(expense);
    await expectActorsAgree(actors, groupId, [{ ...model, versionNo: deleted.versionNo, status: "deleted" }]);
    const restored = await owner.restoreExpense(expense);
    const projection = await expectActorsAgree(actors, groupId, [{ ...model, versionNo: restored.versionNo }]);
    expect(projection.settlements[0]).toMatchObject({ id: payment.settlementId, voided: true });
    const history = await peer.history(expense.expenseId);
    expect(history.chainValid).toBe(true);
    expect(history.versions.map(({ lifecycle }) => lifecycle)).toEqual(["active", "active", "deleted", "active"]);
    expect(history.contents.get(restored.versionNo)?.title).toBe("Almoço e café");
  });

  it("locks without a wrap and never reuses a rejected epoch", async () => {
    const [ana, bruno] = await Promise.all([createTestUser(), createTestUser()]);
    const args = await createGroupArgs(ana, "Pizza", [bruno.id]);
    const [owner, peer] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const { groupId } = await rpcDecoded(owner.client, "create_group", args, decodeMutationAck);
    await acceptInvitation(bruno, groupId);
    await withPg((db) => db.query("DELETE FROM public.keyring_wraps WHERE group_id = $1 AND recipient_id = $2", [groupId, bruno.id]));
    await owner.createExpense({
      groupId, expenseId: crypto.randomUUID(), clientId: crypto.randomUUID(), receiptAccessKey: null, assignmentRoomId: null,
      header: {
        title: "Pizza", occurredOn: "2026-11-26", expenseType: "single_amount",
        merchantName: null, totalCents: 900, serviceFeeBasisPoints: 0, fixedFeeCents: 0,
      },
      payload: equalSplitPayload([ana.id, bruno.id], 900),
    });
    await expect(peer.sync(groupId)).rejects.toMatchObject({ code: "group_locked" });
    const signature = await withPg(async (db) => {
      const { rows: [row] } = await db.query<{ signature: Buffer }>(
        "SELECT signature FROM public.group_epochs WHERE group_id = $1 AND epoch = 1", [groupId]);
      await db.query("UPDATE public.group_epochs SET signature = $2 WHERE group_id = $1 AND epoch = 1", [groupId, Buffer.alloc(64)]);
      return row.signature;
    });
    await expect(owner.sync(groupId)).rejects.toMatchObject({ code: "group_locked" });
    await withPg((db) => db.query("UPDATE public.group_epochs SET signature = $2 WHERE group_id = $1 AND epoch = 1", [groupId, signature]));
    await expect(owner.sync(groupId)).rejects.toMatchObject({ code: "group_locked" });
  });
});
