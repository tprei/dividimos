import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DebtRow } from "@/groups/domain/debts";
import { DebtPayButton } from "./debt-pay-button";

const mutations = vi.hoisted(() => ({
  recordSettlement: vi.fn().mockResolvedValue({ eventId: 1 }),
}));
vi.mock("@/settlements/application/save-payment", () => mutations);

vi.mock("@/settlements/ui/pay/pix-qr-modal", () => ({
  PixQrModal: ({
    mode,
    recipientName,
    onMarkPaid,
  }: {
    mode: string;
    recipientName: string;
    onMarkPaid: (cents: number) => Promise<void>;
  }) => (
    <div role="dialog" aria-label={`${mode} ${recipientName}`}>
      <button type="button" onClick={() => void onMarkPaid(1234)}>
        Marcar
      </button>
    </div>
  ),
}));

function debt(overrides: Partial<DebtRow> = {}): DebtRow {
  return {
    groupId: "g-1",
    groupName: "Viagem",
    isDm: false,
    counterpartyKind: "user",
    counterpartyId: "bia",
    counterpartyName: "Bia Ramos",
    counterpartyHandle: "bia",
    counterpartyAvatarUrl: null,
    counterpartyDeparted: false,
    amountCents: 5000,
    direction: "owes",
    ...overrides,
  };
}

const caio = { counterpartyId: "caio", counterpartyName: "Caio Lima", counterpartyHandle: "caio" };

describe("DebtPayButton", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ["nothing is open", []],
    ["only a guest owes", [debt({ counterpartyKind: "guest" })]],
    ["the other person left", [debt({ counterpartyDeparted: true })]],
  ])("is not there when %s", (_why, debts) => {
    render(<DebtPayButton ready meId="ana" debts={debts} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each([
    ["owes", /^Pagar R\$\s50,00$/, "pay", "ana", "bia"],
    ["owed", /^Cobrar R\$\s50,00$/, "collect", "bia", "ana"],
  ] as const)("goes straight to the only debt when it is %s", async (direction, name, mode, from, to) => {
    render(<DebtPayButton ready meId="ana" debts={[debt({ direction })]} />);
    fireEvent.click(screen.getByRole("button", { name }));

    const dialog = await screen.findByRole("dialog", { name: new RegExp(`^${mode}`) });
    fireEvent.click(within(dialog).getByRole("button", { name: "Marcar" }));
    await waitFor(() =>
      expect(mutations.recordSettlement).toHaveBeenCalledExactlyOnceWith({
        groupId: "g-1",
        from: { kind: "user", id: from },
        toUserId: to,
        amountCents: 1234,
      }),
    );
  });

  it("asks which one when several people are waiting to be paid", async () => {
    render(<DebtPayButton ready meId="ana" debts={[debt(), debt({ ...caio, amountCents: 2550 })]} />);
    fireEvent.click(screen.getByRole("button", { name: /^Pagar R\$\s75,50$/ }));

    const choice = screen.getByRole("dialog", { name: "Pagar pra quem?" });
    expect(
      within(choice)
        .getAllByRole("button")
        .map((row) => row.textContent),
    ).toEqual([expect.stringContaining("Bia Ramos"), expect.stringContaining("Caio Lima")]);
    fireEvent.click(within(choice).getByRole("button", { name: /Caio Lima/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Marcar" }));
    await waitFor(() =>
      expect(mutations.recordSettlement).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ from: { kind: "user", id: "ana" }, toUserId: "caio" }),
      ),
    );
  });

  it("asks who to charge when the group owes the viewer", () => {
    render(
      <DebtPayButton ready meId="ana" debts={[debt({ direction: "owed" }), debt({ ...caio, direction: "owed" })]} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Cobrar R\$\s100,00$/ }));
    expect(screen.getByRole("dialog", { name: "Cobrar de quem?" })).toBeInTheDocument();
  });

  it("keeps an open payment while the balances cannot be read, and offers no other", async () => {
    const page = render(<DebtPayButton ready meId="ana" debts={[debt()]} />);
    fireEvent.click(screen.getByRole("button", { name: /^Pagar/ }));
    const dialog = await screen.findByRole("dialog", { name: /^pay/ });

    page.rerender(<DebtPayButton ready={false} meId="ana" debts={[debt()]} />);
    expect(dialog).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Pagar/ })).toBeNull();
  });

  it("drops the question of who to pay once the balances cannot be read", () => {
    const debts = [debt(), debt({ ...caio, amountCents: 2550 })];
    const page = render(<DebtPayButton ready meId="ana" debts={debts} />);
    fireEvent.click(screen.getByRole("button", { name: /^Pagar/ }));
    expect(screen.getByRole("dialog", { name: "Pagar pra quem?" })).toBeInTheDocument();

    page.rerender(<DebtPayButton ready={false} meId="ana" debts={debts} />);
    page.rerender(<DebtPayButton ready meId="ana" debts={debts} />);
    expect(screen.queryByRole("dialog", { name: "Pagar pra quem?" })).toBeNull();
  });
});
