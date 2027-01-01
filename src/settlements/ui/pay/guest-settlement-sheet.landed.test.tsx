import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PublishedGroupRead } from "@/groups/application/group-read-connections";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Me } from "@/people/domain/person";
import { emptyGroupLedgerState, type SettlementFoldEntry } from "@/ledger/domain/fold";
import { endLandedReceipts, onReceiptLanded } from "@/settlements/application/receive-from-guest";
import { recordSettlement, type SettlementMutationAck } from "@/settlements/application/save-payment";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { GuestSettlementSheet } from "./guest-settlement-sheet";

vi.mock("@/settlements/application/save-payment", () => ({ recordSettlement: vi.fn() }));

const ACK: SettlementMutationAck = { groupId: "group-1", ledgerVersion: 1, eventId: 1, settlementId: "settlement-1" };

const ALICE: Me = {
  id: "user-alice",
  handle: "alice",
  name: "Alice Souza",
  avatarUrl: null,
  isBot: false,
  email: "alice@example.com",
  onboarded: true,
  notificationPreferences: {},
};

function groupWithGuest(guestId: string): GroupSnapshot {
  return {
    group: {
      id: "group-1",
      kind: "group",
      name: "Churrasco",
      creatorId: "user-alice",
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmState: "normal",
    dmCounterparty: null,
    members: [],
    balances: [
      { kind: "guest", participantId: guestId, netCents: -10000 },
      { kind: "user", participantId: "user-alice", netCents: 10000 },
    ],
    guests: [{ id: guestId, displayName: "Nilo", expenseId: "e1", billCount: 1 }],
    settlements: [],
    recentExpenses: [],
    expenseCount: 1,
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-02T00:00:00Z",
    pairwiseEdges: [],
    archivedAt: null,
    financialHistorySharedAt: null,
    formerGuests: [],
    formerMembers: [],
  };
}

function openSheet(guestId: string) {
  useAppStore.setState({
    me: ALICE,
    ledgerRead: { "group-1": { kind: "ready", lastSeq: 1 } },
    groups: { "group-1": groupWithGuest(guestId) },
  });
  const onClose = vi.fn();
  const view = render(
    <GuestSettlementSheet
      groupId="group-1"
      creditorId="user-alice"
      guest={{ id: guestId, name: "Nilo" }}
      onClose={onClose}
    />,
  );
  return { ...view, onClose };
}

function submit(value: string) {
  const other = screen.queryByRole("button", { name: /^Outro valor/ });
  if (other) fireEvent.click(other);
  fireEvent.click(screen.getByRole("button", { name: /^Digitar outro valor/ }));
  fireEvent.change(screen.getByRole("textbox", { name: "Valor recebido" }), { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: "OK" }));
  fireEvent.click(screen.getByTestId("group-payment-confirm"));
}

function sentOperationIds(): string[] {
  return vi.mocked(recordSettlement).mock.calls.map(([input]) => input.operationId);
}

function ledgerWith(operationId: string, entry: Partial<SettlementFoldEntry> = {}): PublishedGroupRead {
  const settlement: SettlementFoldEntry = {
    seq: 2,
    settlementId: operationId,
    operationId,
    fromKind: "guest",
    fromId: "guest",
    toUserId: "user-alice",
    authorId: "user-alice",
    amountCents: 2000,
    allowOverpay: false,
    createdAt: "2026-01-02T10:00:00Z",
    valid: true,
    reason: null,
    voided: false,
    voidSeq: null,
    voidedAt: null,
    voidedBy: null,
    ...entry,
  };
  return {
    groupId: "group-1",
    state: { ...emptyGroupLedgerState("group-1"), lastSeq: 2, settlements: new Map([[operationId, settlement]]) },
    previousHealth: {},
  };
}

function publishLedgerWith(operationId: string, entry: Partial<SettlementFoldEntry> = {}) {
  act(() => endLandedReceipts(ledgerWith(operationId, entry)));
}

async function loseAnswer(value: string): Promise<string> {
  vi.mocked(recordSettlement).mockRejectedValueOnce(new RequestError("network"));
  submit(value);
  await screen.findByTestId("group-payment-error");
  const operationId = sentOperationIds().at(-1);
  if (operationId === undefined) throw new Error("No receipt was sent");
  return operationId;
}

describe("GuestSettlementSheet after a lost answer", () => {
  const announced = vi.fn();
  let stopAnnouncing: () => void;

  beforeEach(() => {
    vi.mocked(recordSettlement).mockReset();
    announced.mockReset();
    stopAnnouncing = onReceiptLanded(announced);
  });

  afterEach(() => stopAnnouncing());

  it("announces the amount that landed, not the one typed since, and closes", async () => {
    const sheet = openSheet("guest-landed");
    const operationId = await loseAnswer("20,00");
    submit("35,00");
    expect(await screen.findByText(/Registre o mesmo valor/)).toBeInTheDocument();

    publishLedgerWith("another-payment");
    expect(sheet.onClose).not.toHaveBeenCalled();

    publishLedgerWith(operationId);
    publishLedgerWith(operationId);
    expect(announced).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        groupId: "group-1",
        guestId: "guest-landed",
        creditorId: "user-alice",
        amountCents: 2000,
      }),
    );
    expect(sheet.onClose).toHaveBeenCalledTimes(1);
    expect(sentOperationIds()).toEqual([operationId]);
  });

  it("ignores a tap that arrives after the receipt landed and before the sheet is gone", async () => {
    openSheet("guest-late-tap");
    const operationId = await loseAnswer("20,00");

    endLandedReceipts(ledgerWith(operationId));
    fireEvent.click(screen.getByTestId("group-payment-confirm"));
    expect(sentOperationIds()).toEqual([operationId]);
  });

  it("keeps a landed receipt held until someone can be told", async () => {
    const sheet = openSheet("guest-nobody-listening");
    const operationId = await loseAnswer("20,00");
    sheet.unmount();
    stopAnnouncing();
    publishLedgerWith(operationId);

    stopAnnouncing = onReceiptLanded(announced);
    expect(announced).not.toHaveBeenCalled();
    publishLedgerWith(operationId);
    expect(announced).toHaveBeenCalledTimes(1);
  });

  it("leaves another guest's open sheet alone", async () => {
    const first = openSheet("guest-landed-first");
    const operationId = await loseAnswer("20,00");
    first.unmount();

    const other = openSheet("guest-landed-other");
    publishLedgerWith(operationId);
    expect(announced).toHaveBeenCalledTimes(1);
    expect(other.onClose).not.toHaveBeenCalled();
  });

  it("closes a reopened sheet too, so a redo cannot become a second receipt", async () => {
    const first = openSheet("guest-landed-reopened");
    const operationId = await loseAnswer("20,00");
    first.unmount();

    const reopened = openSheet("guest-landed-reopened");
    publishLedgerWith(operationId);
    expect(reopened.onClose).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the same amount", "20,00"],
    ["another amount", "35,00"],
  ])(
    "announces a receipt whose sheet is gone, and records the next one of %s as a new payment",
    async (label, value) => {
      const guestId = `guest-next-${label}`;
      const first = openSheet(guestId);
      const operationId = await loseAnswer("20,00");
      first.unmount();
      publishLedgerWith(operationId);
      expect(announced).toHaveBeenCalledTimes(1);

      vi.mocked(recordSettlement).mockResolvedValueOnce(ACK);
      const next = openSheet(guestId);
      submit(value);
      await waitFor(() => expect(next.onClose).toHaveBeenCalledTimes(1));
      expect(sentOperationIds()).toHaveLength(2);
      expect(sentOperationIds()[1]).not.toBe(operationId);
    },
  );

  it.each<[string, Partial<SettlementFoldEntry>]>([
    ["undone", { voided: true }],
    ["refused", { valid: false, reason: "settlement_guest_former" }],
  ])("leaves an %s receipt to the retry instead of announcing it", async (label, entry) => {
    const sheet = openSheet(`guest-${label}`);
    const operationId = await loseAnswer("20,00");

    publishLedgerWith(operationId, entry);
    expect(announced).not.toHaveBeenCalled();
    expect(sheet.onClose).not.toHaveBeenCalled();

    vi.mocked(recordSettlement).mockRejectedValueOnce(new RequestError("settlement_voided"));
    submit("20,00");
    expect(await screen.findByText("Esse pagamento foi desfeito.")).toBeInTheDocument();
    expect(sentOperationIds()).toEqual([operationId, operationId]);
  });

  it("keeps a receipt for its own account while another one is signed in", async () => {
    const sheet = openSheet("guest-account-switch");
    const operationId = await loseAnswer("20,00");
    sheet.unmount();

    useAppStore.setState({ me: { ...ALICE, id: "user-bia" } });
    publishLedgerWith(operationId);
    expect(announced).not.toHaveBeenCalled();

    useAppStore.setState({ me: ALICE });
    publishLedgerWith(operationId);
    expect(announced).toHaveBeenCalledTimes(1);
  });

  it("leaves a receipt to its own answer while it is still being sent", async () => {
    const answer = Promise.withResolvers<SettlementMutationAck>();
    vi.mocked(recordSettlement).mockReturnValueOnce(answer.promise);
    const sheet = openSheet("guest-shown-first");
    submit("20,00");
    publishLedgerWith(sentOperationIds()[0]);
    expect(sheet.onClose).not.toHaveBeenCalled();

    answer.resolve(ACK);
    await waitFor(() => expect(sheet.onClose).toHaveBeenCalledTimes(1));
    expect(announced).not.toHaveBeenCalled();
  });
});
