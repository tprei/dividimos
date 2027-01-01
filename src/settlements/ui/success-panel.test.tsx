import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "@/people/domain/person";
import { confirmCharge, recordCharge } from "@/settlements/application/charge-someone";
import type * as PixKeys from "@/settlements/application/pix-keys";
import type { Charge } from "@/settlements/domain/charge";
import { QuickChargeModal } from "@/settlements/ui/charge/quick-charge-modal";
import { PixQrModal } from "@/settlements/ui/pay/pix-qr-modal";
import { useAppStore } from "@/store/app-store";
import { signedInUser, balance, snapshot } from "@/test/store-fixtures";
import { charge as sharedCharge } from "@/test/settlement-fixtures";

vi.unmock("framer-motion");

vi.hoisted(() => {
  const slowFrameMs = 1000;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
    setTimeout(() => callback(performance.now()), slowFrameMs),
  );
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
});

vi.mock("@/settlements/application/pix-keys", async (importOriginal) => ({
  ...(await importOriginal<typeof PixKeys>()),
  openPixCode: vi.fn(async () => () => "00020126580014br.gov.bcb.pix"),
  generateSelfPixCode: vi.fn(async () => "00020126580014br.gov.bcb.pix"),
}));

const { playSound } = vi.hoisted(() => ({ playSound: vi.fn<(name: string) => void>() }));
vi.mock("@/shared/device/sounds", () => ({ playSound }));

vi.mock("@/settlements/application/charge-someone", () => ({
  cancelCharge: vi.fn(),
  confirmCharge: vi.fn(),
  recordCharge: vi.fn(),
}));

const me: Me = signedInUser({ id: "user-keila", handle: "keila", name: "Keila Nunes" });

const charge: Charge = sharedCharge({
  id: "charge-1",
  userId: me.id,
  amountCents: 2000,
  createdAt: "2026-12-20T12:00:00Z",
});

function seedDebtToOtacilio() {
  useAppStore.setState({
    me,
    groups: {
      "group-caronas": snapshot("group-caronas", {
        group: { name: "Caronas de Quinta", creatorId: "user-otacilio", createdAt: "2026-12-01T00:00:00Z" },
        balances: [balance(me.id, -6547), balance("user-otacilio", 6547)],
        expenseCount: 1,
        lastActivityAt: "2026-12-02T00:00:00Z",
      }),
    },
    groupOrder: ["group-caronas"],
  });
}

async function pass(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function timeUntil(done: () => boolean): Promise<number> {
  for (let waited = 0; waited <= 20_000; waited += 50) {
    if (done()) return waited;
    await pass(50);
  }
  throw new Error("it never happened");
}

async function tapWhenReady(name: string) {
  await timeUntil(() => screen.queryByRole("button", { name })?.hasAttribute("disabled") === false);
  fireEvent.click(screen.getByRole("button", { name }));
}

async function landArt() {
  await timeUntil(() => document.querySelector("[data-impact]") !== null);
  fireEvent.animationStart(document.querySelector("[data-impact]")!);
}

function isReadable(title: string): boolean {
  const heading = screen.queryByText(title);
  return heading !== null && Number(getComputedStyle(heading.parentElement!).opacity) === 1;
}

describe("a success screen that closes by itself, on a phone drawing one frame per second", () => {
  beforeEach(() => {
    useAppStore.getState().reset();
    vi.mocked(recordCharge).mockResolvedValue(charge);
    vi.mocked(confirmCharge).mockResolvedValue({ ...charge, status: "received", confirmedAt: "2026-12-20T12:05:00Z" });
  });

  afterAll(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("stays readable for 2.5 seconds after a payment", async () => {
    seedDebtToOtacilio();
    const onClose = vi.fn();
    render(
      <PixQrModal
        open
        onClose={onClose}
        recipientName="Otacílio Braga"
        counterpartyId="user-otacilio"
        recipientUserId="user-otacilio"
        groupId="group-caronas"
        onMarkPaid={async () => undefined}
      />,
    );

    await tapWhenReady("Já paguei de outro jeito");
    await timeUntil(() => isReadable("Pagamento registrado") || onClose.mock.calls.length > 0);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Pagamento registrado" })).toHaveTextContent("R$ 65,47");
    await landArt();
    expect(playSound.mock.calls).toEqual([["moeda"]]);

    await pass(2450);
    expect(onClose).not.toHaveBeenCalled();
    await timeUntil(() => onClose.mock.calls.length > 0);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stays readable for 2.5 seconds after a received charge", async () => {
    const onClose = vi.fn();
    render(<QuickChargeModal anchor={null} onClose={onClose} />);
    await tapWhenReady("Adicionar R$20");
    await tapWhenReady("Gerar QR");

    await tapWhenReady("Já recebi");
    await timeUntil(() => isReadable("Pagamento recebido") || onClose.mock.calls.length > 0);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("Pagamento recebido")).toBeInTheDocument();
    await landArt();
    expect(playSound.mock.calls).toEqual([["cofrinho"]]);

    await pass(2450);
    expect(onClose).not.toHaveBeenCalled();
    await timeUntil(() => onClose.mock.calls.length > 0);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
