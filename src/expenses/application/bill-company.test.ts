import { beforeEach, describe, expect, it, vi } from "vitest";
import { useDraftStore } from "@/expenses/application/draft-store";
import { dmSnapshotWith, me, namedMember, readyReads, snapshot } from "@/test/store-fixtures";
import type { GroupGuest } from "@/ledger/domain/spending";
import { useAppStore } from "@/store/app-store";
import {
  addGuestToBill,
  addPersonToBill,
  bringAwaitedGuests,
  joinEntryGroup,
  leaveGroup,
  readAwaitedGuests,
  switchBillType,
  takeBillToGroup,
} from "./bill-company";

const mocks = vi.hoisted(() => ({ loadGroup: vi.fn(async () => undefined) }));
vi.mock("@/groups/application/load-group", () => ({ loadGroup: mocks.loadGroup }));

const alice = namedMember(me.id, "accepted", me.name);
const bob = namedMember("user-2", "accepted", "Bob Reis");
const carla = namedMember("user-3", "invited", "Carla Dias");
const duda = namedMember("user-4", "accepted", "Duda Nunes");

const joao: GroupGuest = { id: "guest-joao", displayName: "João", expenseId: "boat", billCount: 2 };
const bia: GroupGuest = { id: "guest-bia", displayName: "Bia", expenseId: "breakfast", billCount: 1 };

const draft = () => useDraftStore.getState();
const peopleIds = () => draft().participants.map((person) => person.id);
const guests = () => draft().guests.map(({ name, remoteId }) => [name, remoteId]);

beforeEach(() => {
  localStorage.clear();
  draft().reset();
  useAppStore.getState().reset();
  useAppStore.setState({
    groups: {
      g1: snapshot("g1", { members: [alice, bob, carla, duda] }),
      trip: snapshot("trip", {
        members: [alice, bob],
        guests: [joao, bia],
        lastBillPeople: [me.id, "user-2", joao.id],
      }),
      dm1: dmSnapshotWith("dm1", [alice, bob]),
    },
    groupOrder: ["g1", "trip", "dm1"],
    ledgerRead: readyReads("g1", "trip", "dm1"),
  });
  draft().setCurrentUser(me);
  draft().createExpense("Churrasco", "single_amount");
  draft().updateExpense({ totalAmountInput: 18600 });
});

describe("taking a bill to a group", () => {
  it("brings everyone in the group, invited or not, starts the division over and keeps the guests", () => {
    draft().addGuest("Mari");
    draft().splitBillEqually([me.id]);
    draft().setPayerFull(me.id);

    takeBillToGroup("g1", me);

    expect(draft().expense?.groupId).toBe("g1");
    expect(peopleIds()).toEqual([me.id, "user-2", "user-3", "user-4"]);
    expect(draft().guests.map((guest) => guest.name)).toEqual(["Mari"]);
    expect(draft().billSplits).toEqual([]);
    expect(draft().payers).toEqual([]);
    expect(draft().totalAmountInput).toBe(18600);
  });

  it("keeps somebody typed before the group was chosen as somebody new, numbered beside a guest with that name", () => {
    draft().addGuest("João");
    takeBillToGroup("trip", me);
    expect(guests()).toEqual([
      ["João", joao.id],
      ["Bia", bia.id],
      ["João 2", null],
    ]);
    leaveGroup(me);
    expect(guests()).toEqual([["João", null]]);
  });

  it("numbers a new guest called like one the group already has, also when that one is not on the bill", () => {
    takeBillToGroup("trip", me);
    draft().removeGuest(joao.id);
    addGuestToBill("joão");
    addGuestToBill("Léo");
    expect(guests()).toEqual([
      ["Bia", bia.id],
      ["joão 2", null],
      ["Léo", null],
    ]);
  });

  it("answers with the group the bill was opened from only while nobody was chosen", () => {
    joinEntryGroup({ dm: null, entryGroupId: "g1" }, me);
    expect(draft().expense?.groupId).toBe("g1");
  });

  it("does not take people already chosen to the group the bill was opened from", () => {
    addPersonToBill(duda.user);
    joinEntryGroup({ dm: null, entryGroupId: "g1" }, me);
    expect(draft().expense?.groupId).toBe("");
    expect(peopleIds()).toEqual([me.id, "user-4"]);
  });
});

describe("starting from the group's last bill", () => {
  const joaoInBill = { id: "guest-joao", name: "João", remoteId: "guest-joao" };

  beforeEach(() => {
    const group = snapshot("g1", {
      members: [alice, bob, carla, duda],
      guests: [joao],
      lastBillPeople: ["user-2", "guest-joao", "somebody-who-left"],
    });
    useAppStore.setState({ groups: { g1: group }, groupOrder: ["g1"] });
  });

  it("divides among its people and me, and keeps the others on hand", () => {
    takeBillToGroup("g1", me);
    expect(peopleIds()).toEqual([me.id, "user-2", "user-3", "user-4"]);
    expect(draft().guests).toEqual([joaoInBill]);
    expect(draft().billSplits.map(({ userId, computedAmountCents }) => [userId, computedAmountCents])).toEqual([
      [me.id, 6200],
      ["user-2", 6200],
      ["guest-joao", 6200],
    ]);
  });

  it("keeps the same people in when the bill turns into items and back", () => {
    takeBillToGroup("g1", me);
    switchBillType("itemized", me);
    expect(peopleIds()).toEqual([me.id, "user-2"]);
    expect(draft().guests).toEqual([joaoInBill]);
    switchBillType("single_amount", me);
    expect(peopleIds()).toEqual([me.id, "user-2", "user-3", "user-4"]);
    expect(draft().billSplits.map(({ userId }) => userId)).toEqual([me.id, "user-2", "guest-joao"]);
  });
});

describe("a group whose bills were not read yet", () => {
  const trip = snapshot("trip", {
    members: [alice, bob, carla, duda],
    guests: [joao, bia],
    lastBillPeople: [me.id, "user-2", joao.id],
  });
  const read = () => useAppStore.setState({ groups: { trip }, ledgerRead: readyReads("trip") });
  const includedIds = () => draft().billSplits.map(({ userId }) => userId);

  beforeEach(() => {
    // What the phone kept from last time: Bia was the one on the last bill then.
    const kept = { ...trip, lastBillPeople: [me.id, bia.id] };
    useAppStore.setState({ groups: { trip: kept }, ledgerRead: { trip: { kind: "stale", lastSeq: 1 } } });
    mocks.loadGroup.mockReset().mockResolvedValue(undefined);
  });

  it("starts from its last bill once it is known, and only then", () => {
    takeBillToGroup("trip", me);
    bringAwaitedGuests(me);
    expect(draft()).toMatchObject({ guests: [], awaitsGroupGuests: true });
    expect(peopleIds()).toEqual([me.id, "user-2", "user-3", "user-4"]);

    read();
    expect(bringAwaitedGuests(me)).toBe(true);
    expect(includedIds()).toEqual([me.id, "user-2", joao.id]);

    draft().removeGuest(joao.id);
    expect(bringAwaitedGuests(me)).toBe(false);
    expect(guests()).not.toContainEqual(["João", joao.id]);
  });

  it("starts from it too after the last screen wrote the equal division down", () => {
    takeBillToGroup("trip", me);
    draft().splitBillEqually(peopleIds());
    read();
    expect(bringAwaitedGuests(me)).toBe(true);
    expect(includedIds()).toEqual([me.id, "user-2", joao.id]);
  });

  it("keeps who was chosen in the meantime, and nobody else comes in alone", () => {
    takeBillToGroup("trip", me);
    draft().removeParticipant("user-4");
    draft().addGuest("Mari");
    read();
    expect(bringAwaitedGuests(me)).toBe(false);
    expect(peopleIds()).toEqual([me.id, "user-2", "user-3"]);
    expect(guests()).toEqual([["Mari", null]]);
    expect(draft().awaitsGroupGuests).toBe(false);
  });

  it("keeps a name typed in the meantime as somebody new, even when the group has a guest with it", () => {
    takeBillToGroup("trip", me);
    addGuestToBill("Bia");
    read();
    bringAwaitedGuests(me);
    expect(guests()).toEqual([["Bia 2", null]]);
  });

  it("keeps waiting when the bill turns into items, and stops once it leaves the group", () => {
    takeBillToGroup("trip", me);
    switchBillType("itemized", me);
    expect(draft()).toMatchObject({ guests: [], awaitsGroupGuests: true });
    draft().setGroupSelection(null);
    expect(draft().awaitsGroupGuests).toBe(false);
  });

  it("asks for the group again when the read it joined was thrown away", async () => {
    mocks.loadGroup.mockResolvedValueOnce(undefined).mockImplementationOnce(async () => {
      read();
      return undefined;
    });
    await readAwaitedGuests("trip");
    expect(mocks.loadGroup).toHaveBeenCalledTimes(2);
  });

  it("fails when the bills are still unread after asking", async () => {
    await expect(readAwaitedGuests("trip")).rejects.toMatchObject({ code: "group_locked" });
  });
});

describe("leaving where the bill was going", () => {
  it("leaves the group's people behind with the group", () => {
    takeBillToGroup("g1", me);
    leaveGroup(me);
    expect(draft().expense?.groupId).toBe("");
    expect(peopleIds()).toEqual([me.id]);
  });

  it("leaves the group's guests behind too, and keeps the ones typed for the bill", () => {
    takeBillToGroup("trip", me);
    addGuestToBill("Mari");
    takeBillToGroup("g1", me);
    expect(guests()).toEqual([["Mari", null]]);

    takeBillToGroup("trip", me);
    leaveGroup(me);
    expect(guests()).toEqual([["Mari", null]]);
  });

  it("turns a conversation into a new group when somebody else comes in, keeping both people", () => {
    draft().createExpenseFromDm("dm1", bob.user);
    addGuestToBill("Mari", "11988887777");
    expect(draft().expense?.groupId).toBe("");
    expect(peopleIds()).toEqual([me.id, "user-2"]);
    expect(draft().guests).toMatchObject([{ name: "Mari", phone: "11988887777" }]);
  });

  it("keeps the group when a guest joins a bill that is already in one", () => {
    takeBillToGroup("g1", me);
    addGuestToBill("Mari");
    expect(draft().expense?.groupId).toBe("g1");
  });
});

it("makes somebody new of a name the group already has, whether typed or from the contacts", () => {
  takeBillToGroup("trip", me);
  addGuestToBill("bia");
  addGuestToBill("João", "11988887777");
  expect(draft().guests.filter(({ remoteId }) => remoteId === null)).toMatchObject([
    { name: "bia 2" },
    { name: "João 2", phone: "11988887777" },
  ]);
});

describe("switching between one total and a list of items", () => {
  it("keeps the name, the day and the people", () => {
    takeBillToGroup("g1", me);
    draft().setOccurredOn("2026-07-20");
    draft().setExpenseType("itemized");
    expect(draft().expense).toMatchObject({
      title: "Churrasco",
      expenseType: "itemized",
      groupId: "g1",
      serviceFeeBasisPoints: 1000,
    });
    expect(draft().occurredOn).toBe("2026-07-20");
    expect(peopleIds()).toEqual([me.id, "user-2", "user-3", "user-4"]);
  });

  it("brings the typed total back from an empty list", () => {
    draft().setExpenseType("itemized");
    draft().setExpenseType("single_amount");
    expect(draft().totalAmountInput).toBe(18600);
    expect(draft().expense?.serviceFeeBasisPoints).toBe(0);
  });

  it("turns the items, with the service fee, into the total", () => {
    draft().setExpenseType("itemized");
    draft().addItem({ description: "Pizza", quantity: 1000, unitPriceCents: 10000, totalPriceCents: 10000 });
    draft().setExpenseType("single_amount");
    expect(draft().totalAmountInput).toBe(11000);
    expect(draft().items).toEqual([]);
  });
});
