import { describe, expect, it } from "vitest";
import { toPgBytea } from "@/lib/e2ee/bytes";
import type { GuestClaimPreview } from "@/lib/e2ee/claim-preview";
import {
  decodeIssuedLedgerClaim, decodeLedgerConversation, decodeLedgerEvents, decodeMutationAck,
} from "@/lib/ledger/decode";
import { decodeExpenseAppendAck } from "@/lib/sync/ledger-append-args";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { lunchExpense, lunchExpenseWithGuest } from "@/test/e2ee-actor-fixtures";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import {
  acceptInvitation, createE2eeActor, createExpense, createTestUsers, decodeRpcData, dmArgs, equalSplitPayload,
  expectRpcError, rpcDecoded, withPg,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

const latest = Number.MAX_SAFE_INTEGER;
const payment = { fromKind: "user" as const, amountCents: 700, allowOverpay: false };
const claimPreview: GuestClaimPreview = { v: 1, displayName: "Convidada", expenseTitle: "Almoço", shareCents: 800 };

async function plaintextFacts(groupId: string) {
  const { rows } = await withPg((db) => db.query(
    `SELECT g.ledger_version::text AS ledger_version,
       (SELECT count(*)::int FROM public.group_events WHERE group_id = g.id) AS events,
       (SELECT count(*)::int FROM public.expense_versions v JOIN public.expenses e ON e.id = v.expense_id
         WHERE e.group_id = g.id) AS versions,
       (SELECT array_agg(e.status::text ORDER BY e.id) FROM public.expenses e WHERE e.group_id = g.id) AS expenses,
       (SELECT array_agg(s.status::text ORDER BY s.id) FROM public.settlements s WHERE s.group_id = g.id) AS settlements
     FROM public.groups g WHERE g.id = $1`, [groupId]));
  return rows[0];
}

describe.skipIf(!isIntegrationTestReady)("closed DM writes", () => {
  it("keeps a closed conversation's facts readable and replayable, and refuses new writes", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const [owner, peer, outsider] = await Promise.all([ana, bruno, carla].map(createE2eeActor));
    const { groupId } = await rpcDecoded(owner.client, "get_or_create_dm", await dmArgs(ana, bruno.id), decodeMutationAck);
    await acceptInvitation(bruno, groupId);

    const meal = lunchExpense(groupId, [ana.id, bruno.id]);
    const settlementWrite = {
      groupId, settlementId: crypto.randomUUID(), operationId: crypto.randomUUID(),
      fromId: bruno.id, toUserId: ana.id, ...payment,
    };
    const chatClientId = crypto.randomUUID();
    const sent = await peer.client.rpc("send_message", {
      p_client_id: chatClientId, p_group_id: groupId, p_content: "Valeu",
    });
    expect(sent.error).toBeNull();

    const created = await owner.createExpense(meal);
    const settled = await peer.recordSettlement(settlementWrite);

    await withPg((db) => db.query(
      "UPDATE public.groups SET dm_closed_at = now() WHERE id = $1 AND kind = 'dm'", [groupId]));

    const snapshot = async () => actorRpcValue(
      await peer.client.rpc("get_ledger_activity", { p_before_id: latest }), decodeLedgerEvents);
    const activity = await snapshot();
    expect(activity.slice(0, 2)).toEqual([
      expect.objectContaining({ id: settled.eventId, kind: "settlement_recorded", settlementId: settlementWrite.settlementId }),
      expect.objectContaining({ id: created.eventId, kind: "expense_created", expenseId: meal.expenseId }),
    ]);
    const conversation = actorRpcValue(
      await owner.client.rpc("get_ledger_conversation", { p_group_id: groupId }), decodeLedgerConversation);
    expect(conversation.events.map(({ kind }) => kind)).toContain("settlement_recorded");
    await expectActorsAgree([owner, peer], groupId);

    const replayedExpense = await owner.client.rpc("append_expense_version", (await owner.prepareExpense(meal)).args);
    expect(replayedExpense.error).toBeNull();
    expect(decodeRpcData("append_expense_version", replayedExpense.data, decodeExpenseAppendAck))
      .toMatchObject({ ledgerVersion: created.ledgerVersion, eventId: null });
    expect(await peer.recordSettlement(settlementWrite))
      .toMatchObject({ ledgerVersion: settled.ledgerVersion, eventId: null });
    const chatReplay = await peer.client.rpc("send_message", {
      p_client_id: chatClientId, p_group_id: groupId, p_content: "Valeu",
    });
    expect(chatReplay.error).toBeNull();
    expect(chatReplay.data).toEqual(sent.data);

    expect(await expectRpcError(owner.client.rpc("append_expense_version", {
      ...(await owner.prepareExpense(lunchExpense(groupId, [ana.id, bruno.id]))).args,
    }))).toBe("dm_closed");
    expect(await expectRpcError(peer.client.rpc("append_settlement", {
      ...(await peer.prepareSettlement({
        groupId, settlementId: crypto.randomUUID(), operationId: crypto.randomUUID(),
        fromId: bruno.id, toUserId: ana.id, ...payment,
      })).args,
    }))).toBe("dm_closed");
    expect(await expectRpcError(owner.client.rpc("append_settlement_void", {
      ...(await owner.prepareVoid(settlementWrite)).args,
    }))).toBe("dm_closed");
    expect(await expectRpcError(peer.client.rpc("send_message", {
      p_client_id: crypto.randomUUID(), p_group_id: groupId, p_content: "Depois do fecho",
    }))).toBe("dm_closed");
    expect(await expectRpcError(outsider.client.rpc("send_message", {
      p_client_id: crypto.randomUUID(), p_group_id: groupId, p_content: "Não sou membro",
    }))).toBe("not_a_member");

    expect(await snapshot()).toEqual(activity);
    await expectActorsAgree([owner, peer], groupId);
    const { rows } = await withPg((db) => db.query<{ count: string }>(
      "SELECT count(*)::text FROM public.chat_messages WHERE group_id = $1", [groupId]));
    expect(Number(rows[0]?.count)).toBe(1);
  });

  it("refuses new plaintext writes to a closed DM, acknowledges their replays and still records reads", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const [owner, peer] = await Promise.all([ana, bruno].map(createE2eeActor));
    const { groupId } = await rpcDecoded(owner.client, "get_or_create_dm", await dmArgs(ana, bruno.id), decodeMutationAck);
    await acceptInvitation(bruno, groupId);

    const payload = equalSplitPayload([ana.id, bruno.id], 1000);
    const bill = { groupId, clientId: crypto.randomUUID(), totalCents: 1000, payload };
    const kept = await createExpense(ana, bill);
    const removed = await createExpense(ana, { groupId, totalCents: 1000, payload });
    await rpcDecoded(owner.client, "delete_expense", { p_expense_id: removed.expenseId }, decodeMutationAck);
    const pix = {
      p_operation_id: crypto.randomUUID(), p_group_id: groupId,
      p_from_user_id: bruno.id, p_to_user_id: ana.id, p_amount_cents: 300,
    };
    const paid = await rpcDecoded(peer.client, "record_settlement", pix, decodeMutationAck);
    const settlementId = paid.settlementId;
    if (!settlementId) throw new Error("record_settlement acknowledged no settlement id");
    const message = await peer.client.rpc("send_message", {
      p_client_id: crypto.randomUUID(), p_group_id: groupId, p_content: "Paguei",
    });
    expect(message.error).toBeNull();
    const { rows: [sent] } = await withPg((db) => db.query<{ id: string }>(
      "SELECT id FROM public.chat_messages WHERE group_id = $1 AND sender_id = $2", [groupId, bruno.id]));

    await withPg((db) => db.query(
      "UPDATE public.groups SET dm_closed_at = now() WHERE id = $1 AND kind = 'dm'", [groupId]));
    const before = await plaintextFacts(groupId);

    expect(await createExpense(ana, bill)).toMatchObject({ expenseId: kept.expenseId, eventId: null });
    expect(await rpcDecoded(peer.client, "record_settlement", pix, decodeMutationAck))
      .toMatchObject({ settlementId, eventId: null });

    await expect(createExpense(ana, { groupId, totalCents: 1000, payload })).rejects.toThrow("dm_closed");
    expect(await expectRpcError(owner.client.rpc("edit_expense", {
      p_expense_id: kept.expenseId, p_expected_version_no: kept.versionNo, p_occurred_on: "2026-11-26",
      p_title: "Almoço editado", p_merchant_name: "", p_expense_type: "single_amount",
      p_total_cents: 1000, p_service_fee_bps: 0, p_fixed_fee_cents: 0, p_payload: payload,
    }))).toBe("dm_closed");
    expect(await expectRpcError(owner.client.rpc("delete_expense", { p_expense_id: kept.expenseId }))).toBe("dm_closed");
    expect(await expectRpcError(owner.client.rpc("restore_expense", { p_expense_id: removed.expenseId }))).toBe("dm_closed");
    expect(await expectRpcError(peer.client.rpc("record_settlement", { ...pix, p_operation_id: crypto.randomUUID() })))
      .toBe("dm_closed");
    expect(await expectRpcError(owner.client.rpc("void_settlement", { p_settlement_id: settlementId }))).toBe("dm_closed");

    const read = await owner.client.rpc("mark_read", { p_group_id: groupId, p_last_read_message_id: sent.id });
    expect(read.error).toBeNull();
    const { rows: reads } = await withPg((db) => db.query<{ last_read_message_id: string }>(
      "SELECT last_read_message_id FROM public.conversation_reads WHERE group_id = $1 AND user_id = $2", [groupId, ana.id]));
    expect(reads).toEqual([{ last_read_message_id: sent.id }]);
    expect(await plaintextFacts(groupId)).toEqual(before);
  });

  it("refuses guest claims that would bring the decliner back into the closed DM", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const [owner, decliner] = await Promise.all([ana, bruno].map(createE2eeActor));
    const { groupId } = await rpcDecoded(owner.client, "get_or_create_dm", await dmArgs(ana, bruno.id), decodeMutationAck);
    const guestId = crypto.randomUUID();
    await owner.createExpense(lunchExpenseWithGuest({ groupId, payerId: ana.id, guestId }));
    const plain = await createExpense(ana, {
      groupId, totalCents: 1000,
      payload: {
        items: [], itemAssignments: null, shares: [500, 500], payers: [{ participantIndex: 0, amountCents: 1000 }],
        participants: [{ kind: "user", userId: ana.id }, { kind: "guest", displayName: "Bruno convidado" }],
      },
    });
    const { rows: [plainGuest] } = await withPg((db) => db.query<{ id: string }>(
      "SELECT id FROM public.guests WHERE expense_id = $1", [plain.expenseId]));
    const { sealed } = await owner.sealLinkKeyring(groupId);
    const plainClaim = await rpcDecoded(owner.client, "create_guest_claim_token", {
      p_guest_id: plainGuest.id, p_sealed_keyring: toPgBytea(sealed),
    }, decodeIssuedLedgerClaim);

    await rpcDecoded(decliner.client, "decline_invitation", { p_group_id: groupId }, decodeMutationAck);
    const ledgerClaim = await (await prepareActorClaim(owner, {
      groupId, guestId, versionNo: 1, epoch: 1, preview: claimPreview,
    })).send();

    expect(await expectRpcError(decliner.client.rpc("redeem_ledger_guest_claim", { p_token: ledgerClaim.token })))
      .toBe("dm_closed");
    expect(await expectRpcError(decliner.client.rpc("claim_guest", { p_token: plainClaim.token }))).toBe("dm_closed");
    const { rows: [state] } = await withPg((db) => db.query(
      `SELECT g.dm_closed_at IS NOT NULL AS closed,
         (SELECT array_agg(gm.user_id::text) FROM public.group_members gm WHERE gm.group_id = g.id) AS members,
         (SELECT claimed_by FROM public.ledger_guests WHERE id = $2) AS ledger_claimed_by,
         (SELECT claimed_by FROM public.guests WHERE id = $3) AS plain_claimed_by
       FROM public.groups g WHERE g.id = $1`, [groupId, guestId, plainGuest.id]));
    expect(state).toEqual({ closed: true, members: [ana.id], ledger_claimed_by: null, plain_claimed_by: null });
  });
});
