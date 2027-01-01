import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AssignmentBillBreakdown } from "@/rooms/domain/room";
import { RoomBreakdown } from "./room-breakdown";
import { roomBill } from "@/test/room-domain-fixtures";

const { playSound } = vi.hoisted(() => ({ playSound: vi.fn<(name: string) => void>() }));
vi.mock("@/shared/device/sounds", () => ({ playSound }));

const bill: AssignmentBillBreakdown = roomBill({
  title: "Boteco da Esquina",
  occurredOn: "2026-12-20",
  participants: [
    { participantIndex: 0, displayName: "Alice", avatarUrl: null, isGuest: false, erased: false },
    { participantIndex: 1, displayName: "Tainá Brandão", avatarUrl: null, isGuest: true, erased: false },
  ],
  shares: [2500, 2500],
  payers: [{ participantIndex: 0, amountCents: 5000 }],
  totalCents: 5000,
});

describe("a finished room with a discount", () => {
  it("shows it as money taken off", () => {
    render(<RoomBreakdown bill={{ ...bill, discountCents: 2500 }} selfParticipantIndex={0} />);
    expect(screen.getByText("Desconto").nextElementSibling).toHaveTextContent(/^−R\$\s25,00$/);
  });

  it("says nothing without one", () => {
    render(<RoomBreakdown bill={bill} selfParticipantIndex={0} />);
    expect(screen.queryByText("Desconto")).not.toBeInTheDocument();
  });
});

describe("the note over the finished room's button", () => {
  it("stands above the button", () => {
    render(
      <RoomBreakdown
        bill={bill}
        selfParticipantIndex={1}
        actionLabel="Vincular minha parte e ver conta"
        actionNote="Sua parte está em 2 contas do grupo."
        onAction={() => undefined}
      />,
    );
    expect(screen.getByText("Sua parte está em 2 contas do grupo.").nextElementSibling).toHaveTextContent(
      "Vincular minha parte e ver conta",
    );
  });

  it("is not there when there is nothing to warn about", () => {
    render(<RoomBreakdown bill={bill} selfParticipantIndex={1} actionLabel="Ver conta" onAction={() => undefined} />);
    expect(screen.queryByText(/Sua parte está em/)).not.toBeInTheDocument();
  });
});

describe("the receipt over a finished room", () => {
  beforeEach(() => playSound.mockClear());

  it("prints with a sound for whoever just recorded the bill", async () => {
    const { container } = render(<RoomBreakdown bill={bill} selfParticipantIndex={0} justRecorded />);

    const impact = await vi.waitFor(() => {
      const mark = container.querySelector("[data-impact]");
      expect(mark).not.toBeNull();
      return mark!;
    });
    fireEvent.animationStart(impact);

    expect(playSound.mock.calls).toEqual([["nota"]]);
  });
});
