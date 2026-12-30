import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { RoomView } from "@/rooms/domain/room";
import { RoomBoard, type RoomBoardPicks } from "./room-board";

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn() }) }));

function participantView(
  claims: RoomView["room"]["claims"],
  status: RoomView["room"]["status"] = "open",
  selfParticipantId = "person-a",
): RoomView {
  return {
    role: "participant",
    room: {
      id: "00000000-0000-4000-8000-000000000001",
      revision: 3,
      status,
      title: "Bar da esquina",
      occurredOn: "2026-09-19",
      serviceFeeBasisPoints: 1_000,
      fixedFeeCents: 1,
      discountCents: 0,
      totalCents: 6_601,
      selfParticipantId,
      items: [
        {
          id: "beer",
          ordinal: 0,
          revision: 2,
          description: "Cerveja",
          quantityMilliunits: 1_000,
          unitPriceCents: 1_000,
          totalPriceCents: 1_000,
          splitMode: "per_unit",
        },
        {
          id: "fries",
          ordinal: 1,
          revision: 1,
          description: "Batata",
          quantityMilliunits: 3_000,
          unitPriceCents: 3_000,
          totalPriceCents: 3_000,
          splitMode: "per_unit",
        },
      ],
      participants: [
        {
          id: "person-a",
          ordinal: 0,
          displayName: "Bia",
          avatarUrl: null,
          isGuest: true,
          removed: false,
          erased: false,
          done: false,
        },
        {
          id: "person-b",
          ordinal: 1,
          displayName: "Caio",
          avatarUrl: null,
          isGuest: true,
          removed: false,
          erased: false,
          done: false,
        },
      ],
      claims,
      topic: null,
    },
  };
}

function hostView(claims: RoomView["room"]["claims"], status: RoomView["room"]["status"] = "open"): RoomView {
  const base = participantView(claims, status);
  return {
    role: "host",
    room: base.room,
    groupTarget: { kind: "new", name: "Bar da esquina" },
    participantRefs: [],
  };
}

const noop = () => {};

function picksFor(view: RoomView): RoomBoardPicks {
  return {
    target: [view.room.selfParticipantId],
    togglePerson: noop,
    toggleEveryone: noop,
    repeatLineId: null,
    nudge: { lineId: null, count: 0 },
    openGroupId: null,
    toggleGroup: noop,
    pick: noop,
    pickUnit: noop,
    take: noop,
    repeat: noop,
    split: noop,
    endSplit: noop,
    level: noop,
    undo: null,
    dividing: false,
    divideRest: async () => undefined,
  };
}

const boardProps = {
  connected: true,
  saveStalled: false,
  joinUrl: "https://dividimos.test/room/00000000-0000-4000-8000-000000000001#secret",
  joinNumber: { state: { status: "loading" as const }, onRenew: noop },
  activity: null,
  notice: null,
  removingIds: [],
  rotatingInvite: false,
  inviteOpen: false,
  inviteError: null,
  closePending: false,
  cancelPending: false,
  donePending: false,
  onInviteOpenChange: noop,
  onRotateInvite: noop,
  onRemoveParticipant: async () => undefined,
  onBack: noop,
  onReview: undefined,
  onDoneChange: noop,
  onClose: noop,
  onCancel: async () => undefined,
  onCreateBill: noop,
  onShowGuide: noop,
};

function board(view: RoomView, props: Partial<React.ComponentProps<typeof RoomBoard>> = {}) {
  return <RoomBoard view={view} picks={picksFor(view)} {...boardProps} {...props} />;
}

function alone(view: RoomView): RoomView {
  return { ...view, room: { ...view.room, participants: view.room.participants.slice(0, 1) } };
}

describe("RoomBoard", () => {
  it("gives the fixed-fee cent to the routed user before the guest", async () => {
    const base = participantView(
      [
        { itemId: "beer", participantId: "person-a", ticks: 60_000 },
        { itemId: "beer", participantId: "person-b", ticks: 60_000 },
      ],
      "open",
      "person-b",
    );
    const view: RoomView = {
      ...base,
      room: {
        ...base.room,
        serviceFeeBasisPoints: 0,
        totalCents: 2_001,
        items: [
          {
            id: "beer",
            ordinal: 0,
            revision: 2,
            description: "Cerveja",
            quantityMilliunits: 1_000,
            unitPriceCents: 2_000,
            totalPriceCents: 2_000,
            splitMode: "per_unit",
          },
        ],
        participants: [
          {
            id: "person-a",
            ordinal: 0,
            displayName: "Bia",
            avatarUrl: null,
            isGuest: true,
            removed: false,
            erased: false,
            done: false,
          },
          {
            id: "person-b",
            ordinal: 1,
            displayName: "Caio",
            avatarUrl: null,
            isGuest: false,
            removed: false,
            erased: false,
            done: false,
          },
        ],
      },
    };
    const user = userEvent.setup();
    render(board(view));
    const amount = within(screen.getByRole("contentinfo")).getByRole("button", { name: "R$ 10,01 ver cálculo" });
    await user.click(amount);
    expect(screen.getByRole("dialog", { name: "Cálculo de R$ 10,01" })).toHaveTextContent("Taxas fixas");
    expect(screen.queryByText("Minha parte")).not.toBeInTheDocument();
  });

  it("highlights Convidar until someone joins", () => {
    const { rerender } = render(board(alone(hostView([]))));
    expect(screen.getByRole("button", { name: "Convidar" })).toHaveClass("bg-primary");

    rerender(board(hostView([])));
    expect(screen.getByRole("button", { name: "Convidar" })).not.toHaveClass("bg-primary");
  });

  it("shows what has no owner with its share of the fee, then the total", () => {
    const { rerender } = render(board(hostView([{ itemId: "beer", participantId: "person-a", ticks: 120_000 }])));
    const footer = within(screen.getByRole("contentinfo"));
    expect(footer.getByText("Sem dono")).toBeInTheDocument();
    expect(footer.getByText(/R\$\s*33,00/)).toBeInTheDocument();
    expect(footer.getByRole("button", { name: "Dividir o resto por 2" })).toBeInTheDocument();

    rerender(
      board(
        hostView([
          { itemId: "beer", participantId: "person-a", ticks: 120_000 },
          { itemId: "fries", participantId: "person-b", ticks: 360_000 },
        ]),
      ),
    );
    expect(footer.getByText("Total")).toBeInTheDocument();
    expect(footer.getByText(/R\$\s*44,01/)).toBeInTheDocument();
    expect(footer.getByRole("button", { name: "Fechar conta" })).toBeInTheDocument();
  });

  it("offers no rail, groups or back to a guest", () => {
    render(
      board(
        participantView([
          { itemId: "beer", participantId: "person-a", ticks: 60_000 },
          { itemId: "beer", participantId: "person-b", ticks: 60_000 },
        ]),
        { onBack: undefined },
      ),
    );
    expect(screen.queryByRole("region", { name: "Quem dividiu" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tirar Cerveja" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Cerveja, de/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Voltar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Convidar" })).not.toBeInTheDocument();
  });

  it("opens the guide from a guest's header and from the host's menu", async () => {
    const user = userEvent.setup();
    const onShowGuide = vi.fn();
    const { rerender } = render(board(participantView([]), { onShowGuide }));
    await user.click(screen.getByRole("button", { name: "Como funciona" }));
    expect(onShowGuide).toHaveBeenCalledOnce();

    rerender(board(hostView([]), { onShowGuide }));
    expect(screen.queryByRole("button", { name: "Como funciona" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Mais" }));
    await user.click(screen.getByRole("button", { name: "Como funciona" }));
    expect(onShowGuide).toHaveBeenCalledTimes(2);
  });

  it("tells the room when a slider is let go", () => {
    const view = hostView([
      { itemId: "beer", participantId: "person-a", ticks: 60_000 },
      { itemId: "beer", participantId: "person-b", ticks: 60_000 },
    ]);
    const endSplit = vi.fn();
    render(board(view, { picks: { ...picksFor(view), openGroupId: "beer", endSplit } }));

    fireEvent.pointerUp(screen.getByRole("slider", { name: "Sua parte em Cerveja" }));

    expect(endSplit).toHaveBeenCalledOnce();
  });

  it("undoes from the bar while a guest is still choosing, not after", async () => {
    const user = userEvent.setup();
    const view = participantView([{ itemId: "beer", participantId: "person-a", ticks: 120_000 }]);
    const undo = vi.fn();
    const picks = { ...picksFor(view), undo };
    const { rerender } = render(board(view, { picks }));
    await user.click(within(screen.getByRole("contentinfo")).getByRole("button", { name: "Desfazer" }));
    expect(undo).toHaveBeenCalledOnce();

    const participants = view.room.participants.map((person) => ({ ...person, done: person.id === "person-a" }));
    rerender(board({ ...view, room: { ...view.room, participants } }, { picks }));
    expect(screen.queryByRole("button", { name: "Desfazer" })).not.toBeInTheDocument();
  });

  it("tells a finished guest who closes the bill", () => {
    const view = participantView([], "open", "person-b");
    const done = {
      ...view,
      room: {
        ...view.room,
        participants: view.room.participants.map((person) => ({ ...person, done: person.id === "person-b" })),
      },
    };
    render(board(done));
    expect(screen.getByText("Bia fecha a conta quando todo mundo terminar")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Já escolhi tudo" })).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps rows tappable while the connection is down and says edits wait", async () => {
    const user = userEvent.setup();
    const view = hostView([]);
    const pick = vi.fn();
    const picks = { ...picksFor(view), pick };
    const { rerender } = render(board(view, { connected: false, picks }));
    expect(screen.getByText("Reconectando…")).toHaveRole("status");

    rerender(board(view, { connected: false, saveStalled: true, picks }));
    expect(screen.getByText("Sem conexão. Suas escolhas serão salvas quando voltar.")).toHaveRole("status");
    await user.click(screen.getByRole("button", { name: "Marcar Cerveja" }));
    expect(pick).toHaveBeenCalledOnce();
  });

  it("offers a fresh bill after cancellation", async () => {
    const user = userEvent.setup();
    const onCreateBill = vi.fn();
    render(board(hostView([], "cancelled"), { onCreateBill }));

    expect(screen.getByRole("heading", { name: "Sala cancelada" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Nova conta" }));
    expect(onCreateBill).toHaveBeenCalledOnce();
  });

  it("offers a host closed-room path back to the review", async () => {
    const user = userEvent.setup();
    const onReview = vi.fn();
    render(
      board(
        hostView(
          [
            { itemId: "beer", participantId: "person-a", ticks: 120_000 },
            { itemId: "fries", participantId: "person-b", ticks: 360_000 },
          ],
          "closed",
        ),
        { onReview },
      ),
    );

    await user.click(screen.getByRole("button", { name: "Voltar à revisão" }));

    expect(onReview).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Convidar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mais" })).not.toBeInTheDocument();
  });

  it("keeps a deleted account out of the rail", () => {
    const view = hostView([{ itemId: "beer", participantId: "person-b", ticks: 60_000 }]);
    Object.assign(view.room.participants[1], { displayName: "Conta excluída", erased: true, removed: true });

    render(board(view));

    expect(
      within(screen.getByRole("region", { name: "Quem dividiu" })).queryByText("Conta excluída"),
    ).not.toBeInTheDocument();
  });
});
