import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PaymentRecord } from "@/ledger/domain/settlement-record";
import type { CopiedPix } from "@/settlements/domain/copied-pix";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { balance, me, member, namedMember, readyReads, snapshot } from "@/test/store-fixtures";
import { DashboardContent } from "./dashboard-content";
import "@/settlements/ui/pay/pix-qr-modal";

const mocks = vi.hoisted(() => ({
  recordSettlement: vi.fn(),
  openPixCode: vi.fn(),
  openCopiedCents: vi.fn(),
}));

vi.mock("@/settlements/application/save-payment", () => ({ recordSettlement: mocks.recordSettlement }));
vi.mock("@/settlements/application/pix-keys", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  openPixCode: mocks.openPixCode,
}));
vi.mock("@/settlements/infrastructure/copied-amount", () => ({
  openCopiedCents: mocks.openCopiedCents,
  sealCopiedCents: vi.fn(),
}));
vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));
vi.mock("@/shared/ui/qr-shape", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  qrShape: vi.fn(() => Promise.resolve({ size: 21, path: "M0 0h7v1H0z" })),
}));
vi.mock("@/shared/device/haptics", () => ({
  haptics: { tap: vi.fn(), impact: vi.fn(), success: vi.fn(), error: vi.fn(), selectionChanged: vi.fn() },
}));
vi.mock("@/shared/ui/animated-checkmark", () => ({ AnimatedCheckmark: () => null }));
vi.mock("@/shared/ui/celebration", () => ({ Celebration: () => null, preloadCelebration: () => undefined }));
vi.mock("@/keys/infrastructure/passkey", () => ({ supportsPasskeyBackup: () => false }));
vi.mock("@/shell/ui/home/prompt-row", () => ({ PromptRow: () => null }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), prefetch: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/app",
}));

const COPIED_AT = new Date(Date.now() - 60_000).toISOString();

const copy: CopiedPix = {
  groupId: "g1",
  counterpartyId: "carol",
  billExpenseId: "bill-a",
  cents: 4200,
  copiedAt: COPIED_AT,
};

function payment(id: string, expenseId: string | null): PaymentRecord {
  return { id, expenseId, fromId: me.id, toUserId: "carol", amountCents: 4200, createdAt: new Date().toISOString() };
}

/** What Início shows: I owe Carol, less whatever these payments already took. */
function publish(payments: PaymentRecord[] = []) {
  const open = 10000 - payments.reduce((sum, { amountCents }) => sum + amountCents, 0);
  useAppStore.setState({
    hydrated: true,
    me,
    groups: {
      g1: snapshot("g1", {
        members: [member(me.id, "accepted"), namedMember("carol", "accepted", "Carol Souza")],
        balances: [balance(me.id, -open), balance("carol", open)],
        payments,
        settlements: payments.map(({ id, fromId, toUserId, amountCents, createdAt }) => ({
          id,
          operationId: id,
          groupId: "g1",
          fromKind: "user" as const,
          fromId,
          toUserId,
          amountCents,
          status: "confirmed" as const,
          createdBy: toUserId,
          createdAt,
          confirmedAt: createdAt,
          voidedAt: null,
          voidedBy: null,
        })),
      }),
    },
    groupOrder: ["g1"],
    ledgerRead: readyReads("g1"),
  });
}

async function confirmCopy() {
  fireEvent.click(screen.getByRole("button", { name: "Já paguei" }));
  return screen.findByRole("dialog", { name: "Pagar Carol Souza" });
}

beforeEach(() => {
  vi.clearAllMocks();
  useAppStore.getState().reset();
  mocks.recordSettlement.mockResolvedValue({ eventId: 1 });
  mocks.openPixCode.mockResolvedValue((cents: number) => `br-code-${cents}`);
  publish();
});

describe("confirming a copied Pix from Início", () => {
  it("sends nothing once the other person records the payment while the dialog is open", async () => {
    useAppStore.getState().noteCopiedPix(copy);
    render(<DashboardContent />);
    await confirmCopy();

    act(() => publish([payment("recorded-by-carol", "bill-a")]));

    const changed = await screen.findByRole("dialog", { name: "Esta conta mudou" });
    expect(within(changed).queryByRole("button", { name: /Já paguei/ })).toBeNull();
    expect(mocks.recordSettlement).not.toHaveBeenCalled();
  });

  it("retries its own payment whose answer was lost, without calling it a change", async () => {
    mocks.recordSettlement.mockImplementationOnce(async ({ operationId }: { operationId: string }) => {
      publish([payment(operationId, "bill-a")]);
      throw new RequestError("network");
    });
    useAppStore.getState().noteCopiedPix(copy);
    render(<DashboardContent />);
    const dialog = await confirmCopy();

    fireEvent.click(within(dialog).getByRole("button", { name: /^Já paguei$/ }));
    await waitFor(() => expect(mocks.recordSettlement).toHaveBeenCalledTimes(1));
    fireEvent.click(await within(dialog).findByRole("button", { name: /^Já paguei$/ }));

    await waitFor(() => expect(mocks.recordSettlement).toHaveBeenCalledTimes(2));
    const [[first], [second]] = mocks.recordSettlement.mock.calls;
    expect(first).toMatchObject({ billId: "bill-a", amountCents: 4200 });
    expect(second).toEqual(first);
  });

  it("still asks about bill A, with its link and amount, after a payment for bill B", async () => {
    useAppStore.getState().noteCopiedPix(copy);
    render(<DashboardContent />);

    act(() => publish([payment("for-bill-b", "bill-b")]));

    expect(screen.getByText(/^Pagou R\$\s42,00 pra Carol\?$/)).toBeInTheDocument();
    const dialog = await confirmCopy();
    fireEvent.click(within(dialog).getByRole("button", { name: /^Já paguei$/ }));
    await waitFor(() =>
      expect(mocks.recordSettlement).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ billId: "bill-a", amountCents: 4200 }),
      ),
    );
  });

  it("asks nothing once the bill has a payment the copy did not count, even dated before the copy", () => {
    useAppStore.getState().noteCopiedPix({ ...copy, countedIds: [] });
    publish([
      { ...payment("recorded-by-carol", "bill-a"), createdAt: new Date(Date.parse(COPIED_AT) - 60_000).toISOString() },
    ]);

    render(<DashboardContent />);

    expect(screen.queryByRole("button", { name: "Já paguei" })).toBeNull();
  });

  it("shows the change when the other person records part of it while the amount is opening", async () => {
    const amount = Promise.withResolvers<number>();
    mocks.openCopiedCents.mockReturnValue(amount.promise);
    useAppStore.getState().noteCopiedPix({ ...copy, cents: undefined, sealedCents: "sealed" });
    render(<DashboardContent />);
    fireEvent.click(screen.getByRole("button", { name: "Já paguei" }));

    act(() => publish([{ ...payment("recorded-by-carol", "bill-a"), amountCents: 2100 }]));
    await act(async () => {
      amount.resolve(4200);
    });

    const changed = await screen.findByRole("dialog", { name: "Esta conta mudou" });
    expect(within(changed).queryByRole("button", { name: /Já paguei/ })).toBeNull();
    expect(mocks.recordSettlement).not.toHaveBeenCalled();
  });

  it("asks about a bill's copy although no simplified debt links the two people", async () => {
    useAppStore.getState().noteCopiedPix({ ...copy, cents: 2100 });
    const { groups } = useAppStore.getState();
    useAppStore.setState({
      groups: {
        g1: {
          ...groups.g1,
          balances: [balance(me.id, -4900), balance("dani", -6000), balance("carol", 5900), balance("bia", 5000)],
        },
      },
    });
    render(<DashboardContent />);

    const dialog = await confirmCopy();
    fireEvent.click(within(dialog).getByRole("button", { name: /^Já paguei$/ }));

    await waitFor(() =>
      expect(mocks.recordSettlement).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ billId: "bill-a", amountCents: 2100 }),
      ),
    );
  });

  it("dismisses only the copy shown, leaving the bill's copy for the same person", async () => {
    useAppStore.getState().noteCopiedPix(copy);
    useAppStore.getState().noteCopiedPix({ ...copy, billExpenseId: undefined, cents: 10000 });
    render(<DashboardContent />);

    fireEvent.click(screen.getByRole("button", { name: "Agora não" }));

    expect(screen.getByText(/^Pagou R\$\s42,00 pra Carol\?$/)).toBeInTheDocument();
    const dialog = await confirmCopy();
    fireEvent.click(within(dialog).getByRole("button", { name: /^Já paguei$/ }));
    await waitFor(() =>
      expect(mocks.recordSettlement).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ billId: "bill-a", amountCents: 4200 }),
      ),
    );
  });

  it("waits for an amount still sealed on the device instead of opening on the whole debt", async () => {
    const amount = Promise.withResolvers<number>();
    mocks.openCopiedCents.mockReturnValue(amount.promise);
    useAppStore.getState().noteCopiedPix({ ...copy, cents: undefined, sealedCents: "sealed" });
    render(<DashboardContent />);

    fireEvent.click(screen.getByRole("button", { name: "Já paguei" }));
    expect(screen.getByRole("button", { name: /Abrindo…/ })).toBeDisabled();
    expect(screen.queryByRole("dialog")).toBeNull();

    await act(async () => {
      amount.resolve(4200);
    });
    const dialog = await screen.findByRole("dialog", { name: "Pagar Carol Souza" });
    fireEvent.click(within(dialog).getByRole("button", { name: /^Já paguei$/ }));
    await waitFor(() =>
      expect(mocks.recordSettlement).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ billId: "bill-a", amountCents: 4200 }),
      ),
    );
  });
});
