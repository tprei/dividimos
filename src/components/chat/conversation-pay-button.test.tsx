import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConversationPayButton } from "./conversation-pay-button";
import type { DebtRow } from "@/lib/ledger/debt-rows";

const mutations = vi.hoisted(() => ({
  recordSettlement: vi.fn().mockResolvedValue({ eventId: 1 }),
}));
vi.mock("@/lib/sync/encrypted-settlement-mutations", () => mutations);

const pixModalProps = vi.hoisted(() => ({
  current: null as Record<string, unknown> | null,
}));

vi.mock("@/components/settlement/pix-qr-modal", () => ({
  PixQrModal: (props: Record<string, unknown>) => {
    pixModalProps.current = props;
    return (
      <div data-testid="pix-modal">
        <button
          onClick={() => {
            const onMarkPaid = props.onMarkPaid as (cents: number) => Promise<void>;
            void onMarkPaid(1234);
          }}
          data-testid="pix-confirm"
        >
          Confirm
        </button>
      </div>
    );
  },
}));

function makeDebtRow(direction: "owes" | "owed", amountCents: number): DebtRow {
  return {
    groupId: "g-1",
    groupName: "Bob Silva",
    isDm: true,
    counterpartyKind: "user",
    counterpartyId: "user-bob",
    counterpartyName: "Bob Silva",
    counterpartyHandle: "bob",
    counterpartyAvatarUrl: null,
    counterpartyDeparted: false,
    amountCents,
    direction,
  };
}

describe("ConversationPayButton", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pixModalProps.current = null;
  });

  it("renders null when balance is zero", () => {
    const { container } = render(
      <ConversationPayButton
        groupId="g-1"
        meId="user-me"
        counterpartyId="user-bob"
        counterpartyName="Bob Silva"
        rows={[]}
      />,
    );
    expect(container.firstChild).toBeNull();
  });


  it("opens the pay modal and records the settlement as payer", async () => {
    render(
      <ConversationPayButton
        groupId="g-1"
        meId="user-me"
        counterpartyId="user-bob"
        counterpartyName="Bob Silva"
        rows={[makeDebtRow("owes", 5000)]}
      />,
    );

    fireEvent.click(screen.getByRole("button"));

    const modal = await screen.findByTestId("pix-modal");
    expect(modal).toBeDefined();
    expect(pixModalProps.current?.mode).toBe("pay");

    fireEvent.click(screen.getByTestId("pix-confirm"));

    expect(mutations.recordSettlement).toHaveBeenCalledWith({
      groupId: "g-1",
      from: { kind: "user", id: "user-me" },
      toUserId: "user-bob",
      amountCents: 1234,
    });
  });

  it("records the collect settlement with the debtor as from and me as toUserId", async () => {
    render(
      <ConversationPayButton
        groupId="g-1"
        meId="user-me"
        counterpartyId="user-bob"
        counterpartyName="Bob Silva"
        rows={[makeDebtRow("owed", 3000)]}
      />,
    );

    fireEvent.click(screen.getByRole("button"));

    const modal = await screen.findByTestId("pix-modal");
    expect(modal).toBeDefined();
    expect(pixModalProps.current?.mode).toBe("collect");

    fireEvent.click(screen.getByTestId("pix-confirm"));

    expect(mutations.recordSettlement).toHaveBeenCalledWith({
      groupId: "g-1",
      from: { kind: "user", id: "user-bob" },
      toUserId: "user-me",
      amountCents: 1234,
    });
  });
});
