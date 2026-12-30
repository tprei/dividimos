import { describe, expect, it } from "vitest";
import { fromBase64Url, toPgBytea, utf8 } from "@/shared/kernel/bytes";
import { sign, verifySignature } from "@/keys/infrastructure/signing";
import { parseAccountBundle } from "@/keys/infrastructure/labels";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { decodeInviteLink } from "@/groups/infrastructure/invite-wire";
import type { ExpenseFact } from "@/test/ledger-model";
import { decodeRegisteredKeys } from "@/keys/infrastructure/key-directory-wire";
import { inviteLinkArgs, openE2eeActor } from "./e2ee-actor";
import { deriveTestActorGenerationKeys } from "./e2ee-actor-keys";
import { actorRpcValue, openActorAccount, type ActorAccountOpenings } from "./e2ee-actor-rpc";
import { expectActorsAgree } from "./e2ee-actor-assertions";
import { createAcceptedGroupBySql, lunchExpenseWithGuest } from "./e2ee-actor-fixtures";
import {
  acceptInvitation,
  authenticateAs,
  createE2eeActor,
  createGroupArgs,
  createTestUser,
  dmArgs,
  equalSplitPayload,
  inviteArgs,
  rpcDecoded,
  requireGroupRotation,
  withPg,
  wrapsForActive,
} from "./integration-helpers";
import { isIntegrationTestReady } from "./integration-setup";

const seed = new Uint8Array(32).fill(42);

describe.skipIf(!isIntegrationTestReady)("actor account", () => {
  it("registers its own public keys and opens the same identity without replacing it", async () => {
    const user = await createTestUser();
    const session = { userId: user.id, seed, client: authenticateAs(user) };
    const openings: ActorAccountOpenings = new Map();
    await expect(openActorAccount({ ...session, userId: crypto.randomUUID() }, openings)).rejects.toMatchObject({
      code: "unauthenticated",
    });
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
    expect(await verifySignature(first.identityPublicRaw, message, await sign(reopened.signingKey, message))).toBe(
      true,
    );

    await expect(openActorAccount({ ...session, seed: new Uint8Array(32) }, openings)).rejects.toMatchObject({
      code: "identity_changed",
    });
    expect((await openActorAccount(session, openings)).generation).toBe(1);
  });

  it("opens a deliberately registered second generation and refuses a stale request", async () => {
    const user = await createTestUser();
    const session = { userId: user.id, seed, client: authenticateAs(user) };
    const openings: ActorAccountOpenings = new Map();
    const first = await openActorAccount(session, openings);
    const { identity, encryption } = await deriveTestActorGenerationKeys({ ...session, generation: 2 });
    const registered = actorRpcValue(
      await session.client.rpc("register_account_keys", {
        p_identity_public_key: toPgBytea(identity.publicRaw),
        p_encryption_public_key: toPgBytea(encryption.publicRaw),
        p_device_label: "Navegador de teste",
      }),
      decodeRegisteredKeys,
    );
    expect(registered.generation).toBe(2);
    await expect(openActorAccount({ ...session, generation: 1 }, openings)).rejects.toMatchObject({
      code: "stale_account_key",
    });
    const second = await openActorAccount({ ...session, generation: 2 }, openings);
    expect(second.identityPublicRaw).not.toEqual(first.identityPublicRaw);
    expect(second.encryptionPublicRaw).not.toEqual(first.encryptionPublicRaw);
  });
});

describe.skipIf(!isIntegrationTestReady)("encrypted actor ledger", () => {
  it("folds signed guest routing and rejects a structurally tampered head", async () => {
    const [ana, bruno] = await Promise.all([createTestUser(), createTestUser()]);
    const groupId = await createAcceptedGroupBySql(ana, [bruno]);
    const [owner, peer] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const guestId = crypto.randomUUID();
    const expense = lunchExpenseWithGuest({ groupId, guestId, payerId: ana.id });
    const created = await owner.createExpense(expense);
    expect((await owner.history(expense.expenseId)).versions[0].guestIds).toEqual([guestId]);
    expect(owner.projection(groupId).balances).toContainEqual({
      kind: "guest",
      participantId: guestId,
      netCents: -800,
    });
    await withPg((pg) =>
      pg.query("UPDATE public.ledger_expense_versions SET guest_ids = '{}' WHERE expense_id = $1 AND version_no = $2", [
        expense.expenseId,
        created.versionNo,
      ]),
    );
    const state = await peer.sync(groupId, created.ledgerVersion);
    expect(state.expenses.get(expense.expenseId)?.versions[0]).toMatchObject({
      valid: false,
      reason: "guest_ids_mismatch",
    });
    expect((await peer.history(expense.expenseId)).versions[0]).toMatchObject({ guestIds: [], signatureValid: true });
    expect(peer.projection(groupId).balances).toEqual([]);
  });

  it("agrees with an independent model and skips each actor's invalid signed payment", async () => {
    const [ana, bruno] = await Promise.all([createTestUser(), createTestUser()]);
    const args = await createGroupArgs(ana, "Almoço", [bruno.id]);
    const [owner, peer] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const { groupId } = await rpcDecoded(owner.client, "create_group", args, decodeMutationAck);
    await acceptInvitation(bruno, groupId);
    const actors = [owner, peer];
    const expense = {
      groupId,
      expenseId: crypto.randomUUID(),
      clientId: crypto.randomUUID(),
      assignmentRoomId: null,
      receiptAccessKey: "1".repeat(44),
      header: {
        title: "Almoço",
        occurredOn: "2026-11-26",
        expenseType: "single_amount" as const,
        merchantName: null,
        totalCents: 1600,
        serviceFeeBasisPoints: 0,
        fixedFeeCents: 0,
        discountCents: 0,
      },
      payload: equalSplitPayload([ana.id, bruno.id], 1600),
    };
    const model: ExpenseFact = {
      kind: "expense",
      expenseId: expense.expenseId,
      clientId: expense.clientId,
      status: "active",
      versionNo: 1,
      rows: [
        { participantId: ana.id, paidCents: 1600, shareCents: 800 },
        { participantId: bruno.id, paidCents: 0, shareCents: 800 },
      ],
    };
    const original = await owner.createExpense(expense);
    await expectActorsAgree(actors, groupId, [model]);
    await expect(owner.createExpense(expense)).resolves.toMatchObject({
      ledgerVersion: original.ledgerVersion,
      eventId: null,
    });
    const edited = await peer.editExpense({
      ...expense,
      expectedVersionNo: original.versionNo,
      header: { ...expense.header, title: "Almoço e café" },
    });
    const payment = {
      groupId,
      settlementId: crypto.randomUUID(),
      operationId: crypto.randomUUID(),
      fromKind: "user" as const,
      fromId: bruno.id,
      toUserId: ana.id,
      amountCents: 800,
      allowOverpay: false,
    };
    await peer.recordSettlement(payment);
    expect((await owner.sync(groupId, edited.ledgerVersion)).lastSeq).toBe(edited.ledgerVersion);
    await expectActorsAgree(actors, groupId, []);
    const invalid = { ...payment, settlementId: crypto.randomUUID(), operationId: crypto.randomUUID() };
    const otherInvalid = { ...invalid, settlementId: crypto.randomUUID(), operationId: crypto.randomUUID() };
    const [badPeer, badOwner] = await Promise.all([
      peer.prepareSettlement(invalid),
      owner.prepareSettlement(otherInvalid),
    ]);
    const [peerAck, ownerAck] = await Promise.all([badPeer.send(), badOwner.send()]);
    for (const actor of actors) {
      const fold = await actor.sync(groupId, Math.max(peerAck.ledgerVersion, ownerAck.ledgerVersion));
      for (const ack of [peerAck, ownerAck]) {
        expect(fold.settlements.get(ack.settlementId)).toMatchObject({
          seq: ack.ledgerVersion,
          valid: false,
          reason: "settlement_overpay",
        });
      }
    }
    await expect(peer.recordSettlement(invalid)).rejects.toMatchObject({
      code: "fact_rejected",
      cause: "settlement_overpay",
    });
    const { settlements } = await expectActorsAgree(actors, groupId, []);
    expect(settlements.map(({ id }) => id)).toEqual([payment.settlementId]);
    await owner.voidSettlement(payment);
    await expectActorsAgree(actors, groupId, [{ ...model, versionNo: edited.versionNo }]);
    const deleted = await peer.deleteExpense(expense);
    await expectActorsAgree(actors, groupId, [{ ...model, versionNo: deleted.versionNo, status: "deleted" }]);
    await expect(owner.editExpense({ ...expense, expectedVersionNo: deleted.versionNo })).rejects.toMatchObject({
      code: "expense_deleted",
    });
    const restored = await owner.restoreExpense(expense);
    const projection = await expectActorsAgree(actors, groupId, [{ ...model, versionNo: restored.versionNo }]);
    expect(projection.settlements[0]).toMatchObject({ id: payment.settlementId, voided: true });
    const history = await peer.history(expense.expenseId);
    expect(history.chainValid).toBe(true);
    expect(history.versions.map(({ lifecycle }) => lifecycle)).toEqual(["active", "active", "deleted", "active"]);
    expect(history.contents.get(restored.versionNo)?.title).toBe("Almoço e café");
  });

  it("locks without a wrap, adopts a reshare independently, and never reuses a rejected epoch", async () => {
    const [ana, bruno] = await Promise.all([createTestUser(), createTestUser()]);
    const groupId = await createAcceptedGroupBySql(ana, [bruno]);
    const [owner, peer] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    await withPg((db) =>
      db.query("DELETE FROM public.keyring_wraps WHERE group_id = $1 AND recipient_id = $2", [groupId, bruno.id]),
    );
    await owner.createExpense({
      groupId,
      expenseId: crypto.randomUUID(),
      clientId: crypto.randomUUID(),
      receiptAccessKey: null,
      assignmentRoomId: null,
      header: {
        title: "Pizza",
        occurredOn: "2026-11-26",
        expenseType: "single_amount",
        merchantName: null,
        totalCents: 900,
        serviceFeeBasisPoints: 0,
        fixedFeeCents: 0,
        discountCents: 0,
      },
      payload: equalSplitPayload([ana.id, bruno.id], 900),
    });
    await expect(peer.sync(groupId)).rejects.toMatchObject({ code: "group_locked" });
    await owner.releaseReshare(groupId, peer);
    expect((await expectActorsAgree([owner, peer], groupId)).balances).toHaveLength(2);
    const signature = await withPg(async (db) => {
      const {
        rows: [row],
      } = await db.query<{ signature: Buffer }>(
        "SELECT signature FROM public.group_epochs WHERE group_id = $1 AND epoch = 1",
        [groupId],
      );
      await db.query("UPDATE public.group_epochs SET signature = $2 WHERE group_id = $1 AND epoch = 1", [
        groupId,
        Buffer.alloc(64),
      ]);
      return row.signature;
    });
    await expect(peer.sync(groupId)).rejects.toMatchObject({ code: "group_locked" });
    await withPg((db) =>
      db.query("UPDATE public.group_epochs SET signature = $2 WHERE group_id = $1 AND epoch = 1", [groupId, signature]),
    );
    await expect(peer.sync(groupId)).rejects.toMatchObject({ code: "group_locked" });
    expect((await owner.sync(groupId)).expenses.size).toBe(1);
  });

  it("uses proof-bearing DM args and wraps for invitation, rotation and link joining", async () => {
    const [ana, bruno, carla, diego] = await Promise.all(Array.from({ length: 4 }, () => createTestUser()));
    const owner = await createE2eeActor(ana);
    const dm = await rpcDecoded(owner.client, "get_or_create_dm", await dmArgs(ana, bruno.id), decodeMutationAck);
    expect(dm.created).toBe(true);
    expect((await owner.sync(dm.groupId)).members.get(bruno.id)).toBe("invited");
    const args = await createGroupArgs(ana, "Pizza");
    const { groupId } = await rpcDecoded(owner.client, "create_group", args, decodeMutationAck);
    await rpcDecoded(owner.client, "invite_member", await inviteArgs(ana, groupId, carla.id), decodeMutationAck);
    await acceptInvitation(carla, groupId);
    const session = { userId: carla.id, client: authenticateAs(carla), seed, generation: 2 };
    const { identity, encryption } = await deriveTestActorGenerationKeys(session);
    actorRpcValue(
      await session.client.rpc("register_account_keys", {
        p_identity_public_key: toPgBytea(identity.publicRaw),
        p_encryption_public_key: toPgBytea(encryption.publicRaw),
        p_device_label: "Navegador de teste",
      }),
      decodeRegisteredKeys,
    );
    const upgraded = await openE2eeActor(session);
    await requireGroupRotation(groupId);
    await expect(owner.rotate(groupId)).resolves.toBe(2);
    await upgraded.sync(groupId);
    expect((await upgraded.wrapEpochs(groupId, [upgraded.publicKey()])).map((wrap) => wrap.epoch)).toEqual([1, 2]);
    expect((await wrapsForActive(owner, groupId, [carla.id])).map((wrap) => wrap.epoch)).toEqual([1, 2]);
    const link = await inviteLinkArgs(owner, groupId, { maxUses: 1 });
    const { token } = await rpcDecoded(owner.client, "create_invite_link", link.args, decodeInviteLink);
    const linkJoiner = await createE2eeActor(diego);
    await expect(linkJoiner.joinByLink({ token, linkKey: link.linkKey })).resolves.toMatchObject({ groupId });
    await expectActorsAgree([owner, upgraded, linkJoiner], groupId, []);
    expect((await linkJoiner.sync(groupId)).members.get(diego.id)).toBe("accepted");
  });
});
