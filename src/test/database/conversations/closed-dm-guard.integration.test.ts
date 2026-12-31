import { describe, expect, it } from "vitest";
import { decodeLedgerEvents } from "@/conversations/infrastructure/event-wire";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { decodeExpenseAppendAck } from "@/ledger/infrastructure/append-wire";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { closeDm, createDm, lunchExpense, lunchExpenseWithGuest, splitExpense } from "@/test/e2ee-actor-fixtures";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import {
  deniedFixtureProbe,
  invokeFixtureMessage,
  readFixtureConversation,
  sealFixtureMessage,
  sendFixtureMessage,
  sendSealedFixture,
} from "@/test/chat-fixture";
import {
  acceptInvitation,
  createE2eeActor,
  createTestUsers,
  decodeRpcData,
  expectRpcError,
  queryRows,
  rpcDecoded,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

const latest = Number.MAX_SAFE_INTEGER;
const payment = { fromKind: "user" as const, amountCents: 700, allowOverpay: false };
const claimPreview = { displayName: "Convidada", expenseTitle: "Almoço", shareCents: 800 };

async function signedStorage(groupId: string) {
  const [stored] = await queryRows(
    `SELECT g.ledger_version::text AS ledger_version,
       (SELECT count(*)::int FROM public.group_events WHERE group_id = g.id) AS events,
       (SELECT jsonb_agg(to_jsonb(v) ORDER BY v.seq) FROM public.ledger_expense_versions v WHERE v.group_id = g.id) AS versions,
       (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM public.ledger_expenses e WHERE e.group_id = g.id) AS expenses,
       (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM public.ledger_settlements s WHERE s.group_id = g.id) AS settlements
     FROM public.groups g WHERE g.id = $1`,
    [groupId],
  );
  return stored;
}

describe.skipIf(!isIntegrationTestReady)("closed DM writes", () => {
  it("keeps a closed conversation's facts readable and replayable, and refuses new writes", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const [owner, peer, outsider] = await Promise.all([ana, bruno, carla].map(createE2eeActor));
    const groupId = await createDm(ana, bruno.id);
    await acceptInvitation(bruno, groupId);

    const meal = lunchExpense(groupId, [ana.id, bruno.id]);
    const settlementWrite = {
      groupId,
      settlementId: crypto.randomUUID(),
      operationId: crypto.randomUUID(),
      fromId: bruno.id,
      toUserId: ana.id,
      ...payment,
    };
    const valeu = await sealFixtureMessage(bruno, { groupId, text: "Valeu" });
    const sent = await sendSealedFixture(bruno, valeu);

    const created = await owner.createExpense(meal);
    const settled = await peer.recordSettlement(settlementWrite);

    await closeDm(groupId);

    const snapshot = async () =>
      actorRpcValue(await peer.client.rpc("get_ledger_activity", { p_before_id: latest }), decodeLedgerEvents);
    const activity = await snapshot();
    expect(activity.slice(0, 2)).toEqual([
      expect.objectContaining({
        id: settled.eventId,
        kind: "settlement_recorded",
        settlementId: settlementWrite.settlementId,
      }),
      expect.objectContaining({ id: created.eventId, kind: "expense_created", expenseId: meal.expenseId }),
    ]);
    const conversation = await readFixtureConversation(owner.client, groupId);
    expect(conversation.events.map(({ kind }) => kind)).toContain("settlement_recorded");
    await expectActorsAgree([owner, peer], groupId);

    const replayedExpense = await owner.client.rpc("append_expense_version", (await owner.prepareExpense(meal)).args);
    expect(replayedExpense.error).toBeNull();
    expect(decodeRpcData("append_expense_version", replayedExpense.data, decodeExpenseAppendAck)).toMatchObject({
      ledgerVersion: created.ledgerVersion,
      eventId: null,
    });
    expect(await peer.recordSettlement(settlementWrite)).toMatchObject({
      ledgerVersion: settled.ledgerVersion,
      eventId: null,
    });
    const chatReplay = await sendSealedFixture(bruno, valeu);
    expect(chatReplay).toEqual(sent);

    const lateMeal = await owner.prepareExpense(lunchExpense(groupId, [ana.id, bruno.id]));
    expect(await expectRpcError(owner.client.rpc("append_expense_version", lateMeal.args))).toBe("dm_closed");
    const latePayment = await peer.prepareSettlement({
      ...settlementWrite,
      settlementId: crypto.randomUUID(),
      operationId: crypto.randomUUID(),
    });
    expect(await expectRpcError(peer.client.rpc("append_settlement", latePayment.args))).toBe("dm_closed");
    const lateVoid = await owner.prepareVoid(settlementWrite);
    expect(await expectRpcError(owner.client.rpc("append_settlement_void", lateVoid.args))).toBe("dm_closed");
    const closedSend = await sealFixtureMessage(bruno, { groupId, text: "Depois do fecho" });
    expect(await expectRpcError(invokeFixtureMessage(peer.client, closedSend.args))).toBe("dm_closed");
    const outsiderProbe = await deniedFixtureProbe(carla, groupId);
    expect(await expectRpcError(invokeFixtureMessage(outsider.client, outsiderProbe))).toBe("not_a_member");

    expect(await snapshot()).toEqual(activity);
    await expectActorsAgree([owner, peer], groupId);
    expect(
      await queryRows("SELECT count(*)::int AS messages FROM public.chat_messages WHERE group_id = $1", [groupId]),
    ).toEqual([{ messages: 1 }]);
  });

  it("refuses new signed writes to a closed DM, acknowledges their replays and still records reads", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const [owner, peer] = await Promise.all([ana, bruno].map(createE2eeActor));
    const groupId = await createDm(ana, bruno.id);
    await acceptInvitation(bruno, groupId);

    const bill = splitExpense(groupId, [ana.id, bruno.id], [500, 500]);
    const keptWrite = await owner.prepareExpense(bill);
    const kept = await keptWrite.send();
    const removed = await owner.createExpense(splitExpense(groupId, [ana.id, bruno.id], [500, 500]));
    await owner.deleteExpense({ groupId, expenseId: removed.expenseId });
    const pix = {
      groupId,
      settlementId: crypto.randomUUID(),
      operationId: crypto.randomUUID(),
      fromKind: "user" as const,
      fromId: bruno.id,
      toUserId: ana.id,
      amountCents: 300,
      allowOverpay: false,
    };
    const paidWrite = await peer.prepareSettlement(pix);
    const { settlementId } = await paidWrite.send();
    await sendFixtureMessage(bruno, { groupId, text: "Paguei" });
    const [sent] = await queryRows<{ id: string }>(
      "SELECT id FROM public.chat_messages WHERE group_id = $1 AND sender_id = $2",
      [groupId, bruno.id],
    );

    await closeDm(groupId);
    const before = await signedStorage(groupId);

    expect(await keptWrite.send()).toMatchObject({ expenseId: kept.expenseId, eventId: null });
    expect(await paidWrite.send()).toMatchObject({ settlementId, eventId: null });

    await expect(owner.createExpense(splitExpense(groupId, [ana.id, bruno.id], [500, 500]))).rejects.toMatchObject({
      code: "dm_closed",
    });
    const edit = await owner.prepareEdit({
      groupId,
      expenseId: kept.expenseId,
      expectedVersionNo: kept.versionNo,
      header: { ...bill.header, title: "Almoço editado" },
      payload: bill.payload,
    });
    expect(await expectRpcError(owner.client.rpc("append_expense_version", edit.args))).toBe("dm_closed");
    const deletion = await owner.prepareDeletion({ groupId, expenseId: kept.expenseId });
    expect(await expectRpcError(owner.client.rpc("append_expense_version", deletion.args))).toBe("dm_closed");
    const restore = await owner.prepareRestore({ groupId, expenseId: removed.expenseId });
    expect(await expectRpcError(owner.client.rpc("append_expense_version", restore.args))).toBe("dm_closed");
    const repeat = await peer.prepareSettlement({
      ...pix,
      settlementId: crypto.randomUUID(),
      operationId: crypto.randomUUID(),
    });
    expect(await expectRpcError(peer.client.rpc("append_settlement", repeat.args))).toBe("dm_closed");
    const voided = await owner.prepareVoid({ groupId, settlementId });
    expect(await expectRpcError(owner.client.rpc("append_settlement_void", voided.args))).toBe("dm_closed");

    const read = await owner.client.rpc("mark_read", { p_group_id: groupId, p_last_read_message_id: sent.id });
    expect(read.error).toBeNull();
    expect(
      await queryRows(
        "SELECT last_read_message_id FROM public.conversation_reads WHERE group_id = $1 AND user_id = $2",
        [groupId, ana.id],
      ),
    ).toEqual([{ last_read_message_id: sent.id }]);
    expect(await signedStorage(groupId)).toEqual(before);
  });

  it("refuses guest claims that would bring the decliner back into the closed DM", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const [owner, decliner] = await Promise.all([ana, bruno].map(createE2eeActor));
    const groupId = await createDm(ana, bruno.id);
    const guestId = crypto.randomUUID();
    await owner.createExpense(lunchExpenseWithGuest({ groupId, payerId: ana.id, guestId }));
    const otherGuestId = crypto.randomUUID();
    await owner.createExpense(lunchExpenseWithGuest({ groupId, payerId: ana.id, guestId: otherGuestId }));

    const claimOf = (claimedGuestId: string) =>
      prepareActorClaim(owner, {
        groupId,
        guestId: claimedGuestId,
        versionNo: 1,
        epoch: 1,
        preview: claimPreview,
      });
    const ledgerClaim = await (await claimOf(guestId)).send();
    const otherClaim = await (await claimOf(otherGuestId)).send();

    await rpcDecoded(decliner.client, "decline_invitation", { p_group_id: groupId }, decodeMutationAck);

    for (const { token } of [ledgerClaim, otherClaim]) {
      expect(await expectRpcError(decliner.client.rpc("redeem_ledger_guest_claim", { p_token: token }))).toBe(
        "invalid_token",
      );
    }
    const lateClaim = await claimOf(guestId);
    expect(await expectRpcError(owner.client.rpc("issue_ledger_guest_claim", lateClaim.args))).toBe("dm_closed");
    const [state] = await queryRows(
      `SELECT g.dm_closed_at IS NOT NULL AS closed,
         (SELECT array_agg(gm.user_id::text) FROM public.group_members gm WHERE gm.group_id = g.id) AS members,
         (SELECT claimed_by FROM public.ledger_guests WHERE id = $2) AS ledger_claimed_by,
         (SELECT claimed_by FROM public.ledger_guests WHERE id = $3) AS other_claimed_by
       FROM public.groups g WHERE g.id = $1`,
      [groupId, guestId, otherGuestId],
    );
    expect(state).toEqual({ closed: true, members: [ana.id], ledger_claimed_by: null, other_claimed_by: null });
  });
});
