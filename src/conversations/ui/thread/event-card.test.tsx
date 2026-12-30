import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GroupEvent } from "@/conversations/domain/message";
import {
  readConfirmationPreferences,
  updateConfirmationPreferences,
} from "@/expenses/infrastructure/confirmation-preferences";
import type { GroupPerson } from "@/groups/domain/event-names";
import type * as LedgerWriteIntent from "@/ledger/application/write-intent";
import type { BillMoney } from "@/ledger/domain/event-money";
import type { Settlement } from "@/ledger/domain/settlement-record";
import { useAppStore } from "@/store/app-store";
import { EventCard, type EventCardProps } from "./event-card";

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

const loadSettlement = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("@/settlements/application/load-payment", () => ({ loadSettlement }));

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: { children: React.ReactNode; href: string; [key: string]: unknown }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const meId = "ana";
const names: Record<string, string> = { ana: "você", bia: "Bia", caio: "Caio", beto: "Beto" };
const people: Record<string, GroupPerson> = {
  ana: { id: "ana", name: "Ana Lima", avatarUrl: null, isBot: false, isGuest: false },
  bia: { id: "bia", name: "Bia Ramos", avatarUrl: null, isBot: false, isGuest: false },
  caio: { id: "caio", name: "Caio Lima", avatarUrl: null, isBot: false, isGuest: false },
  beto: { id: "beto", name: "Beto", avatarUrl: null, isBot: false, isGuest: true },
};

function makeEvent(overrides: Partial<GroupEvent> = {}): GroupEvent {
  return {
    id: 1,
    groupId: "g1",
    actorId: "bia",
    kind: "settlement_recorded",
    expenseId: null,
    settlementId: "set-1",
    subjectUserId: null,
    payload: { amountCents: 5000, toUserId: meId, fromKind: "user", fromId: "bia" },
    createdAt: "2026-01-01T10:00:00Z",
    actor: null,
    expenseTitle: null,
    ...overrides,
  };
}

function makeBill(overrides: Partial<BillMoney> = {}): BillMoney {
  return {
    totalCents: 12000,
    previousTotalCents: null,
    myShareCents: 4000,
    myPaidCents: 0,
    payerIds: ["bia"],
    change: null,
    ...overrides,
  };
}

function billEvent(kind: GroupEvent["kind"], bill?: BillMoney): GroupEvent {
  return makeEvent({ kind, expenseId: "exp-42", settlementId: null, expenseTitle: "Almoço", payload: {}, bill });
}

function renderCard(event: GroupEvent, props: Partial<EventCardProps> = {}) {
  return render(
    <EventCard
      events={[event]}
      groupId="g1"
      copy={{ viewerId: meId, nameOf: (id) => names[id] ?? null, isDm: false }}
      personOf={(id) => people[id] ?? null}
      voided={false}
      {...props}
    />,
  );
}

function seedPayment(overrides: Partial<Settlement> = {}) {
  const settlement: Settlement = {
    id: "set-1",
    operationId: "op-1",
    groupId: "g1",
    fromKind: "user",
    fromId: "bia",
    toUserId: meId,
    amountCents: 5000,
    status: "confirmed",
    createdBy: "bia",
    createdAt: "2026-01-01T10:00:00Z",
    confirmedAt: null,
    voidedAt: null,
    voidedBy: null,
    ...overrides,
  };
  useAppStore.setState({ settlementDetails: { "set-1": settlement } });
}

const textOf = (testId: string) => (screen.getByTestId(testId).textContent ?? "").replace(/\u00a0/g, " ");

describe("EventCard bills", () => {
  it("shows who paid, the total and the viewer's part, and opens the bill", () => {
    renderCard(billEvent("expense_created", makeBill()));
    expect(textOf("event-expense-card")).toBe("AlmoçoR$ 120,00Bia pagousua parte R$ 40,00");
    expect(screen.getByRole("link")).toHaveAttribute("href", "/app/bill/exp-42");
  });

  it("strikes the old total when an edit changed it", () => {
    renderCard(billEvent("expense_edited", makeBill({ change: "total", previousTotalCents: 9000 })));
    expect(textOf("event-expense-card")).toBe("AlmoçoR$ 120,00Bia mudou o valorera R$ 90,00");
    expect(screen.getByText(/90,00/).closest("s")).not.toBeNull();
    expect(screen.getByText(/120,00/).closest("s")).toBeNull();
  });

  it("strikes a deleted bill and says who deleted it, without a total", () => {
    renderCard(billEvent("expense_deleted", makeBill()));
    expect(textOf("event-expense-card")).toBe("AlmoçoBia apagou");
    expect(screen.getByText("Almoço")).toHaveClass("line-through");
  });

  it("keeps a bill this device cannot open yet without inventing money", () => {
    renderCard(billEvent("expense_created"));
    expect(textOf("event-expense-card")).toBe("AlmoçoBia adicionou");
  });
});

describe("EventCard payments", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useAppStore.getState().reset();
  });

  const openUndo = () => {
    fireEvent.click(screen.getByTestId("event-settlement-card"));
    fireEvent.click(screen.getByRole("button", { name: "Desfazer pagamento" }));
  };
  const sentVoid = { kind: "void_settlement", groupId: "g1", targetId: "set-1" };

  it("says who paid whom, and that two people are even once nothing is left", () => {
    const { unmount } = renderCard(makeEvent());
    expect(screen.getByRole("button", { name: /Bia pagou\s*você\s*R\$\s50,00/ })).toBeInTheDocument();
    expect(screen.queryByText("Vocês estão quites")).toBeNull();
    unmount();

    renderCard(makeEvent({ clears: "pair" }));
    expect(screen.getByText("Vocês estão quites")).toBeInTheDocument();
  });

  it("does not call two other people Vocês", () => {
    renderCard(
      makeEvent({ clears: "pair", payload: { amountCents: 5000, toUserId: "caio", fromKind: "user", fromId: "bia" } }),
    );
    expect(screen.queryByText("Vocês estão quites")).toBeNull();
  });

  it("names a guest who paid", () => {
    renderCard(makeEvent({ payload: { amountCents: 5000, toUserId: meId, fromKind: "guest", fromId: "beto" } }));
    expect(screen.getByRole("button", { name: /Beto pagou/ })).toBeInTheDocument();
  });

  it("strikes an undone payment and leaves nothing to undo", () => {
    seedPayment({ status: "voided", voidedAt: "2026-01-02T10:00:00Z", voidedBy: "bia" });
    renderCard(makeEvent({ clears: "pair" }), { voided: true });
    expect(screen.getByText("Desfeito")).toBeInTheDocument();
    expect(screen.queryByText("Vocês estão quites")).toBeNull();
    expect(screen.getByText(/50,00/)).toHaveClass("line-through");

    fireEvent.click(screen.getByTestId("event-settlement-card"));
    expect(screen.getByTestId("settlement-detail-popover")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Desfazer pagamento" })).toBeNull();
  });

  it("opens the payment beside the card while its detail loads", () => {
    renderCard(makeEvent());
    fireEvent.click(screen.getByTestId("event-settlement-card"));
    expect(loadSettlement).toHaveBeenCalledExactlyOnceWith("set-1", "g1");
    expect(screen.getByTestId("settlement-detail-loading")).toBeInTheDocument();
    expect(textOf("event-settlement-card")).toContain("R$ 50,00");
  });

  it("undoes after asking", async () => {
    seedPayment();
    renderCard(makeEvent());
    openUndo();
    expect(mutations.voidSettlement).not.toHaveBeenCalled();
    const dialog = screen.getByRole("alertdialog", { name: /Desfazer/ });
    fireEvent.click(within(dialog).getByRole("button", { name: "Desfazer" }));
    await waitFor(() => expect(mutations.voidSettlement).toHaveBeenCalledExactlyOnceWith(sentVoid));
    await waitFor(() => expect(toastMocks.success).toHaveBeenCalledWith("Pagamento desfeito"));
  });

  it("remembers the choice not to be asked again", async () => {
    seedPayment();
    renderCard(makeEvent());
    openUndo();
    const dialog = screen.getByRole("alertdialog", { name: /Desfazer/ });
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Não perguntar de novo" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Desfazer" }));
    await waitFor(() => expect(mutations.voidSettlement).toHaveBeenCalledExactlyOnceWith(sentVoid));
    expect(readConfirmationPreferences(meId).confirmVoidSettlement).toBe(false);
  });

  it("undoes at once for someone who asked not to be asked, showing the wait on the button", async () => {
    seedPayment();
    updateConfirmationPreferences(meId, { confirmVoidSettlement: false });
    const voided = Promise.withResolvers<{ eventId: number }>();
    mutations.voidSettlement.mockReturnValueOnce(voided.promise);
    renderCard(makeEvent());
    openUndo();

    const button = await screen.findByRole("button", { name: "Desfazendo…" });
    expect(button).toBeDisabled();
    voided.resolve({ eventId: 2 });
    await waitFor(() => expect(screen.queryByTestId("settlement-detail-popover")).toBeNull());
    expect(mutations.voidSettlement).toHaveBeenCalledExactlyOnceWith(sentVoid);
  });

  it("keeps the confirmation open after a failed undo", async () => {
    mutations.voidSettlement.mockRejectedValueOnce(new Error("Falha na rede"));
    seedPayment();
    renderCard(makeEvent());
    openUndo();
    fireEvent.click(
      within(screen.getByRole("alertdialog", { name: /Desfazer/ })).getByRole("button", { name: "Desfazer" }),
    );
    await waitFor(() => expect(toastMocks.error).toHaveBeenCalled());
    expect(
      within(screen.getByRole("alertdialog", { name: /Desfazer/ })).getByRole("button", { name: "Desfazer" }),
    ).toBeEnabled();
  });

  it.each([
    ["the payer", { fromKind: "user", fromId: meId, toUserId: "bia" }, true],
    ["whoever a guest paid", { fromKind: "guest", fromId: "beto", toUserId: meId }, true],
    ["a third person", { fromKind: "user", fromId: "bia", toUserId: "caio" }, false],
    ["a third person, for a guest's payment", { fromKind: "guest", fromId: "beto", toUserId: "caio" }, false],
  ] as const)("offers the undo to %s", (_who, parties, offered) => {
    seedPayment(parties);
    renderCard(makeEvent({ payload: { amountCents: 5000, ...parties } }));
    fireEvent.click(screen.getByTestId("event-settlement-card"));
    expect(screen.getByTestId("settlement-detail-amount")).toBeInTheDocument();
    expect(screen.queryAllByRole("button", { name: "Desfazer pagamento" })).toHaveLength(offered ? 1 : 0);
  });

  it("writes a payment this device cannot open as a plain line", () => {
    renderCard(makeEvent({ payload: {} }));
    expect(textOf("event-sentence")).toBe("Bia registrou um pagamento");
    expect(screen.queryByTestId("event-settlement-card")).toBeNull();
  });
});

describe("EventCard people", () => {
  it("folds people who joined into one line", () => {
    const joined = (id: number, userId: string) =>
      makeEvent({
        id,
        kind: "member_joined",
        actorId: userId,
        subjectUserId: userId,
        settlementId: null,
        payload: {},
      });
    render(
      <EventCard
        events={[joined(1, "bia"), joined(2, "caio")]}
        groupId="g1"
        copy={{ viewerId: meId, nameOf: (id) => names[id] ?? null, isDm: false }}
        personOf={(id) => people[id] ?? null}
        voided={false}
      />,
    );
    expect(textOf("event-sentence")).toBe("Bia e Caio entraram no grupo");
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
