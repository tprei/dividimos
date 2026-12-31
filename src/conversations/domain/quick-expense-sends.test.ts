import { describe, expect, it } from "vitest";
import { buildResult } from "@/conversations/domain/quick-charge-rules";
import type { DmBuild, QuickSplitForm } from "@/conversations/domain/quick-expense";
import type { Me, Person } from "@/people/domain/person";
import { buildChargeSend, buildSplitSend } from "./quick-expense-sends";

const me: Me = {
  id: "ana",
  handle: "ana",
  name: "Ana Souza",
  avatarUrl: null,
  isBot: false,
  email: "ana@example.com",
  onboarded: true,
  notificationPreferences: {},
};
const bia: Person = { id: "bia", handle: "bia", name: "Bia Ramos", avatarUrl: null, isBot: false };

function form(overrides: Partial<QuickSplitForm> = {}): QuickSplitForm {
  return {
    title: " Pizza ",
    totalCents: 9000,
    payerId: "ana",
    mode: "equal",
    included: ["ana", "bia", "caio"],
    basisPointsById: {},
    centsById: { ana: 3000, bia: 3000, caio: 3000 },
    ...overrides,
  };
}

function payloadOf(build: DmBuild) {
  if (!("sent" in build)) throw new Error("the build was refused");
  const { header, payload } = build.sent;
  return {
    title: header.title,
    totalCents: header.totalCents,
    participants: payload.participants,
    shares: payload.shares,
    payers: payload.payers,
  };
}

describe("buildSplitSend", () => {
  it("adds the guests who consumed after the members, under the id the group knows them by", () => {
    const guests = [
      { id: "guest-joao", name: "João" },
      { id: "guest-lu", name: "Lu" },
    ];
    const split = form({ payerId: "ana", included: ["ana", "guest-lu"], centsById: { ana: 5000, "guest-lu": 4000 } });
    expect(payloadOf(buildSplitSend("g1", split, ["ana", "bia"], guests))).toMatchObject({
      participants: [
        { kind: "user", userId: "ana" },
        { kind: "guest", guestId: "guest-lu", displayName: "Lu" },
      ],
      shares: [5000, 4000],
      payers: [{ participantIndex: 0, amountCents: 9000 }],
    });
  });

  it("never takes a guest as who paid", () => {
    const split = form({ payerId: "guest-lu", included: ["ana"], centsById: { ana: 9000 } });
    expect(buildSplitSend("g1", split, ["ana"], [{ id: "guest-lu", name: "Lu" }])).toEqual({
      error: "Quem pagou não participa mais daqui.",
    });
  });

  it("splits between everyone included, in the group's order", () => {
    expect(payloadOf(buildSplitSend("g1", form({ payerId: "bia" }), ["ana", "bia", "caio", "duda"]))).toEqual({
      title: "Pizza",
      totalCents: 9000,
      participants: [
        { kind: "user", userId: "ana" },
        { kind: "user", userId: "bia" },
        { kind: "user", userId: "caio" },
      ],
      shares: [3000, 3000, 3000],
      payers: [{ participantIndex: 1, amountCents: 9000 }],
    });
  });

  it("keeps a payer who consumed nothing, with no share", () => {
    const build = buildSplitSend("g1", form({ included: ["bia", "caio"], centsById: { bia: 4000, caio: 5000 } }), [
      "ana",
      "bia",
      "caio",
    ]);
    expect(payloadOf(build)).toMatchObject({
      shares: [0, 4000, 5000],
      payers: [{ participantIndex: 0, amountCents: 9000 }],
    });
  });

  it("refuses a split that no longer fits the group or the total", () => {
    expect(buildSplitSend("g1", form(), ["bia", "caio"])).toEqual({ error: "Quem pagou não participa mais daqui." });
    expect(buildSplitSend("g1", form(), ["ana", "bia"])).toEqual({
      error: "A divisão tem uma pessoa que não participa mais daqui.",
    });
    expect(buildSplitSend("g1", form({ totalCents: 9001 }), ["ana", "bia", "caio"])).toEqual({
      error: "As partes não fecham com o valor total.",
    });
  });
});

describe("buildChargeSend", () => {
  it("puts the whole amount on whoever did not pay", () => {
    expect(payloadOf(buildChargeSend("g1", buildResult(5000, "Uber", true, "bia"), me, bia))).toMatchObject({
      title: "Uber",
      shares: [0, 5000],
      payers: [{ participantIndex: 0, amountCents: 5000 }],
    });
    expect(payloadOf(buildChargeSend("g1", buildResult(5000, "Uber", false, "bia"), me, bia))).toMatchObject({
      shares: [5000, 0],
      payers: [{ participantIndex: 1, amountCents: 5000 }],
    });
  });
});
