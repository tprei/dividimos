import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import type { RoomView } from "@/rooms/domain/room";
import { useAppStore } from "@/store/app-store";
import { namedMember, snapshot } from "@/test/store-fixtures";
import { useOpenRoomFromDraft } from "./use-open-room-from-draft";

const mocks = vi.hoisted(() => ({ create: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace }) }));
vi.mock("@/rooms/application/open-room", () => ({
  createRoom: mocks.create,
}));

const roomView = {
  role: "host",
  groupTarget: { kind: "new", name: "Mercado" },
  participantRefs: [],
  room: {
    id: "00000000-0000-4000-8000-000000000001",
    revision: 1,
    status: "open",
    title: "Mercado",
    occurredOn: "2026-09-19",
    serviceFeeBasisPoints: 1_000,
    fixedFeeCents: 50,
    discountCents: 0,
    totalCents: 2_250,
    selfParticipantId: "participant-host",
    items: [],
    participants: [],
    claims: [],
    topic: null,
  },
} satisfies RoomView;

const receipt: ScannedReceipt = {
  merchant: " Mercado ",
  items: [
    {
      description: "Café",
      quantity: 2_000,
      unitPriceCents: 1_000,
      totalCents: 2_000,
    },
  ],
  printedSubtotalCents: 2_000,
  adjustments: [
    { label: "Serviço 10%", kind: "service_fee", amountCents: 200, percentBasisPoints: 1_000 },
    { label: "Couvert", kind: "cover", amountCents: 50, percentBasisPoints: 0 },
    { label: "Cupom", kind: "discount", amountCents: 150, percentBasisPoints: 0 },
  ],
  totalCents: 2_100,
};

describe("useRoomEntry", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.getState().reset();
    mocks.create.mockResolvedValue(roomView);
    vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValue("00000000-0000-4000-8000-000000000009");
  });

  it("creates a one-host room from the reviewed receipt without touching a draft", async () => {
    const { result } = renderHook(() =>
      useOpenRoomFromDraft({
        host: { id: "user-host", name: "Ana" },
        groupId: null,
      }),
    );

    await act(() => result.current.shareReceipt(receipt, "2026-09-19"));

    expect(mocks.create).toHaveBeenCalledWith(
      {
        groupTarget: { kind: "new", name: "Mercado" },
        header: {
          title: "Mercado",
          occurredOn: "2026-09-19",
          serviceFeeBasisPoints: 1_000,
          fixedFeeCents: 50,
          discountCents: 150,
        },
        items: [
          {
            description: "Café",
            quantityMilliunits: 1_000,
            unitPriceCents: 1_000,
            totalPriceCents: 1_000,
            splitMode: "shared",
          },
          {
            description: "Café",
            quantityMilliunits: 1_000,
            unitPriceCents: 1_000,
            totalPriceCents: 1_000,
            splitMode: "shared",
          },
        ],
        participants: [
          {
            id: "00000000-0000-4000-8000-000000000009",
            displayName: "Ana",
            userId: "user-host",
          },
        ],
      },
      expect.any(String),
    );
    expect(mocks.replace).toHaveBeenCalledWith(`/room/${roomView.room.id}?invite=1`);
  });

  it.each([
    ["leaves the invitation closed when the group's members see the room in the app", "accepted" as const, ""],
    ["opens the invitation when nobody else accepted the group yet", "invited" as const, "?invite=1"],
  ])("%s", async (_behavior, status, flag) => {
    useAppStore.setState({
      groups: {
        "group-7": snapshot("group-7", {
          members: [namedMember("user-host", "accepted", "Ana"), namedMember("user-2", status, "Bob")],
        }),
      },
    });
    const { result } = renderHook(() =>
      useOpenRoomFromDraft({ host: { id: "user-host", name: "Ana" }, groupId: null }),
    );
    await act(() => result.current.shareReceipt(receipt, "2026-09-19", { kind: "existing", groupId: "group-7" }));

    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ groupTarget: { kind: "existing", groupId: "group-7" } }),
      expect.any(String),
    );
    expect(mocks.replace).toHaveBeenCalledWith(`/room/${roomView.room.id}${flag}`);
  });

  it("leaves the person where they went when the room opens after they left", async () => {
    const opening = Promise.withResolvers<typeof roomView>();
    mocks.create.mockReturnValue(opening.promise);
    const { result, unmount } = renderHook(() =>
      useOpenRoomFromDraft({ host: { id: "user-host", name: "Ana" }, groupId: null }),
    );
    const sharing = result.current.shareReceipt(receipt, "2026-09-19");
    unmount();
    opening.resolve(roomView);
    await sharing;

    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("names the new group with what was typed and keeps the restaurant as the bill's title", async () => {
    const { result } = renderHook(() =>
      useOpenRoomFromDraft({ host: { id: "user-host", name: "Ana" }, groupId: null }),
    );
    await act(() => result.current.shareReceipt(receipt, "2026-09-19", { kind: "new", name: "Sexta no bar" }));

    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        groupTarget: { kind: "new", name: "Sexta no bar" },
        header: expect.objectContaining({ title: "Mercado" }),
      }),
      expect.any(String),
    );
    expect(mocks.replace).toHaveBeenCalledWith(`/room/${roomView.room.id}?invite=1`);
  });

  it("creates one room when the button is tapped again while the room opens", async () => {
    const { result } = renderHook(() =>
      useOpenRoomFromDraft({ host: { id: "user-host", name: "Ana" }, groupId: null }),
    );

    await act(() => result.current.shareReceipt(receipt, "2026-09-19"));
    expect(result.current.pending).toBe(true);
    await act(() => result.current.shareReceipt(receipt, "2026-09-19"));

    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it("opens one item per unit for lines of several units", async () => {
    const { result } = renderHook(() =>
      useOpenRoomFromDraft({
        host: { id: "user-host", name: "Ana" },
        groupId: null,
      }),
    );
    const twoLines = {
      ...receipt,
      items: [receipt.items[0], { description: "Pão", quantity: 1_000, unitPriceCents: 500, totalCents: 500 }],
    };

    await act(() => result.current.shareReceipt(twoLines, "2026-09-19"));

    const unit = {
      description: "Café",
      quantityMilliunits: 1_000,
      unitPriceCents: 1_000,
      totalPriceCents: 1_000,
      splitMode: "shared",
    };
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [
          unit,
          unit,
          {
            description: "Pão",
            quantityMilliunits: 1_000,
            unitPriceCents: 500,
            totalPriceCents: 500,
            splitMode: "shared",
          },
        ],
      }),
      expect.any(String),
    );
  });

  it("uses an existing group target and surfaces creation failure", async () => {
    mocks.create.mockRejectedValue(new Error("offline"));
    const { result } = renderHook(() =>
      useOpenRoomFromDraft({
        host: { id: "user-host", name: "Ana" },
        groupId: "group-1",
      }),
    );

    await act(() => result.current.shareReceipt({ ...receipt, merchant: null }, "2026-09-19"));

    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ groupTarget: { kind: "existing", groupId: "group-1" } }),
      expect.any(String),
    );
    expect(result.current.error).toBeTruthy();
    expect(result.current.pending).toBe(false);
    expect(mocks.replace).not.toHaveBeenCalled();
  });
});
