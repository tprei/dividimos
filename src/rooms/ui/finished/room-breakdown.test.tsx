import { fireEvent, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AssignmentBillBreakdown } from "@/rooms/domain/room";
import { RoomBreakdown } from "./room-breakdown";

const { playSound } = vi.hoisted(() => ({ playSound: vi.fn<(name: string) => void>() }));
vi.mock("@/shared/device/sounds", () => ({ playSound }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn() }) }));

const bill: AssignmentBillBreakdown = {
  status: "active",
  versionNo: 1,
  title: "Boteco da Esquina",
  occurredOn: "2026-12-20",
  items: [],
  itemAssignments: null,
  participants: [
    { participantIndex: 0, displayName: "Alice", avatarUrl: null, isGuest: false, erased: false },
    { participantIndex: 1, displayName: "Tainá Brandão", avatarUrl: null, isGuest: true, erased: false },
  ],
  shares: [2500, 2500],
  payers: [{ participantIndex: 0, amountCents: 5000 }],
  totalCents: 5000,
  serviceFeeBasisPoints: 0,
  fixedFeeCents: 0,
};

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
