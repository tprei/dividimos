import {
AT, content, EXPENSE, GROUP, groupId, me, ME_ID, metadata, PEER, resetLedgerRefreshTest,
} from "./encrypted-ledger-refresh-test-support";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { generateSymmetricKeyBytes, importAeadKey } from "@/lib/e2ee/aead";
import { toPgBytea } from "@/lib/e2ee/bytes";
import { sealChat } from "@/lib/e2ee/chat-message";
import { generateIdentityKeyPair, importSigningKey } from "@/lib/e2ee/identity";
import type { SealedRoomSummary } from "@/lib/ledger/decode-sealed-room";
import { useAppStore } from "@/stores/app-store";
import type { AssignmentRoomSummary } from "@/types/assignment-room";
import type { LedgerEvent, LedgerPosition } from "@/types/ledger";
import { getAuthGeneration, rpc } from "./client";
import { LedgerError } from "./errors";
import { epochKey } from "./keyring";
import { settleAccountKeys } from "./keys";
import { loadLedgerConversation } from "./ledger-conversation-read";
import { loadLedgerActivity } from "./ledger-events";
import { loadContentVersions, resolveAuthorKeys } from "./ledger-read";
import { openListedRoomSummary } from "./sealed-room-summary";
beforeEach(resetLedgerRefreshTest);

describe("ledger events", () => {
  function event(id: number, position: LedgerPosition): LedgerEvent {
    return {
      id, groupId: GROUP, actorId: ME_ID, kind: "expense_created", expenseId: EXPENSE, settlementId: null,
      subjectUserId: null, payload: {}, createdAt: AT, actor: null, ledgerPosition: position,
    };
  }

  it("titles activity from the fold and pages past events it leaves out", async () => {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP)]);
    vi.mocked(rpc).mockResolvedValue([event(9, { seq: 3, versionNo: 1 }), event(7, { seq: 2, versionNo: 1 })]);
    await loadLedgerActivity();

    expect(rpc).toHaveBeenCalledWith("get_ledger_activity", { p_before_id: Number.MAX_SAFE_INTEGER, p_limit: 50 }, expect.any(Function));
    expect(loadContentVersions).toHaveBeenCalledWith(GROUP, [{ expenseId: EXPENSE, versionNo: 1 }]);
    expect(useAppStore.getState().activity).toMatchObject({
      items: [{ id: 9, expenseId: EXPENSE, expenseTitle: "Almoço" }], oldestId: 7, complete: true,
    });
  });

  it("keeps other groups' titles when one group's content is locked", async () => {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP), metadata(groupId(2))]);
    vi.mocked(loadContentVersions).mockImplementation(async (id: string) => {
      if (id === groupId(2)) throw new LedgerError("group_locked");
      return [{ groupId: GROUP, expenseId: EXPENSE, versionNo: 1, content: content("Almoço") }];
    });
    vi.mocked(rpc).mockResolvedValue([
      event(9, { seq: 3, versionNo: 1 }),
      { ...event(8, { seq: 3, versionNo: 1 }), groupId: groupId(2) },
    ]);
    await loadLedgerActivity();

    expect(useAppStore.getState().activity).toMatchObject({
      items: [{ id: 9, expenseTitle: "Almoço" }, { id: 8, expenseTitle: null }],
      complete: true,
    });
  });

  it("publishes a conversation page with its ledger events as store events", async () => {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP)]);
    vi.mocked(rpc).mockResolvedValue({
      messages: [], messageCursor: null, messagesComplete: true, events: [event(9, { seq: 3, versionNo: 1 })],
      eventCursor: { createdAt: AT, id: "9" }, eventsComplete: false, readWatermark: null,
    });
    await loadLedgerConversation(GROUP);
    expect(rpc).toHaveBeenCalledWith(
      "get_ledger_conversation",
      {
        p_group_id: GROUP,
        p_message_before_created_at: null,
        p_message_before_id: null,
        p_event_before_created_at: null,
        p_event_before_id: null,
        p_limit: 50,
        p_chat_version: 1,
      },
      expect.any(Function),
    );

    expect(useAppStore.getState().conversations[GROUP]).toMatchObject({
      events: [{ id: 9, expenseTitle: "Almoço" }], eventCursor: { createdAt: AT, id: "9" }, eventsComplete: false,
    });
  });

  it("pages a conversation from its cursors with the wire argument names", async () => {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP)]);
    vi.mocked(rpc).mockResolvedValue({
      messages: [], messageCursor: null, messagesComplete: true, events: [],
      eventCursor: null, eventsComplete: true, readWatermark: null,
    });

    await loadLedgerConversation(GROUP, {
      messageBefore: { createdAt: AT, id: "m1" },
      eventBefore: { createdAt: AT, id: "9" },
    });

    expect(rpc).toHaveBeenCalledWith(
      "get_ledger_conversation",
      {
        p_group_id: GROUP,
        p_message_before_created_at: AT,
        p_message_before_id: "m1",
        p_event_before_created_at: AT,
        p_event_before_id: 9,
        p_limit: 50,
        p_chat_version: 1,
      },
      expect.any(Function),
    );
  });

  it("opens messages only after the account's keys have loaded", async () => {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP)]);
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const author = await generateIdentityKeyPair();
    const envelope = await sealChat({
      scope: { groupId: GROUP, clientId: EXPENSE, senderId: PEER, senderGeneration: 1, epoch: 1 },
      key, signingKey: await importSigningKey(author.privatePkcs8), text: "Chego às 8",
    });
    vi.mocked(rpc).mockResolvedValue({
      messages: [{
        id: EXPENSE, clientId: EXPENSE, groupId: GROUP, senderId: PEER, createdAt: AT, sender: null, erased: false,
        epoch: 1, senderGeneration: 1, ct: toPgBytea(envelope.ct), commitment: toPgBytea(envelope.commitment),
        signature: toPgBytea(envelope.signature),
      }],
      messageCursor: null, messagesComplete: true, events: [], eventCursor: null, eventsComplete: true, readWatermark: null,
    });
    let ready = false;
    vi.mocked(settleAccountKeys).mockImplementationOnce(() => {
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(() => {
        ready = true;
        resolve();
      }, 1_000);
      return promise;
    });
    vi.mocked(resolveAuthorKeys).mockImplementation(async () => new Map(ready ? [[`${PEER}:1`, author.publicRaw]] : []));
    vi.mocked(epochKey).mockImplementation(async () => (ready ? key : null));

    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const loading = loadLedgerConversation(GROUP);
    await vi.advanceTimersByTimeAsync(1_000);
    await loading;

    expect(useAppStore.getState().conversations[GROUP].messages).toMatchObject([{ content: "Chego às 8" }]);
  });

  it("publishes a conversation's events untitled while their money is locked", async () => {
    useAppStore.getState().applyLedgerMetadata([metadata(GROUP)]);
    vi.mocked(loadContentVersions).mockRejectedValueOnce(new LedgerError("group_locked"));
    vi.mocked(rpc).mockResolvedValue({
      messages: [], messageCursor: null, messagesComplete: true, events: [event(9, { seq: 3, versionNo: 1 })],
      eventCursor: { createdAt: AT, id: "9" }, eventsComplete: false, readWatermark: null,
    });

    await loadLedgerConversation(GROUP);

    expect(useAppStore.getState().conversations[GROUP]).toMatchObject({
      events: [{ id: 9, expenseTitle: null }], eventsComplete: false,
    });
  });

  it("publishes rows and marks completeness only from a successful short page", async () => {
    vi.mocked(rpc).mockResolvedValueOnce([event(7, { seq: 3, versionNo: 1 })]);

    await loadLedgerActivity();

    expect(useAppStore.getState().activity).toMatchObject({
      items: [{ id: 7 }],
      complete: true,
      read: { status: "ready" },
    });
  });

  it("records the failure code and keeps existing rows", async () => {
    vi.mocked(rpc).mockResolvedValueOnce([event(7, { seq: 3, versionNo: 1 })]);
    await loadLedgerActivity();

    vi.mocked(rpc).mockRejectedValueOnce(new LedgerError("network"));
    await expect(loadLedgerActivity()).rejects.toThrow();

    expect(useAppStore.getState().activity).toMatchObject({
      items: [{ id: 7 }],
      read: { status: "error", code: "network" },
    });
  });

  it("ignores a result from the previous auth generation", async () => {
    const first = Promise.withResolvers<LedgerEvent[]>();
    const second = Promise.withResolvers<LedgerEvent[]>();
    vi.mocked(rpc).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const oldRead = loadLedgerActivity();
    vi.mocked(getAuthGeneration).mockReturnValue(2);
    const currentRead = loadLedgerActivity();

    first.reject(new LedgerError("network"));
    await oldRead;
    expect(useAppStore.getState().activity.read).toEqual({ status: "loading" });

    second.resolve([]);
    await currentRead;
    expect(useAppStore.getState().activity.read).toEqual({ status: "ready" });
  });

  it("keeps each room event's summary from the conversation page", async () => {
    const wire: SealedRoomSummary = {
      id: "50000000-0000-4000-8000-000000000001",
      groupId: GROUP,
      status: "closed",
      revision: 5,
      headerCt: new Uint8Array(),
      summaryCt: new Uint8Array(),
      itemCount: 0,
      ownedItemCount: 0,
      claimers: [],
      host: me,
      createdAt: AT,
      expenseId: null,
    };
    const summary: AssignmentRoomSummary = {
      id: wire.id,
      groupId: GROUP,
      status: "closed",
      revision: 5,
      locked: false,
      title: "Almoço",
      occurredOn: "2026-11-01",
      totalCents: 1000,
      host: me,
      createdAt: AT,
      itemCount: 0,
      ownedItemCount: 0,
      claimers: [],
      expenseId: null,
    };
    vi.mocked(openListedRoomSummary).mockResolvedValueOnce(summary);
    vi.mocked(rpc).mockResolvedValueOnce({
      messages: [],
      messageCursor: null,
      messagesComplete: true,
      events: [
        {
          ...event(9, { seq: 3, versionNo: 1 }),
          expenseId: null,
          kind: "assignment_room_opened",
          payload: { roomId: summary.id },
          assignmentRoom: wire,
        },
      ],
      eventCursor: null,
      eventsComplete: true,
      readWatermark: null,
    });

    await loadLedgerConversation(GROUP);

    expect(useAppStore.getState().assignmentRoomSummaries[summary.id]).toEqual(summary);
    expect(openListedRoomSummary).toHaveBeenCalledWith(wire);
  });
});
