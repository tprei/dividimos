import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { receiveFromGuest } from "@/settlements/application/receive-from-guest";
import type * as ReceiveModule from "@/settlements/application/receive-from-guest";
import { runBackHandlers, __resetBackHandlerStackForTests } from "@/shared/device/back-handler";
import { useAppStore } from "@/store/app-store";
import { snapshot } from "@/test/store-fixtures";
import { GuestSettlementSheet } from "./guest-settlement-sheet";
import { GroupRegisterPaymentSheet, type GroupPaymentCounterparty } from "./group-register-payment-sheet";

vi.mock("@/settlements/application/receive-from-guest", async (importOriginal) => ({
  ...(await importOriginal<typeof ReceiveModule>()),
  receiveFromGuest: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("react-hot-toast", () => ({ default: toast }));

const ME = { id: "user-alice", name: "Alice Lima", avatarUrl: null };
const proof = { url: "blob:proof", me: ME };

function bob(owedByMeCents: number, owedToMeCents: number): GroupPaymentCounterparty {
  return { id: "user-bob", name: "Bob Santos", avatarUrl: null, handle: "bob", owedByMeCents, owedToMeCents };
}

function sheet(person: GroupPaymentCounterparty, sent: boolean, registeredCents?: number) {
  return (
    <GroupRegisterPaymentSheet
      groupId="group-1"
      currentUser={ME}
      counterparties={[person]}
      initialPayerIsSelf={sent}
      proof={proof}
      registeredCents={registeredCents}
      onConfirm={onConfirm}
      onDismiss={onDismiss}
      onLeavePending={vi.fn()}
    />
  );
}

const onConfirm = vi.fn();
const onDismiss = vi.fn();
const confirmButton = () => screen.getByTestId("group-payment-confirm");

beforeEach(() => {
  vi.clearAllMocks();
  __resetBackHandlerStackForTests();
});

describe("registering a payment from a comprovante", () => {
  it("says who sent the Pix in the person's words and keeps the comprovante in sight", async () => {
    const user = userEvent.setup();
    render(sheet(bob(4_200, 0), true));

    expect(screen.getByRole("heading", { name: "Eu mandei um Pix para Bob Santos" })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Comprovante" })).getByRole("img")).toHaveAttribute(
      "src",
      "blob:proof",
    );
    expect(screen.queryByRole("radiogroup", { name: "Quem pagou?" })).not.toBeInTheDocument();

    await user.click(confirmButton());
    expect(onConfirm).toHaveBeenCalledWith({
      counterpartyId: "user-bob",
      payerIsSelf: true,
      amountCents: 4_200,
      allowOverpay: false,
    });
  });

  it("keeps the side the person said when only the other one owes, and says who does", () => {
    const { rerender } = render(sheet(bob(0, 8_000), true));

    expect(screen.getByRole("heading", { name: "Eu mandei um Pix para Bob Santos" })).toBeInTheDocument();
    expect(screen.getByTestId("group-payment-settled")).toHaveTextContent("Nesse grupo, Bob é quem te deve R$ 80,00.");
    expect(confirmButton()).toBeDisabled();

    rerender(<div key="other" />);
    rerender(sheet(bob(8_000, 0), false));
    expect(screen.getByRole("heading", { name: "Eu recebi um Pix de Bob Santos" })).toBeInTheDocument();
    expect(screen.getByTestId("group-payment-settled")).toHaveTextContent(
      "Nesse grupo, você é quem deve R$ 80,00 pra Bob.",
    );
  });

  it("says it was registered before it closes, without asking about the amount that was typed", async () => {
    const user = userEvent.setup();
    const { rerender } = render(sheet(bob(4_200, 0), true));
    await user.click(screen.getByRole("button", { name: /^Metade/ }));

    rerender(sheet(bob(2_100, 0), true, 2_100));

    expect(screen.getByRole("heading", { name: "Pagamento registrado" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Comprovante" })).not.toBeInTheDocument();
    act(() => void runBackHandlers());
    await waitFor(() => expect(onDismiss).toHaveBeenCalledOnce());
  });

  it("registers what a guest sent and stays to say it", async () => {
    vi.mocked(receiveFromGuest).mockResolvedValue({
      groupId: "group-1",
      ledgerVersion: 2,
      eventId: 1,
      settlementId: "s1",
    });
    useAppStore.setState({
      ledgerRead: { "group-1": { kind: "ready", lastSeq: 1 } },
      groups: {
        "group-1": snapshot("group-1", {
          guests: [{ id: "guest-1", displayName: "Ana", expenseId: "e1", billCount: 1 }],
          balances: [
            { kind: "guest", participantId: "guest-1", netCents: -3_000 },
            { kind: "user", participantId: ME.id, netCents: 3_000 },
          ],
        }),
      },
    });
    const onClose = vi.fn();
    const onRegistered = vi.fn();
    const user = userEvent.setup();
    render(
      <GuestSettlementSheet
        groupId="group-1"
        creditorId={ME.id}
        guest={{ id: "guest-1", name: "Ana" }}
        proof={proof}
        onRegistered={onRegistered}
        onClose={onClose}
      />,
    );

    expect(screen.getByRole("heading", { name: "Eu recebi um Pix de Ana" })).toBeInTheDocument();
    await user.click(confirmButton());

    expect(await screen.findByRole("heading", { name: "Pagamento registrado" })).toBeInTheDocument();
    expect(onRegistered).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Fechar" }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});
