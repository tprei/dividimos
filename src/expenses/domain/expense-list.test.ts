import { describe, expect, it } from "vitest";
import type { ExpenseSummary } from "@/ledger/domain/expense-record";
import { isRowBehind } from "./expense-list";

const boat: ExpenseSummary = {
  id: "boat",
  groupId: "sitio",
  creatorId: "duda",
  status: "active",
  occurredOn: "2026-11-01",
  createdAt: "2026-11-02T10:04:00.000Z",
  versionNo: 1,
  title: "Passeio de barco",
  merchantName: null,
  expenseType: "single_amount",
  totalCents: 9_000,
  myShareCents: 0,
  myPaidCents: 0,
  participantCount: 2,
};
const claimed: ExpenseSummary = { ...boat, myShareCents: 4_500 };

describe("isRowBehind", () => {
  it("puts the row from before a claim behind the one after it, never the other way around", () => {
    expect(isRowBehind(boat, claimed)).toBe(true);
    expect(isRowBehind(claimed, boat)).toBe(false);
  });

  it("goes by the version first, since an edit can lower the viewer's part", () => {
    const cheaper: ExpenseSummary = { ...claimed, versionNo: 2, totalCents: 3_000, myShareCents: 1_500 };
    expect(isRowBehind(claimed, cheaper)).toBe(true);
    expect(isRowBehind(cheaper, claimed)).toBe(false);
  });

  it("leaves out a bill this device does not hold", () => {
    expect(isRowBehind(undefined, boat)).toBe(false);
  });
});
