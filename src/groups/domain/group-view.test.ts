import { beforeEach, describe, expect, it } from "vitest";
import { encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import { foldGroupLedger, type CachedGroupLedger } from "@/ledger/domain/fold";
import type { ContentV1, DecryptedFact, MoneyV1 } from "@/ledger/domain/facts";
import type { OpenedGroupMetadata } from "@/groups/domain/group-snapshot";
import type { LedgerEvent, LedgerPosition } from "@/conversations/domain/message";
import type { GroupMember } from "@/groups/domain/group";
import type { Person } from "@/people/domain/person";
import { paymentOutcomesOf } from "@/ledger/domain/event-money";
import { FOLD_VERSION } from "@/ledger/infrastructure/ledger-cache";
import { projectGroup } from "./group-view";
import { storeEventOf } from "@/conversations/application/open-events";

const GROUP = "20000000-0000-4000-8000-000000000001";
const uid = (prefix: string, n: number): string => `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [A, B, C, D] = [1, 2, 3, 4].map((n) => uid("00000000", n));
const [E1, E2, E3, E4, E5] = [1, 2, 3, 4, 5].map((n) => uid("30000000", n));
const [S1, S2] = [1, 2].map((n) => uid("40000000", n));
const at = (minute: number): string => `2026-11-02T10:${String(minute).padStart(2, "0")}:00.000Z`;

const ana = profile(A, "Ana");
const bruno = profile(B, "Bruno");
const carla = profile(C, "Carla");
const diego = profile(D, "Diego");

function profile(id: string, name: string): Person {
  return { id, handle: name.toLowerCase(), name, avatarUrl: null, isBot: false };
}

function member(user: Person): GroupMember {
  return { groupId: GROUP, userId: user.id, status: "accepted", invitedBy: null, acceptedAt: at(0), user };
}

let seq = 0;
beforeEach(() => {
  seq = 0;
});

function membership(userId: string, change: "accepted" | "departed" = "accepted"): DecryptedFact {
  seq += 1;
  return { kind: "membership", seq, groupId: GROUP, userId, change, createdAt: at(0) };
}

function split(payerId: string, shares: [string, number][]): MoneyV1 {
  const totalCents = shares.reduce((sum, [, cents]) => sum + cents, 0);
  return {
    v: 1,
    expenseType: "single_amount",
    totalCents,
    participants: shares.map(([userId]) => ({ kind: "user", userId })),
    shares: shares.map(([, cents]) => cents),
    payers: [{ participantIndex: shares.findIndex(([userId]) => userId === payerId), amountCents: totalCents }],
    assignmentRoomId: null,
  };
}

function version(input: {
  expenseId: string;
  versionNo: number;
  authorId: string;
  money: MoneyV1;
  minute: number;
  lifecycle?: "active" | "deleted";
  schemaVersion?: number;
}): DecryptedFact {
  seq += 1;
  return {
    kind: "expense_version",
    seq,
    groupId: GROUP,
    expenseId: input.expenseId,
    versionNo: input.versionNo,
    authorId: input.authorId,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: input.schemaVersion ?? 1,
    lifecycle: input.lifecycle ?? "active",
    participantUserIds: input.money.participants.flatMap((p) => (p.kind === "user" ? [p.userId] : [])).sort(),
    guestIds: input.money.participants.flatMap((p) => (p.kind === "guest" ? [p.guestId] : [])).sort(),
    money: input.money,
    moneyJson: encodeMoneyV1(input.money),
    signatureValid: true,
    createdAt: at(input.minute),
  };
}

function payment(input: {
  id: string;
  fromId: string;
  toUserId: string;
  amountCents: number;
  minute: number;
  billExpenseId?: string;
}): DecryptedFact {
  seq += 1;
  return {
    kind: "settlement",
    seq,
    groupId: GROUP,
    settlementId: input.id,
    operationId: input.id,
    fromKind: "user",
    fromId: input.fromId,
    toUserId: input.toUserId,
    authorId: input.fromId,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    allowOverpay: false,
    money: { v: 1, amountCents: input.amountCents, allowOverpay: false },
    signatureValid: true,
    createdAt: at(input.minute),
    billExpenseId: input.billExpenseId,
  };
}

function voiding(settlementId: string, authorId: string, minute: number): DecryptedFact {
  seq += 1;
  return {
    kind: "settlement_void",
    seq,
    groupId: GROUP,
    settlementId,
    authorId,
    authorGeneration: 1,
    signatureValid: true,
    createdAt: at(minute),
  };
}

function content(title: string, overrides: Partial<ContentV1> = {}): ContentV1 {
  return {
    v: 1,
    title,
    merchantName: null,
    occurredOn: "2026-11-01",
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    items: [],
    itemAssignments: null,
    splitMethod: "equal",
    ...overrides,
  };
}

function ledgerOf(facts: DecryptedFact[]): CachedGroupLedger {
  const state = foldGroupLedger(GROUP, facts);
  return { foldVersion: FOLD_VERSION, groupId: GROUP, lastSeq: state.lastSeq, state, blockedAtSeq: null };
}

function metadata(overrides: Partial<OpenedGroupMetadata> = {}): OpenedGroupMetadata {
  return {
    group: {
      id: GROUP,
      kind: "group",
      name: "Viagem",
      creatorId: A,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 40,
      createdAt: at(0),
    },
    dmCounterparty: null,
    dmState: "normal",
    members: [member(ana), member(bruno)],
    lastEventId: 12,
    unreadCount: 3,
    lastMessage: null,
    lastActivityAt: at(30),
    archivedAt: "2026-11-01T00:00:00.000Z",
    financialHistorySharedAt: at(1),
    formerMembers: [carla, diego],
    overview: { avatar: { kind: "emoji", emoji: "🏖️" } },
    ...overrides,
  };
}

function tripFacts(): DecryptedFact[] {
  const dinner = split(A, [
    [A, 1000],
    [B, 1000],
    [C, 1000],
  ]);
  const pizza = split(A, [
    [A, 300],
    [B, 300],
    [C, 300],
  ]);
  return [
    membership(A),
    membership(B),
    membership(C),
    version({ expenseId: E1, versionNo: 1, authorId: A, money: dinner, minute: 1 }),
    version({
      expenseId: E2,
      versionNo: 1,
      authorId: B,
      money: split(B, [
        [A, 800],
        [B, 800],
      ]),
      minute: 2,
    }),
    version({
      expenseId: E2,
      versionNo: 2,
      authorId: B,
      money: split(B, [
        [A, 1000],
        [B, 1000],
      ]),
      minute: 3,
    }),
    version({ expenseId: E3, versionNo: 1, authorId: A, money: pizza, minute: 4 }),
    version({ expenseId: E3, versionNo: 2, authorId: B, money: pizza, minute: 5, lifecycle: "deleted" }),
    payment({ id: S1, fromId: C, toUserId: A, amountCents: 400, minute: 6 }),
    payment({ id: S2, fromId: C, toUserId: A, amountCents: 300, minute: 7 }),
    voiding(S2, A, 8),
    membership(C, "departed"),
  ];
}

const tripContents = new Map([
  [E1, new Map([[1, content("Jantar")]])],
  [E2, new Map([[2, content("Mercado")]])],
  [E3, new Map([[2, content("Pizza")]])],
]);

describe("projectGroup", () => {
  it("projects money from the fold and structure from metadata", () => {
    const meta = metadata();
    const ledger = ledgerOf(tripFacts());
    const { snapshot, health } = projectGroup({
      meta,
      ledger,
      shown: ledger.state,
      contents: tripContents,
      viewerId: A,
      moneyConfirmed: true,
    });

    expect(snapshot).toMatchObject({
      group: meta.group,
      members: meta.members,
      lastEventId: 12,
      unreadCount: 3,
      lastActivityAt: at(30),
      financialHistorySharedAt: at(1),
      balances: [
        { kind: "user", participantId: A, netCents: 600 },
        { kind: "user", participantId: C, netCents: -600 },
      ],
      pairwiseEdges: [{ fromKind: "user", fromId: C, toId: A, amountCents: 600 }],
      guests: [],
      expenseCount: 2,
      expenseVersions: { [E1]: 1, [E2]: 2 },
      expenseBalances: {
        [E1]: [
          { kind: "user", participantId: A, netCents: 2000 },
          { kind: "user", participantId: B, netCents: -1000 },
          { kind: "user", participantId: C, netCents: -1000 },
        ],
        [E2]: [
          { kind: "user", participantId: A, netCents: -1000 },
          { kind: "user", participantId: B, netCents: 1000 },
        ],
      },
      overview: {
        avatar: { kind: "emoji", emoji: "🏖️" },
        spending: {
          totalCents: 5000,
          participants: [
            { kind: "user", participantId: A, user: ana, shareCents: 2000 },
            { kind: "user", participantId: B, user: bruno, shareCents: 2000 },
            { kind: "user", participantId: C, user: carla, shareCents: 1000 },
          ],
        },
      },
    });
    expect(snapshot.settlements).toEqual([
      {
        id: S1,
        operationId: S1,
        groupId: GROUP,
        fromKind: "user",
        fromId: C,
        toUserId: A,
        amountCents: 400,
        status: "confirmed",
        createdBy: C,
        createdAt: at(6),
        confirmedAt: at(6),
        voidedAt: null,
        voidedBy: null,
      },
    ]);
    expect(
      snapshot.recentExpenses.map(({ id, versionNo, status, title, myShareCents, myPaidCents, createdAt }) => ({
        id,
        versionNo,
        status,
        title,
        myShareCents,
        myPaidCents,
        createdAt,
      })),
    ).toEqual([
      { id: E3, versionNo: 2, status: "deleted", title: "Pizza", myShareCents: 0, myPaidCents: 0, createdAt: at(4) },
      {
        id: E2,
        versionNo: 2,
        status: "active",
        title: "Mercado",
        myShareCents: 1000,
        myPaidCents: 0,
        createdAt: at(2),
      },
      {
        id: E1,
        versionNo: 1,
        status: "active",
        title: "Jantar",
        myShareCents: 1000,
        myPaidCents: 3000,
        createdAt: at(1),
      },
    ]);
    expect(snapshot.recentExpenses[1]).toMatchObject({ creatorId: B, totalCents: 2000, participantCount: 2 });
    expect(health).toEqual({
      [E1]: {
        invalidLatest: false,
        unsupported: false,
        contentInconsistent: false,
        chainValid: null,
        lastRecordedVersionNo: 1,
      },
      [E2]: {
        invalidLatest: false,
        unsupported: false,
        contentInconsistent: false,
        chainValid: null,
        lastRecordedVersionNo: 2,
      },
      [E3]: {
        invalidLatest: false,
        unsupported: false,
        contentInconsistent: false,
        chainValid: null,
        lastRecordedVersionNo: 2,
      },
    });
  });

  it("keeps former members only while they carry a net and shows an archived group with the viewer's net as active", () => {
    const ledger = ledgerOf(tripFacts());
    const owed = projectGroup({
      meta: metadata(),
      ledger,
      shown: ledger.state,
      contents: tripContents,
      viewerId: A,
      moneyConfirmed: true,
    }).snapshot;
    expect(owed.formerMembers).toEqual([carla]);
    expect(owed.archivedAt).toBeNull();

    const settled = projectGroup({
      meta: metadata(),
      ledger,
      shown: ledger.state,
      contents: tripContents,
      viewerId: B,
      moneyConfirmed: true,
    }).snapshot;
    expect(settled.archivedAt).toBe("2026-11-01T00:00:00.000Z");
    expect(settled.recentExpenses.find(({ id }) => id === E2)).toMatchObject({ myShareCents: 1000, myPaidCents: 2000 });
  });

  it("reports missing or inconsistent content and invalid or unsupported heads", () => {
    const pair = split(A, [
      [A, 500],
      [B, 500],
    ]);
    const ledger = ledgerOf([
      membership(A),
      membership(B),
      version({ expenseId: E1, versionNo: 1, authorId: A, money: pair, minute: 1 }),
      version({ expenseId: E2, versionNo: 1, authorId: A, money: pair, minute: 2 }),
      version({ expenseId: E4, versionNo: 1, authorId: A, money: pair, minute: 3 }),
      version({ expenseId: E4, versionNo: 2, authorId: C, money: split(A, [[A, 1000]]), minute: 4 }),
      version({ expenseId: E5, versionNo: 1, authorId: A, money: pair, minute: 5 }),
      version({ expenseId: E5, versionNo: 2, authorId: A, money: pair, minute: 6, schemaVersion: 2 }),
    ]);
    const itemized = content("Mercado", {
      items: [
        { description: "Arroz", quantityMilliunits: 1000, unitPriceCents: 1000, totalPriceCents: 1000, icon: null },
      ],
    });
    const contents = new Map([
      [E2, new Map([[1, itemized]])],
      [E4, new Map([[1, content("Almoço")]])],
      [E5, new Map([[1, content("Cinema")]])],
    ]);
    const { snapshot, health } = projectGroup({
      meta: metadata(),
      ledger,
      shown: ledger.state,
      contents,
      viewerId: A,
      moneyConfirmed: true,
    });

    expect(health[E1]).toMatchObject({ contentInconsistent: true, invalidLatest: false, lastRecordedVersionNo: 1 });
    expect(snapshot.recentExpenses.find(({ id }) => id === E1)).toMatchObject({ title: "", occurredOn: "" });
    expect(health[E2]).toMatchObject({ contentInconsistent: true });
    expect(health[E4]).toMatchObject({ invalidLatest: true, contentInconsistent: false, lastRecordedVersionNo: 2 });
    expect(snapshot.recentExpenses.find(({ id }) => id === E4)).toMatchObject({ versionNo: 1, title: "Almoço" });
    expect(health[E5]).toMatchObject({ unsupported: true, lastRecordedVersionNo: 2 });
    expect(snapshot.recentExpenses.find(({ id }) => id === E5)).toMatchObject({ versionNo: 1, myShareCents: 0 });
    expect(snapshot.balances).toEqual([
      { kind: "user", participantId: A, netCents: 1500 },
      { kind: "user", participantId: B, netCents: -1500 },
    ]);
    expect(snapshot.expenseCount).toBe(3);
  });

  it("bounds the newest expenses like the server snapshot and leaves direct messages without spending", () => {
    const pair = split(A, [
      [A, 50],
      [B, 50],
    ]);
    const expenseIds = Array.from({ length: 21 }, (_, index) => uid("50000000", index + 1));
    const ledger = ledgerOf([
      membership(A),
      membership(B),
      ...expenseIds.map((expenseId, index) =>
        version({ expenseId, versionNo: 1, authorId: A, money: pair, minute: index + 1 }),
      ),
    ]);
    const meta = metadata({
      group: { ...metadata().group, kind: "dm", dmUserA: A, dmUserB: B },
      dmCounterparty: bruno,
      dmState: "normal",
      overview: { avatar: { kind: "initials" } },
    });
    const { snapshot } = projectGroup({
      meta,
      ledger,
      shown: ledger.state,
      contents: new Map(),
      viewerId: A,
      moneyConfirmed: true,
    });

    expect(snapshot.expenseCount).toBe(21);
    expect(snapshot.recentExpenses.map(({ id }) => id)).toEqual(expenseIds.slice(1).reverse());
    expect(snapshot.overview).toEqual({ avatar: { kind: "initials" }, spending: null });
    expect(snapshot.dmCounterparty).toEqual(bruno);
  });

  it("reads each expense's recorded version from the confirmed fold and its shown version from the shown one", () => {
    const facts = [
      membership(A),
      membership(B),
      version({
        expenseId: E1,
        versionNo: 1,
        authorId: A,
        money: split(A, [
          [A, 500],
          [B, 500],
        ]),
        minute: 1,
      }),
    ];
    const confirmed = ledgerOf(facts);
    const shown = ledgerOf([
      ...facts,
      version({
        expenseId: E1,
        versionNo: 2,
        authorId: A,
        money: split(A, [
          [A, 1000],
          [B, 1000],
        ]),
        minute: 2,
      }),
    ]);
    const { snapshot, health } = projectGroup({
      meta: metadata(),
      ledger: confirmed,
      shown: shown.state,
      contents: new Map(),
      viewerId: A,
      moneyConfirmed: true,
    });

    expect(health[E1]).toMatchObject({ lastRecordedVersionNo: 1 });
    expect(snapshot.recentExpenses.find(({ id }) => id === E1)).toMatchObject({ versionNo: 2 });
  });
});

describe("projectGroup payments", () => {
  it("keeps a linked payment that the newest settlements no longer show", () => {
    const linked = "40000000-0000-0000-0000-000000000100";
    const newer = Array.from(
      { length: 50 },
      (_, index) => `40000000-0000-0000-0000-${String(index + 101).padStart(12, "0")}`,
    );
    const ledger = ledgerOf([
      membership(A),
      membership(B),
      version({
        expenseId: E1,
        versionNo: 1,
        authorId: A,
        money: split(A, [
          [A, 500],
          [B, 500],
        ]),
        minute: 1,
      }),
      payment({ id: linked, fromId: B, toUserId: A, amountCents: 400, minute: 2, billExpenseId: E1 }),
      ...newer.map((id, index) => payment({ id, fromId: B, toUserId: A, amountCents: 1, minute: 3 + index })),
    ]);

    const { snapshot } = projectGroup({
      meta: metadata(),
      ledger,
      shown: ledger.state,
      contents: new Map(),
      viewerId: A,
      moneyConfirmed: true,
    });

    expect(snapshot.settlements).toHaveLength(50);
    expect(snapshot.settlements.map(({ id }) => id)).not.toContain(linked);
    expect(snapshot.payments).toContainEqual({
      id: linked,
      expenseId: E1,
      fromId: B,
      toUserId: A,
      amountCents: 400,
      createdAt: at(2),
    });
  });

  it("keeps apart a payment whose undo is shown before the server recorded it", () => {
    const facts = [
      membership(A),
      membership(B),
      version({
        expenseId: E1,
        versionNo: 1,
        authorId: A,
        money: split(A, [
          [A, 500],
          [B, 500],
        ]),
        minute: 1,
      }),
      payment({ id: S1, fromId: B, toUserId: A, amountCents: 300, minute: 2, billExpenseId: E1 }),
      payment({ id: S2, fromId: B, toUserId: A, amountCents: 200, minute: 3, billExpenseId: E1 }),
    ];
    const ledger = ledgerOf(facts);
    const undone = ledgerOf([...facts, voiding(S1, A, 4)]);
    const view = { meta: metadata(), contents: new Map(), viewerId: A, moneyConfirmed: true };

    const { snapshot: pending } = projectGroup({ ...view, ledger, shown: undone.state });
    expect(pending.payments?.map(({ id }) => id)).toEqual([S2]);
    expect(pending.undoingPayments?.map(({ id }) => id)).toEqual([S1]);

    const { snapshot: recorded } = projectGroup({ ...view, ledger: undone, shown: undone.state });
    expect(recorded.payments?.map(({ id }) => id)).toEqual([S2]);
    expect(recorded.undoingPayments).toEqual([]);
  });
});

describe("projectGroup edit refusals", () => {
  it("says which active expenses the viewer cannot change, and why", () => {
    const room = {
      ...split(A, [
        [A, 500],
        [B, 500],
      ]),
      assignmentRoomId: uid("50000000", 1),
    };
    const ledger = ledgerOf([
      membership(A),
      membership(B),
      membership(C),
      version({ expenseId: E1, versionNo: 1, authorId: A, money: room, minute: 1 }),
      version({
        expenseId: E2,
        versionNo: 1,
        authorId: A,
        money: split(A, [
          [A, 500],
          [B, 500],
        ]),
        minute: 2,
      }),
    ]);
    const refusalsFor = (viewerId: string) =>
      projectGroup({
        meta: metadata(),
        ledger,
        shown: ledger.state,
        contents: new Map(),
        viewerId,
        moneyConfirmed: true,
      }).snapshot.editRefusals;

    expect(refusalsFor(A)).toEqual({});
    expect(refusalsFor(B)).toEqual({ [E1]: "assignment_room_editor" });
    expect(refusalsFor(C)).toEqual({ [E1]: "editor_not_allowed", [E2]: "editor_not_allowed" });
  });

  it("lets whoever claimed a guest change the bills that guest is on", () => {
    const guestId = uid("10000000", 1);
    const withGuest: MoneyV1 = {
      ...split(A, [
        [A, 500],
        [guestId, 500],
      ]),
      participants: [
        { kind: "user", userId: A },
        { kind: "guest", guestId, displayName: "Carlinha" },
      ],
    };
    const facts = [
      membership(A),
      membership(C),
      version({ expenseId: E1, versionNo: 1, authorId: A, money: withGuest, minute: 1 }),
    ];
    const refusalsOf = (ledger: CachedGroupLedger) =>
      projectGroup({
        meta: metadata(),
        ledger,
        shown: ledger.state,
        contents: new Map(),
        viewerId: C,
        moneyConfirmed: true,
      }).snapshot.editRefusals;

    expect(refusalsOf(ledgerOf(facts))).toEqual({ [E1]: "editor_not_allowed" });
    seq += 1;
    const claim: DecryptedFact = { kind: "guest_claim", seq, groupId: GROUP, guestId, userId: C, createdAt: at(2) };
    expect(refusalsOf(ledgerOf([...facts, claim]))).toEqual({});
  });
});

describe("storeEventOf", () => {
  type EventRef = { expenseId?: string; settlementId?: string; position: LedgerPosition | null };

  function event(kind: LedgerEvent["kind"], ref: EventRef): LedgerEvent {
    seq += 1;
    return {
      id: seq,
      groupId: GROUP,
      actorId: A,
      kind,
      expenseId: ref.expenseId ?? null,
      settlementId: ref.settlementId ?? null,
      subjectUserId: null,
      payload: {},
      createdAt: at(40),
      actor: null,
      ledgerPosition: ref.position,
    };
  }

  it("titles valid financial events, leaves out rejected facts and keeps unreadable ones generic", () => {
    const S3 = uid("40000000", 3);
    const { state } = ledgerOf([
      ...tripFacts(),
      version({ expenseId: E1, versionNo: 2, authorId: D, money: split(A, [[A, 1000]]), minute: 13 }),
      payment({ id: S3, fromId: B, toUserId: A, amountCents: 5000, minute: 14 }),
      voiding(S1, B, 15),
      version({
        expenseId: E2,
        versionNo: 3,
        authorId: B,
        money: split(B, [
          [A, 1000],
          [B, 1000],
        ]),
        minute: 16,
        schemaVersion: 2,
      }),
    ]);
    const context = { viewerId: A, state, contents: tripContents, outcomes: paymentOutcomesOf(state) };
    const project = (kind: LedgerEvent["kind"], ref: EventRef) => storeEventOf({ event: event(kind, ref), context });

    expect(project("expense_created", { expenseId: E1, position: { seq: 4, versionNo: 1 } })?.expenseTitle).toBe(
      "Jantar",
    );
    expect(project("expense_edited", { expenseId: E1, position: { seq: 13, versionNo: 2 } })).toBeNull();
    expect(project("expense_edited", { expenseId: E2, position: { seq: 16, versionNo: 3 } })?.expenseTitle).toBeNull();
    expect(project("expense_edited", { expenseId: E2, position: { seq: 6, versionNo: 2 } })).toMatchObject({
      kind: "expense_edited",
      expenseId: E2,
      expenseTitle: "Mercado",
    });
    const received = { amountCents: 400, fromKind: "user", fromId: C, toUserId: A };
    expect(project("settlement_recorded", { settlementId: S1, position: { seq: 9, versionNo: null } })).toMatchObject({
      subjectUserId: C,
      payload: received,
      expenseTitle: null,
    });
    const paid = {
      ...event("settlement_recorded", { settlementId: S1, position: { seq: 9, versionNo: null } }),
      actorId: C,
    };
    expect(storeEventOf({ event: paid, context })).toMatchObject({ subjectUserId: A, payload: received });
    expect(project("settlement_recorded", { settlementId: S3, position: { seq: 14, versionNo: null } })).toBeNull();
    expect(project("settlement_voided", { settlementId: S2, position: { seq: 11, versionNo: null } })).toMatchObject({
      subjectUserId: C,
      payload: { amountCents: 300, fromKind: "user", fromId: C, toUserId: A },
    });
    expect(project("settlement_voided", { settlementId: S1, position: { seq: 11, versionNo: null } })).toBeNull();
    expect(project("settlement_voided", { settlementId: S1, position: { seq: 15, versionNo: null } })).toBeNull();
    const unread = project("settlement_recorded", { settlementId: S1, position: { seq: 40, versionNo: null } });
    expect(unread).toMatchObject({ subjectUserId: null });
    expect(unread?.payload).toEqual({});
    expect(project("expense_created", { expenseId: E4, position: { seq: 40, versionNo: 1 } })?.expenseTitle).toBeNull();
    expect(project("member_joined", { position: null })).toMatchObject({ kind: "member_joined", expenseTitle: null });
    expect(project("expense_created", { expenseId: E1, position: { seq: 2, versionNo: 1 } })).toBeNull();
    const locked = event("expense_created", { expenseId: E1, position: { seq: 4, versionNo: 1 } });
    expect(storeEventOf({ event: locked, context: null })).toMatchObject({ expenseTitle: null });
  });

  it("carries the money of the version an event recorded and what a payment cleared", () => {
    const S3 = uid("40000000", 3);
    const S4 = uid("40000000", 4);
    const { state } = ledgerOf([
      membership(A),
      membership(B),
      membership(C),
      version({
        expenseId: E1,
        versionNo: 1,
        authorId: A,
        money: split(A, [
          [A, 1000],
          [B, 1000],
          [C, 1000],
        ]),
        minute: 1,
      }),
      version({
        expenseId: E1,
        versionNo: 2,
        authorId: A,
        money: split(A, [
          [A, 2000],
          [B, 2000],
          [C, 2000],
        ]),
        minute: 2,
      }),
      payment({ id: S3, fromId: B, toUserId: A, amountCents: 2000, minute: 3 }),
      payment({ id: S4, fromId: C, toUserId: A, amountCents: 2000, minute: 4 }),
    ]);
    const context = { viewerId: B, state, contents: tripContents, outcomes: paymentOutcomesOf(state) };
    const project = (kind: LedgerEvent["kind"], ref: EventRef) => storeEventOf({ event: event(kind, ref), context });

    expect(project("expense_created", { expenseId: E1, position: { seq: 4, versionNo: 1 } })?.bill).toEqual({
      totalCents: 3000,
      previousTotalCents: null,
      myShareCents: 1000,
      myPaidCents: 0,
      payerIds: [A],
      change: null,
    });
    expect(project("expense_edited", { expenseId: E1, position: { seq: 5, versionNo: 2 } })?.bill).toEqual({
      totalCents: 6000,
      previousTotalCents: 3000,
      myShareCents: 2000,
      myPaidCents: 0,
      payerIds: [A],
      change: "total",
    });
    expect(project("settlement_recorded", { settlementId: S3, position: { seq: 6, versionNo: null } })?.clears).toBe(
      "pair",
    );
    expect(project("settlement_recorded", { settlementId: S4, position: { seq: 7, versionNo: null } })?.clears).toBe(
      "group",
    );
  });

  it("stores a guest payer's settlement with no subject and the guest as payer", () => {
    const guest = uid("60000000", 1);
    const S3 = uid("40000000", 3);
    const dinner: MoneyV1 = {
      v: 1,
      expenseType: "single_amount",
      totalCents: 1000,
      participants: [
        { kind: "user", userId: A },
        { kind: "guest", guestId: guest, displayName: "Gil" },
      ],
      shares: [500, 500],
      payers: [{ participantIndex: 0, amountCents: 1000 }],
      assignmentRoomId: null,
    };
    const { state } = ledgerOf([
      membership(A),
      version({ expenseId: E1, versionNo: 1, authorId: A, money: dinner, minute: 1 }),
      {
        kind: "settlement",
        seq: 3,
        groupId: GROUP,
        settlementId: S3,
        operationId: S3,
        fromKind: "guest",
        fromId: guest,
        authorId: A,
        toUserId: A,
        authorGeneration: 1,
        epoch: 1,
        schemaVersion: 1,
        allowOverpay: false,
        money: { v: 1, amountCents: 300, allowOverpay: false },
        signatureValid: true,
        createdAt: at(2),
      },
    ]);
    const stored = storeEventOf({
      event: event("settlement_recorded", { settlementId: S3, position: { seq: 3, versionNo: null } }),
      context: { viewerId: A, state, contents: tripContents, outcomes: paymentOutcomesOf(state) },
    });
    expect(stored).toMatchObject({ kind: "settlement_recorded", subjectUserId: null, expenseTitle: null });
    expect(stored?.payload).toEqual({ amountCents: 300, fromKind: "guest", fromId: guest, toUserId: A });
  });
});
