import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import toast from "react-hot-toast";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { debtRowsForGroup } from "@/groups/domain/debts";
import { clearAttemptIds, forgetLandedAttemptIds } from "@/ledger/infrastructure/attempt-storage";
import { appendSettlement } from "@/settlements/application/append-payment";
import { endLandedMemberPayments, sendMemberPayment } from "@/settlements/application/landed-payments";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { ledgerWithPayment } from "@/test/landed-ledger";
import { balance, me, member, namedMember, snapshot } from "@/test/store-fixtures";
import { GroupComposer } from "./group-composer";

vi.mock("@/settlements/application/append-payment", () => ({
  appendSettlement: vi.fn(),
  appendSettlementVoid: vi.fn(),
}));
vi.mock("@/groups/application/read-group", () => ({ readGroup: vi.fn(async () => undefined) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("react-hot-toast", () => ({ default: { error: vi.fn(), success: vi.fn() } }));

const GROUP = "group-1";
const group = snapshot(GROUP, {
  members: [
    member(me.id, "accepted"),
    namedMember("user-taina", "accepted", "Tainá Brandão"),
    namedMember("user-olivia", "accepted", "Olívia Prado"),
  ],
});

function composerOwing(openCents: number) {
  const balances = [balance(me.id, -openCents - 2000), balance("user-taina", openCents), balance("user-olivia", 2000)];
  const debts = debtRowsForGroup({ ...group, balances }, me.id);
  return <GroupComposer me={me} group={group} debts={debts} locked={false} moneyReady />;
}

const sheet = () => screen.queryByTestId("group-payment-sheet");
const sentIds = () => vi.mocked(appendSettlement).mock.calls.map(([input]) => input.operationId);

function openPayment() {
  fireEvent.click(screen.getByRole("button", { name: "Adicionar" }));
  fireEvent.click(screen.getByRole("button", { name: "Registrar pagamento" }));
}

async function loseHalf(): Promise<string> {
  vi.mocked(appendSettlement).mockRejectedValueOnce(new RequestError("network"));
  openPayment();
  fireEvent.click(screen.getByRole("button", { name: /^Metade/ }));
  fireEvent.click(screen.getByTestId("group-payment-confirm"));
  await screen.findByText(/Não deu para falar com o servidor/);
  return sentIds()[0];
}

async function losePayment(sent: { operationId: string; amountCents: number; allowOverpay?: boolean }): Promise<void> {
  await sendMemberPayment({ groupId: GROUP, fromId: me.id, toUserId: "user-taina", allowOverpay: false, ...sent }, () =>
    Promise.reject(new RequestError("network")),
  ).catch(() => undefined);
}

function showLanded(operationId: string) {
  const read = ledgerWithPayment(GROUP, { operationId, authorId: me.id, toUserId: "user-taina", amountCents: 3100 });
  act(() => {
    forgetLandedAttemptIds(me.id, GROUP, read.state);
    endLandedMemberPayments(read);
  });
}

describe("a group payment whose answer was lost", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearAttemptIds();
    useAppStore.getState().reset();
    useAppStore.setState({ me });
  });

  it("closes its sheet once the ledger shows it, and the other half is a new payment", async () => {
    const page = render(composerOwing(6200));
    const landed = await loseHalf();

    page.rerender(composerOwing(3100));
    showLanded(landed);
    await waitFor(() => expect(sheet()).not.toBeInTheDocument());
    expect(sentIds()).toEqual([landed]);

    vi.mocked(appendSettlement).mockResolvedValueOnce({ settlementId: "second", ledgerVersion: 3, eventId: null });
    openPayment();
    expect(screen.queryByText(/Não deu para falar com o servidor/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("group-payment-confirm"));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Pagamento registrado"));
    expect(vi.mocked(appendSettlement).mock.calls[1][0]).toMatchObject({ amountCents: 3100 });
    expect(sentIds()[1]).not.toBe(landed);
  });

  it("closes a sheet reopened to redo it", async () => {
    render(composerOwing(6200));
    const landed = await loseHalf();
    fireEvent.click(screen.getByRole("button", { name: "Fechar diálogo" }));
    fireEvent.click(await screen.findByRole("button", { name: "Descartar" }));
    await waitFor(() => expect(sheet()).not.toBeInTheDocument());

    openPayment();
    expect(sheet()).toBeInTheDocument();
    showLanded(landed);
    await waitFor(() => expect(sheet()).not.toBeInTheDocument());
  });

  it("keeps the sheet open on someone else's payment, without the error of the one that landed", async () => {
    render(composerOwing(6200));
    const landed = await loseHalf();
    fireEvent.click(screen.getByRole("radio", { name: /Olívia/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Metade/ }));
    showLanded(landed);

    await waitFor(() => expect(screen.queryByText(/Não deu para falar com o servidor/)).not.toBeInTheDocument());
    expect(sheet()).toBeInTheDocument();
    vi.mocked(appendSettlement).mockResolvedValueOnce({ settlementId: "olivia", ledgerVersion: 3, eventId: null });
    fireEvent.click(screen.getByTestId("group-payment-confirm"));
    await waitFor(() => expect(sheet()).not.toBeInTheDocument());
    expect(vi.mocked(appendSettlement).mock.calls[1][0]).toMatchObject({ toUserId: "user-olivia", amountCents: 1000 });
    expect(sentIds()[1]).not.toBe(landed);
  });

  it("records the other half as a new payment when another screen finished the lost one", async () => {
    render(composerOwing(6200));
    const lost = await loseHalf();
    fireEvent.click(screen.getByRole("button", { name: "Fechar diálogo" }));
    fireEvent.click(await screen.findByRole("button", { name: "Descartar" }));
    await waitFor(() => expect(sheet()).not.toBeInTheDocument());
    await sendMemberPayment(
      {
        operationId: lost,
        groupId: GROUP,
        fromId: me.id,
        toUserId: "user-taina",
        amountCents: 3100,
        allowOverpay: false,
      },
      () => Promise.resolve("ack"),
    );

    vi.mocked(appendSettlement).mockResolvedValueOnce({ settlementId: "second", ledgerVersion: 4, eventId: null });
    openPayment();
    fireEvent.click(screen.getByRole("button", { name: /^Metade/ }));
    fireEvent.click(screen.getByTestId("group-payment-confirm"));
    await waitFor(() => expect(sheet()).not.toBeInTheDocument());
    expect(sentIds()).toHaveLength(2);
    expect(sentIds()[1]).not.toBe(lost);
  });

  it("redoes a payment lost on another screen as the same payment, with its own amount", async () => {
    await losePayment({ operationId: "lost-in-pix", amountCents: 2045 });
    render(composerOwing(6200));
    vi.mocked(appendSettlement).mockResolvedValueOnce({ settlementId: "lost-in-pix", ledgerVersion: 3, eventId: null });
    openPayment();
    expect(screen.getByRole("button", { name: /^Outro valor, R\$\s20,45$/ })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByTestId("group-payment-confirm"));
    await waitFor(() => expect(sheet()).not.toBeInTheDocument());
    expect(vi.mocked(appendSettlement).mock.calls).toMatchObject([[{ operationId: "lost-in-pix", amountCents: 2045 }]]);
  });

  it("redoes a lost payment of more than the debt as it was sent", async () => {
    await losePayment({ operationId: "lost-extra", amountCents: 8000, allowOverpay: true });
    render(composerOwing(6200));
    vi.mocked(appendSettlement).mockResolvedValueOnce({ settlementId: "lost-extra", ledgerVersion: 3, eventId: null });
    openPayment();
    fireEvent.click(screen.getByTestId("group-payment-confirm"));
    await waitFor(() => expect(sheet()).not.toBeInTheDocument());
    expect(vi.mocked(appendSettlement).mock.calls).toMatchObject([
      [{ operationId: "lost-extra", amountCents: 8000, allowOverpay: true }],
    ]);
  });

  it("offers a lost payment only to the person it was for", async () => {
    await losePayment({ operationId: "lost-to-taina", amountCents: 2045 });
    render(composerOwing(6200));
    openPayment();
    fireEvent.click(screen.getByRole("radio", { name: /Olívia/ }));
    expect(screen.getByRole("button", { name: /^Tudo/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps the sheet open when the same people's payment lands in another group", async () => {
    render(composerOwing(6200));
    await loseHalf();
    await sendMemberPayment(
      {
        operationId: "elsewhere",
        groupId: "group-2",
        fromId: me.id,
        toUserId: "user-taina",
        amountCents: 3100,
        allowOverpay: false,
      },
      () => Promise.reject(new RequestError("network")),
    ).catch(() => undefined);
    act(() =>
      endLandedMemberPayments(
        ledgerWithPayment("group-2", {
          operationId: "elsewhere",
          authorId: me.id,
          toUserId: "user-taina",
          amountCents: 3100,
        }),
      ),
    );
    expect(sheet()).toBeInTheDocument();
    expect(screen.getByText(/Não deu para falar com o servidor/)).toBeInTheDocument();
  });
});
