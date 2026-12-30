import { beforeEach, describe, expect, it } from "vitest";
import { useDraftStore } from "@/expenses/application/draft-store";
import { dmSnapshotWith, me, namedMember, snapshot } from "@/test/store-fixtures";
import type { GroupGuest } from "@/ledger/domain/spending";
import { useAppStore } from "@/store/app-store";
import { addGuestToBill, addPersonToBill, joinEntryGroup, leaveGroup, takeBillToGroup } from "./bill-company";

const alice = namedMember(me.id, "accepted", me.name);
const bob = namedMember("user-2", "accepted", "Bob Reis");
const carla = namedMember("user-3", "invited", "Carla Dias");
const duda = namedMember("user-4", "accepted", "Duda Nunes");

const joao: GroupGuest = { id: "guest-joao", displayName: "João", expenseId: "boat", billCount: 2, onLastBill: true };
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
      trip: snapshot("trip", { members: [alice, bob], guests: [joao, bia] }),
      dm1: dmSnapshotWith("dm1", [alice, bob]),
    },
    groupOrder: ["g1", "trip", "dm1"],
  });
  draft().setCurrentUser(me);
  draft().createExpense("Churrasco", "single_amount");
  draft().updateExpense({ totalAmountInput: 18600 });
});

describe("taking a bill to a group", () => {
  it("brings everyone who accepted, starts the division over and keeps the guests typed for it", () => {
    draft().addGuest("Mari");
    draft().splitBillEqually([me.id]);
    draft().setPayerFull(me.id);

    takeBillToGroup("g1", me);

    expect(draft().expense?.groupId).toBe("g1");
    expect(peopleIds()).toEqual([me.id, "user-2", "user-4"]);
    expect(draft().guests.map((guest) => guest.name)).toEqual(["Mari"]);
    expect(draft().billSplits).toEqual([]);
    expect(draft().payers).toEqual([]);
    expect(draft().totalAmountInput).toBe(18600);
  });

  it("brings the guests of the group's last bill as the same people", () => {
    takeBillToGroup("trip", me);
    expect(guests()).toEqual([["João", joao.id]]);
  });

  it("takes a name typed before the group was chosen for the guest the group already has", () => {
    draft().addGuest("joao ");
    draft().addGuest("BIA");
    draft().addGuest("Mari");
    takeBillToGroup("trip", me);
    expect(guests()).toEqual([["João", joao.id], ["Bia", bia.id], ["Mari", null]]);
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

describe("adding a guest by name", () => {
  it("brings in the guest the group already has, once", () => {
    takeBillToGroup("trip", me);
    addGuestToBill("bia");
    addGuestToBill("João", "11988887777");
    expect(guests()).toEqual([["João", joao.id], ["Bia", bia.id]]);
  });

  it("makes somebody new of a name the group does not know", () => {
    takeBillToGroup("trip", me);
    addGuestToBill("João Pedro", "11988887777");
    expect(guests()).toEqual([["João", joao.id], ["João Pedro", null]]);
    expect(draft().guests[1].phone).toBe("11988887777");
  });
});

describe("switching between one total and a list of items", () => {
  it("keeps the name, the day and the people", () => {
    takeBillToGroup("g1", me);
    draft().setOccurredOn("2026-07-20");
    draft().setExpenseType("itemized");
    expect(draft().expense).toMatchObject({ title: "Churrasco", expenseType: "itemized", groupId: "g1", serviceFeeBasisPoints: 1000 });
    expect(draft().occurredOn).toBe("2026-07-20");
    expect(peopleIds()).toEqual([me.id, "user-2", "user-4"]);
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
