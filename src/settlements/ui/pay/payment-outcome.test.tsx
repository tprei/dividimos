import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Dialog, DialogContent } from "@/shared/ui/dialog";
import { BillChanged, PaymentRegistered } from "./payment-outcome";

const { playSound } = vi.hoisted(() => ({ playSound: vi.fn<(name: string) => void>() }));
vi.mock("@/shared/device/sounds", () => ({ playSound }));

describe("BillChanged", () => {
  it("names the person to check with and closes", () => {
    const onClose = vi.fn();
    render(
      <Dialog open>
        <DialogContent>
          <BillChanged name="Tainá Brandão" onClose={onClose} />
        </DialogContent>
      </Dialog>,
    );

    expect(screen.getByRole("dialog", { name: "Esta conta mudou" })).toHaveTextContent("pendente com Tainá Brandão");
    fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("PaymentRegistered", () => {
  beforeEach(() => playSound.mockClear());

  it.each([
    [true, "de Tainá Brandão", "cofrinho"],
    [false, "para Tainá Brandão", "moeda"],
  ])("with received %s, says who and plays the matching sound", async (received, line, sound) => {
    render(
      <Dialog open>
        <DialogContent>
          <PaymentRegistered cents={3100} name="Tainá Brandão" received={received} onClose={vi.fn()} />
        </DialogContent>
      </Dialog>,
    );
    expect(screen.getByRole("dialog", { name: "Pagamento registrado" })).toHaveTextContent(line);

    const impact = await vi.waitFor(() => {
      const mark = document.querySelector("[data-impact]");
      expect(mark).not.toBeNull();
      return mark!;
    });
    fireEvent.animationStart(impact);

    expect(playSound.mock.calls).toEqual([[sound]]);
  });
});
