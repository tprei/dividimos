import { describe, expect, it, vi } from "vitest";
import { completeLedger } from "@/ledger/application/ready-ledger";
import type { DecryptedFact, MoneyV1 } from "@/ledger/domain/facts";
import { foldGroupLedger } from "@/ledger/domain/fold";
import { settlementsOf } from "@/ledger/domain/ledger-views";
import { useAppStore } from "@/store/app-store";
import { loadStaleSettlements } from "./load-payment";
import { moneyV1, expenseFact, settlementFact } from "@/test/fact-fixtures";

vi.mock("@/ledger/application/ready-ledger", () => ({ completeLedger: vi.fn() }));

const GROUP = "20000000-0000-0000-0000-000000000001";
const ANA = "00000000-0000-0000-0000-000000000001";
const JOAO = "00000000-0000-0000-0000-000000000002";
const ZE = "10000000-0000-0000-0000-000000000001";
const DINNER = "30000000-0000-0000-0000-000000000001";
const PAYMENT = "40000000-0000-0000-0000-000000000001";
const AT = "2026-11-02T10:00:00Z";

const money: MoneyV1 = moneyV1({
  totalCents: 2000,
  participants: [
    { kind: "user", userId: ANA },
    { kind: "guest", guestId: ZE, displayName: "Zé" },
  ],
  shares: [1000, 1000],
  payers: [{ participantIndex: 0, amountCents: 2000 }],
});

const unclaimed: DecryptedFact[] = [
  { kind: "membership", seq: 1, groupId: GROUP, userId: ANA, change: "accepted", createdAt: AT },
  { kind: "membership", seq: 2, groupId: GROUP, userId: JOAO, change: "accepted", createdAt: AT },
  expenseFact({
    seq: 3,
    groupId: GROUP,
    expenseId: DINNER,
    authorId: ANA,
    participantUserIds: [ANA],
    guestIds: [ZE],
    money,
    createdAt: AT,
  }),
  settlementFact({
    seq: 4,
    groupId: GROUP,
    settlementId: PAYMENT,
    fromKind: "guest",
    fromId: ZE,
    toUserId: ANA,
    authorId: ANA,
    amountCents: 1000,
    createdAt: AT,
  }),
];

describe("loadStaleSettlements", () => {
  it("reads an open payment again once its guest payer is claimed", async () => {
    const [opened] = settlementsOf(foldGroupLedger(GROUP, unclaimed));
    useAppStore.setState({ settlementDetails: { [PAYMENT]: opened } });
    const state = foldGroupLedger(GROUP, [
      ...unclaimed,
      { kind: "guest_claim", seq: 5, groupId: GROUP, guestId: ZE, userId: JOAO, createdAt: AT },
    ]);
    vi.mocked(completeLedger).mockResolvedValue(state);

    loadStaleSettlements({ groupId: GROUP, state, previousHealth: {} });

    await vi.waitFor(() => expect(useAppStore.getState().settlementDetails[PAYMENT].fromId).toBe(JOAO));
  });
});
