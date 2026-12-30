import {
  account,
  CREATED_AT,
  epochKey,
  EXPENSE,
  fakeLedger,
  GROUP,
  ME as IARA,
  OTHER as DANTE,
  resetLedgerWriteTest,
  respondWith,
} from "@/test/ledger-write-test-support";
import { beforeEach, expect, it, vi } from "vitest";
import { appendExpenseEdit } from "@/expenses/application/change-expense";
import { useDraftStore } from "@/expenses/application/draft-store";
import { sealRoomExpenseVersion } from "@/expenses/application/room-expense-version";
import { buildExpensePayload, withoutBystanders } from "@/expenses/domain/draft-to-expense";
import type { GroupMember } from "@/groups/domain/group";
import type { SealedGroupLedgerMetadata } from "@/groups/infrastructure/group-metadata-wire";
import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { loadExpenseHistory, loadLedger, loadLedgerThrough } from "@/ledger/application/load-ledger";
import { newEditIntent } from "@/ledger/application/write-intent";
import type { DecryptedExpenseVersion, DecryptedGuestClaim, DecryptedMembership } from "@/ledger/domain/facts";
import { applyFact, foldGroupLedger, type GroupLedgerState } from "@/ledger/domain/fold";
import { balancesOf } from "@/ledger/domain/group-balances";
import { expenseDetailOf } from "@/ledger/domain/ledger-views";
import type { ExpenseVersionArgs } from "@/ledger/infrastructure/append-wire";
import { openExpenseMoney, sealExpenseVersion } from "@/ledger/infrastructure/fact-envelope";
import { readCachedEnvelopes } from "@/ledger/infrastructure/ledger-cache";
import type { Person } from "@/people/domain/person";
import { planRoomFinalize } from "@/rooms/domain/room-bill";
import { openRoomBill, sealRoomBill } from "@/rooms/infrastructure/room-bill-format";
import { sealRoomOwnerKey } from "@/rooms/infrastructure/room-key";
import { rpc } from "@/shared/backend/rpc";
import { fromPgBytea, toPgBytea } from "@/shared/kernel/bytes";
import { expenseEnvelopeFromArgs } from "@/test/ledger-expense-write-test-support";
import { fixtureClaim, fixtureItem, fixturePerson, fixtureRoom } from "@/test/room-domain-fixtures";
import { prepareRoomExpenseVersion } from "./room-expense-version";

const QUIM = "99999999-9999-4999-8999-999999999999";
const ROOM = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const [IARA_SLOT, DANTE_SLOT, QUIM_SLOT] = [1, 2, 3].map((n) => `bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb${n}`);
const [RICE, SOAP] = [1, 2].map((n) => `cccccccc-cccc-4ccc-8ccc-ccccccccccc${n}`);
const FLATMATES: readonly (readonly [slot: string, person: Person])[] = [
  [IARA_SLOT, { id: IARA, handle: "iara", name: "Iara Prado", avatarUrl: null, isBot: false }],
  [DANTE_SLOT, { id: DANTE, handle: "dante", name: "Dante Sá", avatarUrl: null, isBot: false }],
  [QUIM_SLOT, { id: QUIM, handle: "quim", name: "Quim Rocha", avatarUrl: null, isBot: false }],
];
const MEMBERS = FLATMATES.map(([, user]): GroupMember => ({
  groupId: GROUP,
  userId: user.id,
  status: "accepted",
  invitedBy: null,
  acceptedAt: CREATED_AT,
  user,
}));
const METADATA: SealedGroupLedgerMetadata = {
  group: {
    id: GROUP,
    kind: "group",
    creatorId: IARA,
    dmUserA: null,
    dmUserB: null,
    ledgerVersion: 4,
    createdAt: CREATED_AT,
  },
  dmCounterparty: null,
  dmState: "normal",
  members: MEMBERS,
  lastEventId: 4,
  unreadCount: 0,
  lastMessage: null,
  lastActivityAt: CREATED_AT,
  archivedAt: null,
  financialHistorySharedAt: null,
  formerMembers: [],
  profile: { epoch: 1, revision: 1, ct: "\\x0102" },
};

const netsOf = (state: GroupLedgerState) =>
  Object.fromEntries(balancesOf(state).map(({ participantId, netCents }) => [participantId, netCents]));

/**
 * Market delivery of R$ 54,31 with a R$ 9,99 delivery fee: Iara paid and marked nothing for herself.
 * A `claimer` was in the room without an account and claimed that part once it was recorded.
 */
async function recordMarketRoom({
  rice = 3_147,
  soap = 1_285,
  delivery = 999,
  claimer,
}: {
  rice?: number;
  soap?: number;
  delivery?: number;
  claimer?: string;
} = {}) {
  const totalCents = rice + soap + delivery;
  const plan = planRoomFinalize(
    {
      role: "host",
      groupTarget: { kind: "existing", groupId: GROUP },
      participantRefs: [],
      room: fixtureRoom({
        id: ROOM,
        status: "closed",
        title: "Mercado de março",
        occurredOn: "2026-03-09",
        selfParticipantId: IARA_SLOT,
        fixedFeeCents: delivery,
        totalCents,
        items: [
          fixtureItem(RICE, 0, { description: "Arroz", unitPriceCents: rice, totalPriceCents: rice }),
          fixtureItem(SOAP, 1, { description: "Sabão", unitPriceCents: soap, totalPriceCents: soap }),
        ],
        participants: FLATMATES.map(([slot, { name }], index) => fixturePerson(slot, index, { displayName: name })),
        claims: [fixtureClaim(RICE, DANTE_SLOT), fixtureClaim(SOAP, QUIM_SLOT)],
      }),
    },
    FLATMATES.map(([roomParticipantId, { id }]) => ({ roomParticipantId, userId: id === claimer ? null : id })),
    [{ participantIndex: 0, amountCents: totalCents }],
  );
  const guestIds = plan.bindings.filter(({ kind }) => kind === "guest").map(({ participantId }) => participantId);
  const roomKeyBytes = generateSymmetricKeyBytes();
  const roomKey = await importAeadKey(roomKeyBytes);
  const envelope = await sealExpenseVersion({
    metadata: {
      kind: "expense_version",
      seq: 4,
      groupId: GROUP,
      expenseId: EXPENSE,
      versionNo: 1,
      authorId: IARA,
      authorGeneration: 1,
      epoch: 1,
      schemaVersion: 1,
      lifecycle: "active",
      participantUserIds: [IARA, DANTE, QUIM].filter((id) => id !== claimer).sort(),
      guestIds,
      createdAt: CREATED_AT,
    },
    money: plan.money,
    content: plan.content,
    epochKey,
    signingKey: account.signingKey,
    prevHash: new Uint8Array(32),
  });
  const first = await openExpenseMoney(envelope, epochKey, account.identityPublicRaw);
  const joined = MEMBERS.map(({ userId }, index): DecryptedMembership => ({
    kind: "membership",
    seq: index + 1,
    groupId: GROUP,
    userId,
    change: "accepted",
    createdAt: CREATED_AT,
  }));
  const claims =
    claimer === undefined
      ? []
      : guestIds.map((guestId): DecryptedGuestClaim => ({
          kind: "guest_claim",
          seq: 5,
          groupId: GROUP,
          guestId,
          userId: claimer,
          createdAt: CREATED_AT,
        }));
  const state = foldGroupLedger(GROUP, [...joined, first, ...claims]);
  const editSeq = state.lastSeq + 1;
  const contents = new Map([[1, plan.content]]);
  vi.mocked(loadLedger).mockResolvedValue(fakeLedger(state));
  vi.mocked(readCachedEnvelopes).mockResolvedValue([envelope]);
  vi.mocked(loadExpenseHistory).mockResolvedValue({
    versions: [first],
    contents,
    contentHashes: new Map([[1, envelope.contentHash]]),
    chainValid: true,
  });

  let edited: { state: GroupLedgerState; version: DecryptedExpenseVersion } | null = null;
  vi.mocked(loadLedgerThrough).mockImplementation(async () => {
    const { p_version: args } = roomAppend();
    const second = await openExpenseMoney(
      {
        ...(await expenseEnvelopeFromArgs(args, {
          versionNo: 2,
          lifecycle: "active",
          participantUserIds: args.p_participant_user_ids,
        })),
        seq: editSeq,
      },
      epochKey,
      account.identityPublicRaw,
    );
    edited = { state: applyFact(state, second), version: second };
    return fakeLedger(edited.state);
  });
  const ownerKeyCt = await sealRoomOwnerKey({
    roomId: ROOM,
    hostUserId: IARA,
    roomKey: roomKeyBytes,
    ownerKey: account.selfDataKey,
  });
  const initialBill = await sealRoomBill({ ...plan, roomId: ROOM, key: roomKey });
  respondWith({
    get_assignment_room_key: () => ({ kind: "owner", ct: toPgBytea(ownerKeyCt) }),
    get_assignment_room_initial_bill: () => toPgBytea(initialBill),
    get_group_ledger_metadata: () => METADATA,
    append_room_expense_version: () => ({ expenseId: EXPENSE, versionNo: 2, ledgerVersion: editSeq, eventId: 9 }),
  });
  const detail = expenseDetailOf({
    state,
    contents: new Map([[EXPENSE, contents]]),
    expenseId: EXPENSE,
    meta: {
      group: { id: GROUP, name: "Apê 71", kind: "group" },
      profiles: new Map(FLATMATES.map(([, person]) => [person.id, person])),
      guestClaimLinkGenerations: new Map(),
      versions: new Map(),
    },
  });
  if (detail === null) throw new Error("the recorded room bill did not open");
  return { detail, state, roomKey, editedLedger: () => edited };
}

function roomAppend(): { p_version: ExpenseVersionArgs; p_room_bill_ct: string } {
  const sent = vi.mocked(rpc).mock.calls.find(([name]) => name === "append_room_expense_version");
  if (sent === undefined) throw new Error("the edit was never sent");
  return sent[1] as { p_version: ExpenseVersionArgs; p_room_bill_ct: string };
}

beforeEach(async () => {
  await resetLedgerWriteTest();
  sealRoomExpenseVersion.connect((version) => prepareRoomExpenseVersion(version));
  useDraftStore.getState().reset();
});

it("records an edited room bill whose host paid the delivery fee and marked no item", async () => {
  const { detail, state, roomKey, editedLedger } = await recordMarketRoom();
  expect(netsOf(state)).toEqual({ [IARA]: 5_098, [DANTE]: -3_480, [QUIM]: -1_618 });

  useDraftStore.getState().hydrateFromDetail(detail, MEMBERS);
  const [rice] = useDraftStore.getState().items;
  useDraftStore.getState().assignItemsEqually([rice.id], [DANTE, QUIM]);
  const built = buildExpensePayload(withoutBystanders(useDraftStore.getState()), "2026-03-09");
  if (!built.ok) throw new Error(`the edit does not add up: ${built.issue.code}`);
  await appendExpenseEdit(newEditIntent({ groupId: GROUP, expenseId: EXPENSE, expectedVersionNo: 1, ...built.value }));

  expect(editedLedger()?.version.money?.shares).toEqual([0, 2_074, 3_357]);
  expect(netsOf(editedLedger()?.state ?? state)).toEqual({ [IARA]: 5_431, [DANTE]: -2_074, [QUIM]: -3_357 });
  const { bill } = await openRoomBill({
    roomId: ROOM,
    key: roomKey,
    versionNo: 2,
    lifecycle: "active",
    ct: fromPgBytea(roomAppend().p_room_bill_ct),
  });
  expect(bill).toMatchObject({ totalCents: 5_431, fixedFeeCents: 999, shares: [0, 2_074, 3_357] });
});

it("keeps the room place of someone who claimed a guest when the host puts their account on the bill", async () => {
  const { detail, state, roomKey, editedLedger } = await recordMarketRoom({
    rice: 2_541,
    soap: 715,
    delivery: 1_118,
    claimer: DANTE,
  });
  expect(netsOf(state)).toEqual({ [IARA]: 4_001, [QUIM]: -1_088, [DANTE]: -2_913 });

  const draft = useDraftStore.getState();
  draft.hydrateFromDetail(detail, MEMBERS);
  const [guest] = useDraftStore.getState().guests;
  draft.replaceGuest(guest.id, FLATMATES[1][1]);
  expect(draft.setPayerFull(DANTE)).toBeNull();
  const built = buildExpensePayload(withoutBystanders(useDraftStore.getState()), "2026-03-09");
  if (!built.ok) throw new Error(`the edit does not add up: ${built.issue.code}`);
  await appendExpenseEdit(newEditIntent({ groupId: GROUP, expenseId: EXPENSE, expectedVersionNo: 1, ...built.value }));

  expect(netsOf(editedLedger()?.state ?? state)).toEqual({ [IARA]: -373, [QUIM]: -1_088, [DANTE]: 1_461 });
  const { bill, participantIndexes } = await openRoomBill({
    roomId: ROOM,
    key: roomKey,
    versionNo: 2,
    lifecycle: "active",
    ct: fromPgBytea(roomAppend().p_room_bill_ct),
  });
  expect(bill.shares).toEqual([373, 1_088, 2_913]);
  expect(participantIndexes).toEqual([
    { roomParticipantId: IARA_SLOT, index: 0 },
    { roomParticipantId: QUIM_SLOT, index: 1 },
    { roomParticipantId: DANTE_SLOT, index: 2 },
  ]);
});
