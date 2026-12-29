import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "@/store/app-store";
import { balance, me, member, readyReads, snapshot } from "@/test/store-fixtures";
import { PixQrModal } from "./pix-qr-modal";

/** The real library keeps the leaving form on screen, which the shared test stub does not. */
vi.unmock("framer-motion");

const mocks = vi.hoisted(() => ({ openPixCode: vi.fn(), copyText: vi.fn() }));

vi.mock("@/settlements/application/pix-keys", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  openPixCode: mocks.openPixCode,
}));
vi.mock("@/shared/device/clipboard", () => ({ copyText: mocks.copyText }));
vi.mock("@/shared/ui/qr-shape", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  qrShape: vi.fn(() => Promise.resolve({ size: 21, path: "M0 0h7v1H0z" })),
}));
vi.mock("@/shared/device/haptics", () => ({
  haptics: { tap: vi.fn(), impact: vi.fn(), success: vi.fn(), error: vi.fn(), selectionChanged: vi.fn() },
}));

const onMarkPaid = vi.fn();

function dialog(billCents: number) {
  return (
    <PixQrModal
      open
      onClose={() => undefined}
      recipientName="Caio Lima"
      counterpartyId="caio"
      recipientUserId="caio"
      groupId="g1"
      bill={{ expenseId: "exp-1", cents: billCents, counted: [] }}
      onMarkPaid={onMarkPaid}
    />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  useAppStore.getState().reset();
  useAppStore.setState({
    me,
    groups: {
      g1: snapshot("g1", {
        members: [member(me.id, "accepted"), member("caio", "accepted")],
        balances: [balance(me.id, -10000), balance("caio", 10000)],
      }),
    },
    ledgerRead: readyReads("g1"),
  });
  mocks.openPixCode.mockResolvedValue((cents: number) => `br-code-${cents}`);
  mocks.copyText.mockResolvedValue(true);
});

describe("a form that is fading out", () => {
  it("neither registers nor copies once the dialog shows another outcome", async () => {
    const { rerender } = render(dialog(4200));
    const form = await screen.findByRole("dialog", { name: "Pagar Caio Lima" });
    await within(form).findByRole("button", { name: /^Copiar Pix de/ });

    rerender(dialog(0));
    const register = within(form).getByRole("button", { name: /Já paguei de outro jeito/ });
    const copy = within(form).getByRole("button", { name: /^Copiar Pix de/ });
    await act(async () => {
      fireEvent.click(register);
      fireEvent.click(copy);
    });

    expect(onMarkPaid).not.toHaveBeenCalled();
    expect(mocks.copyText).not.toHaveBeenCalled();
    expect(useAppStore.getState().copiedPix).toEqual([]);
  });
});
