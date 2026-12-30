import { describe, expect, it } from "vitest";

import { buildChangeSummary } from "./change-summary";
import type { MoneyV1, ParticipantV1 } from "./facts";

const uid = (n: number): string => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const gid = (n: number): string => `10000000-0000-0000-0000-${String(n).padStart(12, "0")}`;

const ALICE = uid(1);
const BRUNO = uid(2);

function money(input: {
  participants: ParticipantV1[];
  shares: number[];
  payers: { participantIndex: number; amountCents: number }[];
  totalCents?: number;
}): MoneyV1 {
  return {
    v: 1,
    expenseType: "itemized",
    totalCents: input.totalCents ?? input.shares.reduce((sum, cents) => sum + cents, 0),
    participants: input.participants,
    shares: input.shares,
    payers: input.payers,
    assignmentRoomId: null,
  };
}

const twoUsers = () =>
  money({
    participants: [
      { kind: "user", userId: ALICE },
      { kind: "user", userId: BRUNO },
    ],
    shares: [50, 50],
    payers: [{ participantIndex: 0, amountCents: 100 }],
  });

describe("buildChangeSummary", () => {
  it("pairs titles only when they changed", () => {
    expect(
      buildChangeSummary({ money: twoUsers(), title: "Antigo" }, { money: twoUsers(), title: "Novo" }).title,
    ).toEqual(["Antigo", "Novo"]);
    expect(
      buildChangeSummary({ money: twoUsers(), title: "Mesmo" }, { money: twoUsers(), title: "Mesmo" }).title,
    ).toBeNull();
  });

  it("pairs totals only when they changed", () => {
    const bigger = money({
      participants: twoUsers().participants,
      shares: [80, 70],
      payers: [{ participantIndex: 0, amountCents: 150 }],
    });
    const summary = buildChangeSummary({ money: twoUsers(), title: "t" }, { money: bigger, title: "t" });
    expect(summary.totalCents).toEqual([100, 150]);
    expect(summary.payersChanged).toBe(true);
  });

  it("diffs participants order-preservingly by id", () => {
    const withCarla = money({
      participants: [
        { kind: "user", userId: ALICE },
        { kind: "guest", guestId: gid(1), displayName: "Cunhado" },
        { kind: "user", userId: BRUNO },
      ],
      shares: [40, 30, 30],
      payers: [{ participantIndex: 0, amountCents: 100 }],
    });
    const summary = buildChangeSummary({ money: twoUsers(), title: "t" }, { money: withCarla, title: "t" });
    expect(summary.participantsAdded).toEqual([gid(1)]);
    expect(summary.participantsRemoved).toEqual([]);
    expect(summary.payersChanged).toBe(false);

    const withoutBruno = money({
      participants: [{ kind: "user", userId: ALICE }],
      shares: [100],
      payers: [{ participantIndex: 0, amountCents: 100 }],
    });
    const removal = buildChangeSummary({ money: twoUsers(), title: "t" }, { money: withoutBruno, title: "t" });
    expect(removal.participantsRemoved).toEqual([BRUNO]);
    expect(removal.participantsAdded).toEqual([]);
  });

  describe("when an account claimed a guest", () => {
    const CARLA = uid(3);
    const claims = new Map([[gid(1), CARLA]]);
    const people = (...participants: ParticipantV1[]) =>
      money({
        participants,
        shares: participants.map(() => 50),
        payers: [{ participantIndex: 0, amountCents: 50 * participants.length }],
      });
    const alice: ParticipantV1 = { kind: "user", userId: ALICE };
    const carla: ParticipantV1 = { kind: "user", userId: CARLA };
    const ruizinho: ParticipantV1 = { kind: "guest", guestId: gid(1), displayName: "Ruizinho" };
    const changed = (before: ParticipantV1[], after: ParticipantV1[]) => {
      const { participantsAdded, participantsRemoved } = buildChangeSummary(
        { money: people(...before), title: "t" },
        { money: people(...after), title: "t" },
        claims,
      );
      return { participantsAdded, participantsRemoved };
    };

    it("adds and removes nobody when the account takes the guest's place", () => {
      const nobody = { participantsAdded: [], participantsRemoved: [] };
      expect(changed([alice, ruizinho], [alice, carla])).toEqual(nobody);
      expect(changed([alice, ruizinho, carla], [alice, carla])).toEqual(nobody);
    });

    it("removes the account when neither is on the bill any more", () => {
      expect(changed([alice, ruizinho], [alice])).toEqual({ participantsAdded: [], participantsRemoved: [CARLA] });
    });

    it("adds the account when the guest stays on the bill", () => {
      expect(changed([alice, ruizinho], [alice, ruizinho, carla])).toEqual({
        participantsAdded: [CARLA],
        participantsRemoved: [],
      });
    });
  });

  it("ignores a pure payer reorder", () => {
    const before = money({
      participants: twoUsers().participants,
      shares: [50, 50],
      payers: [
        { participantIndex: 0, amountCents: 60 },
        { participantIndex: 1, amountCents: 40 },
      ],
    });
    const after = money({
      participants: twoUsers().participants,
      shares: [50, 50],
      payers: [
        { participantIndex: 1, amountCents: 40 },
        { participantIndex: 0, amountCents: 60 },
      ],
    });
    expect(buildChangeSummary({ money: before, title: "t" }, { money: after, title: "t" }).payersChanged).toBe(false);
  });

  it("detects a payer amount change and added payers", () => {
    const before = money({
      participants: twoUsers().participants,
      shares: [50, 50],
      payers: [{ participantIndex: 0, amountCents: 100 }],
    });
    const after = money({
      participants: twoUsers().participants,
      shares: [50, 50],
      payers: [
        { participantIndex: 0, amountCents: 60 },
        { participantIndex: 1, amountCents: 40 },
      ],
    });
    expect(buildChangeSummary({ money: before, title: "t" }, { money: after, title: "t" }).payersChanged).toBe(true);
  });

  it("keys payers by participant id, not index", () => {
    const before = money({
      participants: [
        { kind: "user", userId: ALICE },
        { kind: "guest", guestId: gid(1), displayName: "Cunhado" },
      ],
      shares: [50, 50],
      payers: [{ participantIndex: 0, amountCents: 100 }],
    });
    const after = money({
      participants: [
        { kind: "guest", guestId: gid(1), displayName: "Cunhado" },
        { kind: "user", userId: ALICE },
      ],
      shares: [50, 50],
      payers: [{ participantIndex: 1, amountCents: 100 }],
    });
    const summary = buildChangeSummary({ money: before, title: "t" }, { money: after, title: "t" });
    expect(summary.payersChanged).toBe(false);
  });
});
