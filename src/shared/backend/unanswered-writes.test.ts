import { describe, expect, it } from "vitest";
import { startNewSession } from "@/shared/backend/session";
import { RequestError, type RequestErrorCode } from "@/shared/kernel/request-error";
import { createUnansweredWrites } from "./unanswered-writes";

type Bill = { id: string; title: string };

const MOQUECA: Bill = { id: "write-moqueca", title: "Moqueca" };

function heldBills() {
  const bills = createUnansweredWrites<Bill>(new Set(["fact_rejected"]));
  const fail = async (code: RequestErrorCode) => {
    const error = new RequestError(code);
    await expect(bills.send(MOQUECA, () => Promise.reject(error))).rejects.toBe(error);
  };
  return { bills, fail, find: () => bills.find(({ title }) => title === "Moqueca") };
}

describe("a write whose answer was lost", () => {
  it("is found until it is answered", async () => {
    const { bills, fail, find } = heldBills();
    await fail("network");
    expect(find()).toEqual({ id: "write-moqueca", title: "Moqueca" });

    await expect(bills.send(MOQUECA, () => Promise.resolve("stored"))).resolves.toBe("stored");
    expect(find()).toBeUndefined();
  });

  it("is not offered while it is being sent again", async () => {
    const { bills, fail, find } = heldBills();
    await fail("network");
    const answer = Promise.withResolvers<string>();
    const retry = bills.send(MOQUECA, () => answer.promise);
    expect(find()).toBeUndefined();

    answer.reject(new RequestError("network"));
    await expect(retry).rejects.toMatchObject({ code: "network" });
    expect(find()).toEqual({ id: "write-moqueca", title: "Moqueca" });
  });

  it.each(["unauthenticated", "invalid_argument", "not_a_member"] as const)(
    "is kept when its retry is refused with %s",
    async (code) => {
      const { fail, find } = heldBills();
      await fail("network");
      await fail(code);
      expect(find()).toEqual({ id: "write-moqueca", title: "Moqueca" });
    },
  );

  it("is dropped when its retry gets an answer that rules it out for good", async () => {
    const { fail, find } = heldBills();
    await fail("network");
    await fail("fact_rejected");
    expect(find()).toBeUndefined();
  });

  it("is kept when the session ended while it was being sent, whatever arrives late", async () => {
    const { bills, find } = heldBills();
    const answer = Promise.withResolvers<string>();
    const cutOff = bills.send(MOQUECA, () => answer.promise);
    startNewSession();
    expect(find()).toEqual({ id: "write-moqueca", title: "Moqueca" });

    answer.reject(new RequestError("fact_rejected"));
    await expect(cutOff).rejects.toMatchObject({ code: "fact_rejected" });
    expect(find()).toEqual({ id: "write-moqueca", title: "Moqueca" });
  });

  it("is kept when the send of an ended session succeeds late, before it is sent again", async () => {
    const { bills, find } = heldBills();
    const late = Promise.withResolvers<string>();
    const cutOff = bills.send(MOQUECA, () => late.promise);
    startNewSession();

    late.resolve("stored");
    await expect(cutOff).resolves.toBe("stored");
    expect(find()).toEqual({ id: "write-moqueca", title: "Moqueca" });
  });

  it("is kept when the send of an ended session succeeds late and the one running now is refused", async () => {
    const { bills, find } = heldBills();
    const late = Promise.withResolvers<string>();
    const refused = Promise.withResolvers<string>();
    const cutOff = bills.send(MOQUECA, () => late.promise);
    startNewSession();
    const retry = bills.send(MOQUECA, () => refused.promise);

    late.resolve("stored");
    await expect(cutOff).resolves.toBe("stored");
    refused.reject(new RequestError("unauthenticated"));
    await expect(retry).rejects.toMatchObject({ code: "unauthenticated" });
    expect(find()).toEqual({ id: "write-moqueca", title: "Moqueca" });
  });

  it("does not come back after everything was cleared", async () => {
    const { bills, find } = heldBills();
    const answer = Promise.withResolvers<string>();
    const cutOff = bills.send(MOQUECA, () => answer.promise);
    startNewSession();
    bills.clear();

    answer.reject(new RequestError("network"));
    await expect(cutOff).rejects.toMatchObject({ code: "network" });
    expect(find()).toBeUndefined();
  });
});

it("does not hold a write refused on its first try", async () => {
  const { fail, find } = heldBills();
  await fail("invalid_argument");
  expect(find()).toBeUndefined();
});

it("keeps a stored write when the work after its answer is refused", async () => {
  const { bills, find } = heldBills();
  const send = bills.send(MOQUECA, async (markStored) => {
    markStored();
    throw new RequestError("fact_rejected");
  });
  await expect(send).rejects.toMatchObject({ code: "fact_rejected" });
  expect(find()).toEqual({ id: "write-moqueca", title: "Moqueca" });
});
