import { describe, expect, it } from "vitest";
import { decodeLedgerConversation, decodeLedgerEvents, decodeMutationAck } from "@/lib/ledger/decode";
import { decodeExpenseAppendAck } from "@/lib/sync/ledger-append-args";
import { lunchExpense } from "@/test/e2ee-actor-fixtures";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import {
  acceptInvitation, createE2eeActor, createTestUsers, decodeRpcData, dmArgs, expectRpcError, rpcDecoded, withPg,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

const latest = Number.MAX_SAFE_INTEGER;
const payment = { fromKind: "user" as const, amountCents: 700, allowOverpay: false };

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
});
