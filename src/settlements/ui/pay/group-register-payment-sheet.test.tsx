import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { runBackHandlers, __resetBackHandlerStackForTests } from "@/shared/device/back-handler";
import { useAppStore } from "@/store/app-store";
import { balance, snapshot } from "@/test/store-fixtures";
import {
  GroupRegisterPaymentSheet,
  type GroupPaymentCounterparty,
  type GroupPaymentStatus,
} from "./group-register-payment-sheet";

const MEMBERS: GroupPaymentCounterparty[] = [
  { id: "user-bob", name: "Bob Santos", avatarUrl: null, handle: "bob", owedByMeCents: 5000, owedToMeCents: 2500 },
  { id: "user-carol", name: "Carol Dias", avatarUrl: null, handle: "carol", owedByMeCents: 3000, owedToMeCents: 1000 },
];

const ME = { id: "user-alice", name: "Alice Lima", avatarUrl: null };

const DAVE: GroupPaymentCounterparty = {
  id: "user-dave",
  name: "Dave Souza",
  avatarUrl: null,
  handle: "dave",
  owedByMeCents: 0,
  owedToMeCents: 0,
};

function oweInGroup(cents: number) {
  useAppStore.setState({ groups: { "group-1": snapshot("group-1", { balances: [balance(ME.id, -cents)] }) } });
}

function renderSheet(
  status?: GroupPaymentStatus,
  counterparties = MEMBERS,
  onDismiss = vi.fn(),
  onLeavePending = vi.fn(),
) {
  const onConfirm = vi.fn();
  render(
    <GroupRegisterPaymentSheet
      groupId="group-1"
      currentUser={ME}
      counterparties={counterparties}
      onConfirm={onConfirm}
      onDismiss={onDismiss}
      onLeavePending={onLeavePending}
      status={status}
    />,
  );
  return { onConfirm, onDismiss, onLeavePending, user: userEvent.setup() };
}

function setAmountText(value: string) {
  fireEvent.click(screen.getByRole("button", { name: /^Outro valor/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Digitar outro valor/ }));
  fireEvent.change(screen.getByRole("textbox"), { target: { value } });
}

const direction = (name: string) =>
  within(screen.getByRole("radiogroup", { name: "Quem pagou?" })).getByRole("radio", { name });
const NBSP = "\u00a0";

describe("GroupRegisterPaymentSheet", () => {
  beforeEach(() => {
    __resetBackHandlerStackForTests();
    useAppStore.setState({ groups: {} });
  });

  it("dismissing over a background control does not activate that control", async () => {
    const undo = vi.fn();
    const undoButton = document.createElement("button");
    undoButton.textContent = "Desfazer";
    undoButton.addEventListener("click", undo);
    document.body.appendChild(undoButton);

    const { onDismiss, user } = renderSheet();

    // The tap that closes the form lands on the backdrop, never on the
    // settlement control underneath it.
    const backdrop = document.querySelector('[data-slot="dialog-overlay"]');
    expect(backdrop).not.toBeNull();
    await user.click(backdrop as HTMLElement);

    expect(onDismiss).toHaveBeenCalled();
    expect(undo).not.toHaveBeenCalled();
  });

  it("consumes back navigation without dismissing during confirming status", () => {
    const onDismiss = vi.fn();
    renderSheet("confirming", undefined, onDismiss);

    runBackHandlers();
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("sets aria-busy on the sheet wrapper while confirming", () => {
    renderSheet("confirming");
    expect(screen.getByTestId("group-payment-sheet")).toHaveAttribute("aria-busy", "true");
  });

  it("shows pending state after 15s and its exit honours onLeavePending, not onDismiss", () => {
    vi.useFakeTimers();
    try {
      const onDismiss = vi.fn();
      const onLeavePending = vi.fn();
      renderSheet("confirming", undefined, onDismiss, onLeavePending);

      expect(screen.queryByTestId("group-payment-pending")).not.toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(15000);
      });

      expect(screen.getByTestId("group-payment-pending")).toBeInTheDocument();
      expect(screen.getByText("Pendente")).toBeInTheDocument();
      expect(screen.getByText(/Se o pagamento tiver sido registrado/)).toBeInTheDocument();

      const exitBtn = screen.getByRole("button", { name: "Sair por enquanto" });
      fireEvent.click(exitBtn);
      expect(onLeavePending).toHaveBeenCalledTimes(1);
      expect(onDismiss).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
  it("preselects the largest open balance, its direction and the whole debt", () => {
    renderSheet(undefined, [
      { ...MEMBERS[0], owedByMeCents: 0, owedToMeCents: 800 },
      { ...MEMBERS[1], owedByMeCents: 0, owedToMeCents: 9000 },
    ]);

    const people = screen.getByRole("radiogroup", { name: "Com quem?" });
    expect(within(people).getByRole("radio", { name: "Carol Dias" })).toBeChecked();
    expect(within(people).getByRole("radio", { name: "Bob Santos" })).not.toBeChecked();
    expect(direction("Carol pagou")).toBeChecked();
    expect(screen.getByRole("button", { name: `Registrar R$${NBSP}90,00` })).toBeEnabled();
  });

  it("does not ask who when there is only one person", () => {
    renderSheet(undefined, [MEMBERS[0]]);

    expect(screen.queryByRole("radiogroup", { name: "Com quem?" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Registrar pagamento" })).toHaveTextContent("Bob Santos");
  });

  it("closes without a question until someone changes the amount", async () => {
    const { onDismiss, user } = renderSheet();
    await user.click(screen.getByRole("button", { name: /^Metade/ }));
    await user.keyboard("{Escape}");
    await user.click(await screen.findByRole("button", { name: "Continuar editando" }));
    expect(onDismiss).not.toHaveBeenCalled();

    await user.click(
      within(screen.getByRole("radiogroup", { name: "Com quem?" })).getByRole("radio", { name: "Carol Dias" }),
    );
    await user.keyboard("{Escape}");
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("reports the chosen member, direction, and amount in cents", async () => {
    const { onConfirm, user } = renderSheet();

    const people = screen.getByRole("radiogroup", { name: "Com quem?" });
    await user.click(within(people).getByRole("radio", { name: "Carol Dias" }));
    expect(direction("Você pagou")).toBeChecked();
    setAmountText("3,00");
    await user.click(screen.getByTestId("group-payment-confirm"));

    expect(onConfirm).toHaveBeenCalledWith({
      counterpartyId: "user-carol",
      payerIsSelf: true,
      amountCents: 300,
      allowOverpay: false,
    });
  });

  it("starts over at the other debt when the other person paid", async () => {
    const { onConfirm, user } = renderSheet();

    setAmountText("40,00");
    await user.click(direction("Bob pagou"));
    await user.click(screen.getByRole("button", { name: `Registrar R$${NBSP}25,00` }));

    expect(onConfirm).toHaveBeenCalledWith({
      counterpartyId: "user-bob",
      payerIsSelf: false,
      amountCents: 2500,
      allowOverpay: false,
    });
  });

  it("cannot confirm without an amount", async () => {
    const { onConfirm, user } = renderSheet();

    setAmountText("");
    await user.click(screen.getByTestId("group-payment-confirm"));

    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("ignores a second confirm while the first is in flight", async () => {
    const { onConfirm, user } = renderSheet("confirming");

    await user.click(screen.getByTestId("group-payment-confirm"));

    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("keeps the sent amount on screen while the optimistic ledger already reads as settled", async () => {
    const props = {
      groupId: "group-1",
      currentUser: ME,
      onConfirm: vi.fn(),
      onDismiss: vi.fn(),
      onLeavePending: vi.fn(),
    };
    const view = render(<GroupRegisterPaymentSheet {...props} counterparties={[MEMBERS[0]]} />);
    fireEvent.click(screen.getByRole("button", { name: /^Metade/ }));
    fireEvent.click(screen.getByTestId("group-payment-confirm"));

    view.rerender(
      <GroupRegisterPaymentSheet
        {...props}
        status="confirming"
        counterparties={[{ ...MEMBERS[0], owedByMeCents: 0 }]}
      />,
    );

    expect(screen.getByRole("button", { name: `Metade R$${NBSP}25,00` })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("group-payment-settled")).not.toBeInTheDocument();
  });

  it("caps the amount at the pairwise debt and disables confirm for an over-cap value", () => {
    renderSheet();
    setAmountText("60,00");

    expect(screen.getByRole("textbox")).toHaveAttribute("aria-invalid");
    expect(screen.getByTestId("group-payment-confirm")).toBeDisabled();
  });

  it("has nothing to register with a settled pair while the payer owes nobody", () => {
    renderSheet(undefined, [DAVE]);

    expect(screen.getByTestId("group-payment-settled")).toHaveTextContent("Vocês estão em dia nesse grupo.");
    expect(screen.queryByRole("group", { name: "Valor do pagamento" })).not.toBeInTheDocument();
    expect(screen.getByTestId("group-payment-confirm")).toBeDisabled();
    expect(within(screen.getByTestId("group-payment-sheet")).getAllByRole("button")).toHaveLength(2);
  });

  it("starts at what is owed to the person and stops at all the payer owes in the group", async () => {
    oweInGroup(8000);
    const { onConfirm, user } = renderSheet();
    expect(screen.getByRole("button", { name: `Registrar R$${NBSP}50,00` })).toBeEnabled();

    setAmountText("80,01");
    expect(screen.getByText(/^O máximo é/)).toHaveTextContent(/^O máximo é R\$\s80,00$/);
    expect(screen.getByTestId("group-payment-confirm")).toBeDisabled();

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "80,00" } });
    await user.click(screen.getByTestId("group-payment-confirm"));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith({
      counterpartyId: "user-bob",
      payerIsSelf: true,
      amountCents: 8000,
      allowOverpay: true,
    });
  });

  it("never offers the same payment again after the other person recorded it", async () => {
    // Alice owed Dave and Carol R$ 50,00 each, and Dave already recorded what she paid him.
    oweInGroup(5000);
    const { onConfirm, user } = renderSheet(undefined, [DAVE, { ...MEMBERS[1], owedByMeCents: 5000 }]);
    await user.click(screen.getByRole("radio", { name: "Dave Souza" }));

    const field = screen.getByRole("textbox", { name: "Valor do pagamento" });
    expect(field).toHaveValue("");
    expect(field).not.toHaveFocus();
    expect(screen.queryByRole("button", { name: /^Tudo/ })).not.toBeInTheDocument();
    expect(screen.getByTestId("group-payment-confirm")).toHaveTextContent(/^Registrar$/);
    expect(screen.getByTestId("group-payment-confirm")).toBeDisabled();
    expect(screen.getByText(/^O máximo é/)).toHaveTextContent(/^O máximo é R\$\s50,00$/);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("registers a typed amount to somebody the payer owes nothing, up to all they owe in the group", async () => {
    oweInGroup(3000);
    const { onConfirm, user } = renderSheet(undefined, [DAVE]);
    const field = screen.getByRole("textbox", { name: "Valor do pagamento" });

    await user.type(field, "30,01");
    expect(field).toHaveAttribute("aria-invalid");
    expect(screen.getByTestId("group-payment-confirm")).toBeDisabled();

    await user.clear(field);
    await user.type(field, "30");
    await user.click(screen.getByRole("button", { name: `Registrar R$${NBSP}30,00` }));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith({
      counterpartyId: "user-dave",
      payerIsSelf: true,
      amountCents: 3000,
      allowOverpay: true,
    });
  });

  it("registers the typed amount once the debt that arrives allows it, and never puts another in its place", async () => {
    oweInGroup(3000);
    const onConfirm = vi.fn();
    const sheet = (counterparty: GroupPaymentCounterparty) => (
      <GroupRegisterPaymentSheet
        groupId="group-1"
        currentUser={ME}
        counterparties={[counterparty]}
        onConfirm={onConfirm}
        onDismiss={vi.fn()}
        onLeavePending={vi.fn()}
      />
    );
    const user = userEvent.setup();
    const { rerender } = render(sheet(DAVE));
    await user.type(screen.getByRole("textbox", { name: "Valor do pagamento" }), "30,01");
    expect(screen.getByTestId("group-payment-confirm")).toBeDisabled();

    act(() => oweInGroup(5000));
    rerender(sheet({ ...DAVE, owedByMeCents: 2000 }));
    expect(screen.getByRole("textbox", { name: "Valor do pagamento" })).toHaveValue("30,01");
    await user.click(screen.getByRole("button", { name: `Registrar R$${NBSP}30,01` }));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith({
      counterpartyId: "user-dave",
      payerIsSelf: true,
      amountCents: 3001,
      allowOverpay: true,
    });
  });

  it("keeps a hand-picked direction when switching between people", async () => {
    const { user } = renderSheet(undefined, [
      { ...MEMBERS[0], owedByMeCents: 5000, owedToMeCents: 0 },
      { ...MEMBERS[1], owedByMeCents: 0, owedToMeCents: 4000 },
    ]);
    expect(direction("Você pagou")).toBeChecked();

    await user.click(direction("Bob pagou"));
    const people = screen.getByRole("radiogroup", { name: "Com quem?" });
    await user.click(within(people).getByRole("radio", { name: "Carol Dias" }));
    await user.click(within(people).getByRole("radio", { name: "Bob Santos" }));

    expect(direction("Bob pagou")).toBeChecked();
  });

  it("goes back to the debt when the person changes", async () => {
    const { onConfirm, user } = renderSheet();
    await user.click(screen.getByRole("button", { name: `Metade R$${NBSP}25,00` }));

    const people = screen.getByRole("radiogroup", { name: "Com quem?" });
    await user.click(within(people).getByRole("radio", { name: "Carol Dias" }));

    await user.click(screen.getByRole("button", { name: `Registrar R$${NBSP}30,00` }));
    expect(onConfirm).toHaveBeenCalledWith({
      counterpartyId: "user-carol",
      payerIsSelf: true,
      amountCents: 3000,
      allowOverpay: false,
    });
  });

  it("moves the people selection and focus with arrow keys, Home, and End", async () => {
    const { user } = renderSheet();
    const people = screen.getByRole("radiogroup", { name: "Com quem?" });
    const bob = within(people).getByRole("radio", { name: "Bob Santos" });
    const carol = within(people).getByRole("radio", { name: "Carol Dias" });

    expect(bob).toHaveAttribute("tabindex", "0");
    expect(carol).toHaveAttribute("tabindex", "-1");

    // The dialog hands focus to its title first; stepping in before that would lose it again.
    await waitFor(() => expect(screen.getByRole("heading", { name: "Registrar pagamento" })).toHaveFocus());
    bob.focus();
    await user.keyboard("{ArrowRight}");
    expect(carol).toBeChecked();
    expect(carol).toHaveFocus();
    expect(carol).toHaveAttribute("tabindex", "0");
    expect(bob).toHaveAttribute("tabindex", "-1");

    await user.keyboard("{ArrowRight}");
    expect(bob).toBeChecked();
    expect(bob).toHaveFocus();

    await user.keyboard("{ArrowLeft}");
    expect(carol).toBeChecked();
    expect(carol).toHaveFocus();

    await user.keyboard("{Home}");
    expect(bob).toBeChecked();
    expect(bob).toHaveFocus();

    await user.keyboard("{End}");
    expect(carol).toBeChecked();
    expect(carol).toHaveFocus();
  });
});
