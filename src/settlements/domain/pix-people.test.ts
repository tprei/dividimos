import { describe, expect, it } from "vitest";
import type { DebtRow } from "@/groups/domain/debts";
import type { GroupSnapshot } from "@/groups/domain/group";
import { me, namedMember, snapshot } from "@/test/store-fixtures";
import { debtsForPix, othersForPix } from "./pix-people";

function debt(groupId: string, counterpartyId: string, overrides: Partial<DebtRow> = {}): DebtRow {
  return {
    groupId,
    groupName: groupId,
    isDm: false,
    counterpartyKind: "user",
    counterpartyId,
    counterpartyName: counterpartyId,
    counterpartyHandle: counterpartyId,
    counterpartyAvatarUrl: null,
    counterpartyDeparted: false,
    amountCents: 1_000,
    direction: "owes",
    ...overrides,
  };
}

const ids = (debts: readonly DebtRow[]) => debts.map(({ counterpartyId }) => counterpartyId);

describe("debtsForPix", () => {
  const debts = [
    debt("bar", "caio"),
    debt("bar", "duda", { direction: "owed" }),
    debt("bar", "gone", { counterpartyDeparted: true }),
    debt("trip", "ana-guest", { counterpartyKind: "guest" }),
    debt("trip", "leo-guest", { counterpartyKind: "guest", direction: "owed" }),
    debt("trip", "old-guest", { counterpartyKind: "guest", direction: "owed", counterpartyFormerGuest: true }),
    debt("trip", "nina"),
  ];

  it("offers who I owe for a Pix I sent, and who owes me for one I got", () => {
    expect(ids(debtsForPix("pay", debts, undefined))).toEqual(["caio", "nina"]);
    expect(ids(debtsForPix("collect", debts, undefined))).toEqual(["duda", "leo-guest"]);
  });

  it("puts first who I just copied a Pix from, once, and only for a Pix I sent", () => {
    const copied = debt("trip", "nina", { amountCents: 700 });

    const sent = debtsForPix("pay", debts, copied);
    expect(ids(sent)).toEqual(["nina", "caio"]);
    expect(sent[0].amountCents).toBe(700);
    expect(ids(debtsForPix("collect", debts, copied))).toEqual(["duda", "leo-guest"]);
  });
});

describe("othersForPix", () => {
  const mine = namedMember(me.id, "accepted", me.name);
  const group = (id: string, members: GroupSnapshot["members"]) =>
    snapshot(id, { group: { ...snapshot(id).group, name: `Grupo ${id}` }, members });
  const dm = (id: string, other: GroupSnapshot["members"][number], dmState: GroupSnapshot["dmState"] = "normal") =>
    snapshot(id, { group: { ...snapshot(id).group, kind: "dm" }, dmState, members: [mine, other] });
  const others = (groups: GroupSnapshot[], listed: DebtRow[] = [], blockedIds: string[] = []) =>
    othersForPix({ groups, meId: me.id, blockedIds: new Set(blockedIds), listed }).map(({ title, people }) => [
      title,
      people.map(({ groupId, person }) => `${groupId}:${person.name}`),
    ]);

  it("lists the people of each group by name, and the conversations together at the end", () => {
    expect(
      others([
        dm("d1", namedMember("rui", "accepted", "Rui")),
        group("bar", [mine, namedMember("zeca", "accepted", "Zeca"), namedMember("ana", "accepted", "Ana")]),
        dm("d2", namedMember("lia", "accepted", "Lia")),
      ]),
    ).toEqual([
      ["Grupo bar", ["bar:Ana", "bar:Zeca"]],
      ["Conversas", ["d1:Rui", "d2:Lia"]],
    ]);
  });

  it("leaves out who cannot be paid there, who is blocked and who is already listed with a debt", () => {
    const bot = namedMember("bot", "accepted", "Robô");
    expect(
      others(
        [
          group("bar", [
            mine,
            namedMember("caio", "accepted", "Caio"),
            namedMember("invited", "invited", "Convidada"),
            namedMember("blocked", "accepted", "Bloqueado"),
            { ...bot, user: { ...bot.user, isBot: true } },
            namedMember("ana", "accepted", "Ana"),
          ]),
          group("trip", [mine, namedMember("caio", "accepted", "Caio")]),
          group("invite", [{ ...mine, status: "invited" }, namedMember("rui", "accepted", "Rui")]),
          dm("d1", namedMember("lia", "accepted", "Lia"), "declined"),
        ],
        [debt("bar", "caio")],
        ["blocked"],
      ),
    ).toEqual([
      ["Grupo bar", ["bar:Ana"]],
      ["Grupo trip", ["trip:Caio"]],
    ]);
  });
});
