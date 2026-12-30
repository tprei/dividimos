import { describe, expect, it } from "vitest";
import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { toPgBytea } from "@/shared/kernel/bytes";
import { sealChat } from "@/groups/infrastructure/message-format";
import { generateIdentityKeyPair, importSigningKey } from "@/keys/infrastructure/signing";
import { decodeSealedLedgerConversation } from "./conversation-wire";

const GROUP_ID = "00000000-0000-4000-8000-000000000001";
const SENDER_ID = "00000000-0000-4000-8000-000000000002";
const ROOM_ID = "00000000-0000-4000-8000-000000000003";
const SENDER = { id: SENDER_ID, handle: "ana", name: "Ana", avatarUrl: null, isBot: false };
const MESSAGE_AT = "2026-09-01T12:00:00.123456+00:00";
const ERASED_AT = "2026-09-01T12:00:00.123455+00:00";
const EVENT_AT = "2026-09-01T11:00:00+00:00";
const SCOPE = {
  groupId: GROUP_ID,
  clientId: "00000000-0000-4000-8000-000000000004",
  senderId: SENDER_ID,
  epoch: 3,
  senderGeneration: 2,
};
const ERASED_ROW = {
  id: "00000000-0000-4000-8000-000000000005",
  clientId: "00000000-0000-4000-8000-000000000006",
  groupId: GROUP_ID,
  senderId: SENDER_ID,
  createdAt: ERASED_AT,
  sender: SENDER,
  erased: true,
  epoch: null,
  senderGeneration: null,
  ct: null,
  commitment: null,
  signature: null,
};
const EVENT_BASE = {
  groupId: GROUP_ID,
  actorId: SENDER_ID,
  subjectUserId: null,
  settlementId: null,
  actor: SENDER,
};
const EXPENSE_EVENT = {
  ...EVENT_BASE,
  id: 41,
  kind: "expense_edited",
  expenseId: "00000000-0000-4000-8000-000000000007",
  payload: {},
  ledgerPosition: { seq: 10, versionNo: 2 },
  createdAt: EVENT_AT,
};
const ROOM_SUMMARY = {
  id: ROOM_ID,
  groupId: GROUP_ID,
  status: "open",
  revision: 3,
  headerCt: "\\x0a0b",
  summaryCt: "\\x0c0d",
  itemCount: 1,
  ownedItemCount: 0,
  claimers: [],
  host: SENDER,
  createdAt: "2026-09-01T11:00:00.500001+00:00",
  expenseId: null,
};
const DECODED_ROOM_SUMMARY = {
  id: ROOM_ID,
  groupId: GROUP_ID,
  status: "open",
  revision: 3,
  headerCt: new Uint8Array([0x0a, 0x0b]),
  summaryCt: new Uint8Array([0x0c, 0x0d]),
  itemCount: 1,
  ownedItemCount: 0,
  claimers: [],
  host: SENDER,
  createdAt: "2026-09-01T11:00:00.500001+00:00",
  expenseId: null,
};
const ROOM_EVENT = {
  ...EVENT_BASE,
  id: 42,
  kind: "assignment_room_opened",
  expenseId: null,
  payload: { roomId: ROOM_ID },
  ledgerPosition: null,
  createdAt: "2026-09-01T11:00:00.500002+00:00",
  assignmentRoom: ROOM_SUMMARY,
  assignmentRoomAccess: "joined",
};
const EMPTY_PAGE = {
  messages: [],
  messageCursor: null,
  messagesComplete: true,
  events: [],
  eventCursor: null,
  eventsComplete: true,
  readWatermark: null,
};
const MESSAGE_CURSOR = { id: ERASED_ROW.id, createdAt: ERASED_AT };
const EVENT_CURSOR = { id: EXPENSE_EVENT.id, createdAt: EVENT_AT };
const WATERMARK = { lastReadMessageId: ERASED_ROW.id, lastReadAt: ERASED_AT };

describe("decodeSealedLedgerConversation", () => {
  it("decodes a mixed page without opening the sealed row or losing a cursor", async () => {
    const identity = await generateIdentityKeyPair();
    const key = await importAeadKey(generateSymmetricKeyBytes());
    const signingKey = await importSigningKey(identity.privatePkcs8);
    const envelope = await sealChat({ scope: SCOPE, key, signingKey, text: "Vamos dividir?" });
    const live = {
      ...SCOPE,
      id: "00000000-0000-4000-8000-000000000008",
      createdAt: MESSAGE_AT,
      sender: SENDER,
      erased: false,
      ct: toPgBytea(envelope.ct),
      commitment: toPgBytea(envelope.commitment),
      signature: toPgBytea(envelope.signature),
    };
    const page = {
      messages: [live, ERASED_ROW],
      messageCursor: MESSAGE_CURSOR,
      messagesComplete: false,
      events: [ROOM_EVENT, EXPENSE_EVENT],
      eventCursor: EVENT_CURSOR,
      eventsComplete: false,
      readWatermark: WATERMARK,
    };

    expect(decodeSealedLedgerConversation(page)).toEqual({
      ok: true,
      value: {
        ...page,
        events: [{ ...ROOM_EVENT, assignmentRoom: DECODED_ROOM_SUMMARY }, EXPENSE_EVENT],
        messages: [
          { ...live, createdAt: "2026-09-01T12:00:00.123456Z" },
          { ...ERASED_ROW, createdAt: "2026-09-01T12:00:00.123455Z" },
        ],
        messageCursor: { id: ERASED_ROW.id, createdAt: "2026-09-01T12:00:00.123455Z" },
        eventCursor: { id: "41", createdAt: "2026-09-01T11:00:00.000000Z" },
        readWatermark: { lastReadMessageId: ERASED_ROW.id, lastReadAt: "2026-09-01T12:00:00.123455Z" },
      },
    });
  });

  it("accepts an exhausted page with no watermark", () => {
    expect(decodeSealedLedgerConversation(EMPTY_PAGE)).toEqual({ ok: true, value: EMPTY_PAGE });
  });

  it("rejects a clear row shape", () => {
    const clear = {
      id: ERASED_ROW.id,
      clientId: ERASED_ROW.clientId,
      groupId: GROUP_ID,
      senderId: SENDER_ID,
      createdAt: ERASED_AT,
      sender: SENDER,
      erased: false,
      content: "Mensagem antiga",
    };
    const page = { ...EMPTY_PAGE, messages: [clear] };

    expect(decodeSealedLedgerConversation(page)).toEqual({
      ok: false,
      issue: { code: "invalid_wire", path: ["messages", 0, "epoch"] },
    });
  });

  it.each([
    [
      "message cursor timestamp",
      { messageCursor: { ...MESSAGE_CURSOR, createdAt: "2026-09-01T12:00:00.1234557Z" } },
      ["messageCursor", "createdAt"],
    ],
    ["message cursor id", { messageCursor: { ...MESSAGE_CURSOR, id: 41 } }, ["messageCursor", "id"]],
    [
      "event cursor timestamp",
      { eventCursor: { ...EVENT_CURSOR, createdAt: "2026-09-01T11:00:00-03:00" } },
      ["eventCursor", "createdAt"],
    ],
    ["unsafe event cursor id", { eventCursor: { ...EVENT_CURSOR, id: 2 ** 53 } }, ["eventCursor", "id"]],
    ["event cursor id zero", { eventCursor: { ...EVENT_CURSOR, id: 0 } }, ["eventCursor", "id"]],
    ["string event cursor id", { eventCursor: { ...EVENT_CURSOR, id: "41" } }, ["eventCursor", "id"]],
    ["missing cursor key", { eventCursor: { createdAt: EVENT_AT } }, ["eventCursor", "id"]],
    ["extra cursor key", { messageCursor: { ...MESSAGE_CURSOR, epoch: 3 } }, ["messageCursor", "epoch"]],
    [
      "watermark timestamp",
      { readWatermark: { ...WATERMARK, lastReadAt: "2026-09-01T12:00:00" } },
      ["readWatermark", "lastReadAt"],
    ],
    [
      "watermark id",
      { readWatermark: { ...WATERMARK, lastReadMessageId: "" } },
      ["readWatermark", "lastReadMessageId"],
    ],
    ["extra watermark key", { readWatermark: { ...WATERMARK, id: ERASED_ROW.id } }, ["readWatermark", "id"]],
    ["completion flag", { eventsComplete: "true" }, ["eventsComplete"]],
    ["extra page key", { chatVersion: 1 }, ["chatVersion"]],
    ["extra message key", { messages: [{ ...ERASED_ROW, content: null }] }, ["messages", 0, "content"]],
    ["extra event key", { events: [{ ...EXPENSE_EVENT, expenseTitle: "Jantar" }] }, ["events", 0, "expenseTitle"]],
    ["constructor event key", { events: [{ ...EXPENSE_EVENT, constructor: 1 }] }, ["events", 0, "constructor"]],
    ["array event payload", { events: [{ ...EXPENSE_EVENT, payload: [] }] }, ["events", 0, "payload"]],
    ["null event payload", { events: [{ ...EXPENSE_EVENT, payload: null }] }, ["events", 0, "payload"]],
    [
      "undefined ledger position",
      { events: [{ ...EXPENSE_EVENT, ledgerPosition: undefined }] },
      ["events", 0, "ledgerPosition"],
    ],
    ["unknown event kind", { events: [{ ...EXPENSE_EVENT, kind: "nope" }] }, ["events", 0, "kind"]],
    [
      "null room access",
      { events: [{ ...ROOM_EVENT, assignmentRoomAccess: null }] },
      ["events", 0, "assignmentRoomAccess"],
    ],
    [
      "bad ledger position",
      { events: [{ ...EXPENSE_EVENT, ledgerPosition: { seq: 10 } }] },
      ["events", 0, "ledgerPosition", "versionNo"],
    ],
    [
      "invalid room summary",
      { events: [{ ...ROOM_EVENT, assignmentRoom: { ...ROOM_SUMMARY, status: "draft" } }] },
      ["events", 0, "assignmentRoom", "status"],
    ],
    [
      "invalid room access",
      { events: [{ ...ROOM_EVENT, assignmentRoomAccess: "host" }] },
      ["events", 0, "assignmentRoomAccess"],
    ],
  ] as const)("rejects %s at the nested wire path", (_label, patch, path) => {
    expect(decodeSealedLedgerConversation({ ...EMPTY_PAGE, ...patch }, ["conversation"])).toEqual({
      ok: false,
      issue: { code: "invalid_wire", path: ["conversation", ...path] },
    });
  });

  it("drops explicit undefined room fields instead of keeping their keys", () => {
    const page = {
      ...EMPTY_PAGE,
      events: [{ ...EXPENSE_EVENT, assignmentRoom: undefined, assignmentRoomAccess: undefined }],
    };
    expect(decodeSealedLedgerConversation(page)).toStrictEqual({
      ok: true,
      value: { ...EMPTY_PAGE, events: [EXPENSE_EVENT] },
    });
  });
});
