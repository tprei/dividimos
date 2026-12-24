import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EventCard } from "./event-card";
import {
  readConfirmationPreferences,
  updateConfirmationPreferences,
} from "@/expenses/infrastructure/confirmation-preferences";
import { useAppStore } from "@/store/app-store";
import type { GroupEvent } from "@/conversations/domain/message";
import type { GroupMember, GroupSnapshot } from "@/groups/domain/group";
import type { Settlement } from "@/ledger/domain/settlement-record";
import type * as LedgerWriteIntent from "@/ledger/application/write-intent";
import type { Me } from "@/people/domain/person";

const mutations = vi.hoisted(() => ({
  voidSettlement: vi.fn().mockResolvedValue({ eventId: 2 }),
}));
vi.mock("@/settlements/application/save-payment", () => mutations);

vi.mock("@/ledger/application/write-intent", async (importOriginal) => ({
  ...(await importOriginal<typeof LedgerWriteIntent>()),
  newVoidIntent: ({ groupId, settlementId }: { groupId: string; settlementId: string }) => ({
    kind: "void_settlement",
    groupId,
    targetId: settlementId,
  }),
}));

const toastMocks = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock("react-hot-toast", () => ({ default: toastMocks }));

vi.mock("@/settlements/application/load-payment", () => ({
  loadSettlement: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href} data-testid="link">
      {children}
    </a>
  ),
}));

const meId = "user-me";
const otherId = "user-other";

function member(userId: string, name: string): GroupMember {
  return {
    groupId: "g1",
    userId,
    status: "accepted",
    invitedBy: null,
    acceptedAt: "2026-01-01T10:00:00Z",
    user: { id: userId, handle: userId, name, avatarUrl: null, isBot: false },
  };
}

function makeSettlement(overrides: Partial<Settlement> = {}): Settlement {
  return {
    id: "set-1",
    operationId: "op-1",
    groupId: "g1",
    fromKind: "user",
    fromId: otherId,
    toUserId: meId,
    amountCents: 5000,
    status: "confirmed",
    createdBy: otherId,
    createdAt: "2026-01-01T10:00:00Z",
    confirmedAt: null,
    voidedAt: null,
    voidedBy: null,
    ...overrides,
  };
}

function makeEvent(overrides: Partial<GroupEvent> = {}): GroupEvent {
  return {
    id: 1,
    groupId: "g1",
    actorId: otherId,
    kind: "settlement_recorded",
    expenseId: null,
    settlementId: "set-1",
    subjectUserId: null,
    payload: { amountCents: 5000, toUserId: meId, fromKind: "user", fromId: otherId },
    createdAt: "2026-01-01T10:00:00Z",
    actor: { id: otherId, handle: "bob", name: "Bob Silva", avatarUrl: null, isBot: false },
    expenseTitle: null,
    ...overrides,
  };
}

const nameOf = (id: string) => (id === meId ? "Você" : "Bob Silva");

describe("EventCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });


  it("shows Confirmado with Desfazer for a settlement still present", async () => {
    const settlement = makeSettlement({ toUserId: meId, fromKind: "user", fromId: otherId });
    const event = makeEvent({ kind: "settlement_recorded", settlementId: settlement.id });

    render(
      <EventCard
        event={event}
        groupId="g1"
        meId={meId}
        settlement={settlement}
        latestStatus={null}
        nameOf={nameOf}
      />,
    );

    expect(screen.getByText("Confirmado")).toBeDefined();
    expect(screen.queryByTestId("event-confirm-settlement")).toBeNull();
    expect(screen.queryByTestId("event-reject-settlement")).toBeNull();

    fireEvent.click(screen.getByTestId("event-undo-settlement"));

    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Desfazer" }));
    await waitFor(() => {
      expect(mutations.voidSettlement).toHaveBeenCalledWith({
        kind: "void_settlement",
        groupId: "g1",
        targetId: "set-1",
      });
    });
    expect(toastMocks.success).toHaveBeenCalledWith("Pagamento desfeito");
  });

  it("voids without the dialog once the viewer opted out of confirmations", async () => {
    updateConfirmationPreferences(meId, { confirmVoidSettlement: false });
    const settlement = makeSettlement({ toUserId: meId, fromKind: "user", fromId: otherId });
    const event = makeEvent({ kind: "settlement_recorded", settlementId: settlement.id });

    render(
      <EventCard
        event={event}
        groupId="g1"
        meId={meId}
        settlement={settlement}
        latestStatus={null}
        nameOf={nameOf}
      />,
    );

    fireEvent.click(screen.getByTestId("event-undo-settlement"));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(mutations.voidSettlement).toHaveBeenCalledWith({
        kind: "void_settlement",
        groupId: "g1",
        targetId: "set-1",
      });
    });
  });

  it("shows Desfazendo… on the card while the undo runs", async () => {
    updateConfirmationPreferences(meId, { confirmVoidSettlement: false });
    const settlement = makeSettlement({ toUserId: meId, fromKind: "user", fromId: otherId });
    const event = makeEvent({ kind: "settlement_recorded", settlementId: settlement.id });
    const voided = Promise.withResolvers<{ eventId: number }>();
    mutations.voidSettlement.mockReturnValueOnce(voided.promise);

    render(
      <EventCard
        event={event}
        groupId="g1"
        meId={meId}
        settlement={settlement}
        latestStatus={null}
        nameOf={nameOf}
      />,
    );
    fireEvent.click(screen.getByTestId("event-undo-settlement"));

    await waitFor(() => {
      expect(screen.getByTestId("event-undo-settlement")).toHaveTextContent("Desfazendo…");
    });
    expect(screen.getByTestId("event-undo-settlement")).toBeDisabled();
    expect(screen.getByTestId("event-undo-settlement")).toHaveAttribute("aria-busy", "true");

    voided.resolve({ eventId: 2 });
    await waitFor(() => {
      expect(screen.getByTestId("event-undo-settlement")).toBeEnabled();
    });
  });

  it("remembers the do-not-ask choice made inside the dialog", async () => {
    const settlement = makeSettlement({ toUserId: meId, fromKind: "user", fromId: otherId });
    const event = makeEvent({ kind: "settlement_recorded", settlementId: settlement.id });

    render(
      <EventCard
        event={event}
        groupId="g1"
        meId={meId}
        settlement={settlement}
        latestStatus={null}
        nameOf={nameOf}
      />,
    );

    fireEvent.click(screen.getByTestId("event-undo-settlement"));
    fireEvent.click(screen.getByRole("checkbox", { name: "Não perguntar de novo" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Desfazer" }));

    await waitFor(() => {
      expect(mutations.voidSettlement).toHaveBeenCalledWith({
        kind: "void_settlement",
        groupId: "g1",
        targetId: "set-1",
      });
    });
    expect(readConfirmationPreferences(meId).confirmVoidSettlement).toBe(false);
  });

  it("opens confirmation dialog when Desfazer is clicked without invoking voidSettlement", async () => {
    useAppStore.setState({
      me: { id: meId } as Me,
      groups: { g1: { members: [member(meId, "Ana Lima"), member(otherId, "Bob Silva")] } as GroupSnapshot },
    });
    const settlement = makeSettlement({ toUserId: meId, fromKind: "user", fromId: otherId });
    const event = makeEvent({ kind: "settlement_recorded", settlementId: settlement.id });

    render(
      <EventCard
        event={event}
        groupId="g1"
        meId={meId}
        settlement={settlement}
        latestStatus={null}
        nameOf={nameOf}
      />,
    );

    fireEvent.click(screen.getByTestId("event-undo-settlement"));

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText("Bob Silva")).toBeInTheDocument();
    expect(dialog.getByText("Você")).toBeInTheDocument();
    expect(mutations.voidSettlement).not.toHaveBeenCalled();
  });

  it("dismisses confirmation with Escape without voiding the payment", async () => {
    const settlement = makeSettlement({ toUserId: meId, fromKind: "user", fromId: otherId });
    const event = makeEvent({ kind: "settlement_recorded", settlementId: settlement.id });

    render(
      <EventCard
        event={event}
        groupId="g1"
        meId={meId}
        settlement={settlement}
        latestStatus={null}
        nameOf={nameOf}
      />,
    );

    fireEvent.click(screen.getByTestId("event-undo-settlement"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(mutations.voidSettlement).not.toHaveBeenCalled();
  });

  it("keeps confirmation available after a failed undo", async () => {
    mutations.voidSettlement.mockRejectedValueOnce(new Error("Falha na rede"));
    const settlement = makeSettlement({ toUserId: meId, fromKind: "user", fromId: otherId });
    const event = makeEvent({ kind: "settlement_recorded", settlementId: settlement.id });

    render(
      <EventCard
        event={event}
        groupId="g1"
        meId={meId}
        settlement={settlement}
        latestStatus={null}
        nameOf={nameOf}
      />,
    );

    fireEvent.click(screen.getByTestId("event-undo-settlement"));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Desfazer" }));

    await waitFor(() => {
      expect(mutations.voidSettlement).toHaveBeenCalledWith({
        kind: "void_settlement",
        groupId: "g1",
        targetId: "set-1",
      });
    });
    await waitFor(() => {
      expect(toastMocks.error).toHaveBeenCalled();
    });
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Desfazer" })).toBeEnabled();
  });

  it("offers Desfazer to the payer as well", () => {
    const settlement = makeSettlement({ toUserId: otherId, fromKind: "user", fromId: meId });
    const event = makeEvent({ kind: "settlement_recorded", settlementId: settlement.id });

    render(
      <EventCard
        event={event}
        groupId="g1"
        meId={meId}
        settlement={settlement}
        latestStatus={null}
        nameOf={nameOf}
      />,
    );

    expect(screen.getByTestId("event-undo-settlement")).toBeDefined();
  });

  it("shows Desfeito without actions once the settlement is gone", () => {
    const event = makeEvent({ kind: "settlement_recorded" });

    render(
      <EventCard
        event={event}
        groupId="g1"
        meId={meId}
        settlement={null}
        latestStatus="voided"
        nameOf={nameOf}
      />,
    );

    expect(screen.getByText("Desfeito")).toBeDefined();
    expect(screen.queryByTestId("event-undo-settlement")).toBeNull();
  });

  it("links expense cards to the expense", () => {
    const event = makeEvent({
      id: 2,
      kind: "expense_created",
      expenseId: "exp-42",
      expenseTitle: "Almoço",
      settlementId: null,
      payload: { totalCents: 3500 },
    });

    render(
      <EventCard
        event={event}
        groupId="g1"
        meId={meId}
        settlement={null}
        latestStatus={null}
        nameOf={nameOf}
      />,
    );

    const link = screen.getByTestId("link");
    expect(link.getAttribute("href")).toBe("/app/bill/exp-42");
    expect(screen.getByText("Almoço")).toBeDefined();
    expect(screen.getByText("R$ 35,00")).toBeDefined();
  });

  it("offers Ver pagamento to a third member who cannot undo", () => {
    const thirdId = "user-third";
    const settlementBetweenOthers = makeSettlement({
      fromKind: "user",
      fromId: otherId,
      toUserId: thirdId,
    });
    const event = makeEvent({
      kind: "settlement_recorded",
      settlementId: settlementBetweenOthers.id,
      payload: { amountCents: 5000, fromKind: "user", fromId: otherId, toUserId: thirdId },
    });

    render(
      <EventCard event={event} groupId="g1" meId={meId} settlement={settlementBetweenOthers} latestStatus={null} nameOf={nameOf} />,
    );

    expect(screen.getByTestId("event-view-settlement")).toBeInTheDocument();
    expect(screen.queryByTestId("event-undo-settlement")).not.toBeInTheDocument();
  });

  it("opens the shared popover and keeps the event summary while the detail loads", async () => {
    const { loadSettlement } = await import("@/settlements/application/load-payment");
    const settlementBetweenOthers = makeSettlement({
      fromKind: "user",
      fromId: otherId,
      toUserId: "user-third",
    });
    const event = makeEvent({
      kind: "settlement_recorded",
      settlementId: settlementBetweenOthers.id,
    });

    render(
      <EventCard event={event} groupId="g1" meId={meId} settlement={settlementBetweenOthers} latestStatus={null} nameOf={nameOf} />,
    );

    fireEvent.click(screen.getByTestId("event-view-settlement"));

    await waitFor(() => {
      expect(loadSettlement).toHaveBeenCalledWith("set-1", "g1");
    });
    expect(screen.getByTestId("settlement-detail-popover")).toBeInTheDocument();
    expect(screen.getByTestId("event-settlement-card")).toHaveTextContent("R$ 50,00");
    expect(screen.getByTestId("settlement-detail-loading")).toBeInTheDocument();
  });

  it("renders the sentence for membership kinds without a card", () => {
    const event = makeEvent({
      id: 3,
      kind: "member_joined",
      actorId: otherId,
      subjectUserId: otherId,
      settlementId: null,
      expenseId: null,
      payload: {},
    });

    render(
      <EventCard
        event={event}
        groupId="g1"
        meId={meId}
        settlement={null}
        latestStatus={null}
        nameOf={nameOf}
      />,
    );

    expect(screen.getByTestId("event-sentence")).toBeDefined();
    expect(screen.getByText("Bob Silva entrou no grupo")).toBeDefined();
    expect(screen.queryByTestId("event-settlement-card")).toBeNull();
    expect(screen.queryByTestId("event-expense-card")).toBeNull();
  });

  it("renders a guest payer's name through the name lookup", () => {
    const settlement = makeSettlement({ fromKind: "guest", fromId: "guest-ana", toUserId: meId });
    const event = makeEvent({
      kind: "settlement_recorded",
      settlementId: settlement.id,
      subjectUserId: null,
      payload: { amountCents: 5000, fromKind: "guest", fromId: "guest-ana", toUserId: meId },
    });
    const lookup = vi.fn((id: string) => (id === "guest-ana" ? "Ana Convidada" : nameOf(id)));

    render(
      <EventCard
        event={event}
        groupId="g1"
        meId={meId}
        settlement={settlement}
        latestStatus={null}
        nameOf={lookup}
      />,
    );

    expect(lookup).toHaveBeenCalledWith("guest-ana");
    expect(
      within(screen.getByTestId("event-settlement-card")).getByText("Ana Convidada"),
    ).toBeDefined();
  });

  it("offers Desfazer to a guest-origin settlement's creditor only", () => {
    const creditorSettlement = makeSettlement({
      fromKind: "guest",
      fromId: "guest-ana",
      toUserId: meId,
    });
    const creditorEvent = makeEvent({
      kind: "settlement_recorded",
      settlementId: creditorSettlement.id,
      subjectUserId: null,
      payload: { amountCents: 5000, fromKind: "guest", fromId: "guest-ana", toUserId: meId },
    });
    const { unmount } = render(
      <EventCard
        event={creditorEvent}
        groupId="g1"
        meId={meId}
        settlement={creditorSettlement}
        latestStatus={null}
        nameOf={nameOf}
      />,
    );

    expect(screen.getByTestId("event-undo-settlement")).toBeDefined();
    unmount();

    const thirdSettlement = makeSettlement({
      fromKind: "guest",
      fromId: "guest-ana",
      toUserId: "user-third",
    });
    const thirdEvent = makeEvent({
      kind: "settlement_recorded",
      settlementId: thirdSettlement.id,
      subjectUserId: null,
      payload: { amountCents: 5000, fromKind: "guest", fromId: "guest-ana", toUserId: "user-third" },
    });
    render(
      <EventCard
        event={thirdEvent}
        groupId="g1"
        meId={meId}
        settlement={thirdSettlement}
        latestStatus={null}
        nameOf={nameOf}
      />,
    );

    expect(screen.queryByTestId("event-undo-settlement")).toBeNull();
    expect(screen.getByTestId("event-view-settlement")).toBeDefined();
  });
});
