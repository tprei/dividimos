import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AssignmentRoomView } from "@/types/assignment-room";
import { RoomBoard } from "./room-board";

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn() }) }));


const noop = () => {};

function participantView(
  claims: AssignmentRoomView["room"]["claims"],
  status: AssignmentRoomView["room"]["status"] = "open",
  selfParticipantId = "person-a",
): AssignmentRoomView {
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
        { id: "person-a", ordinal: 0, displayName: "Bia", avatarUrl: null, isGuest: true, removed: false, erased: false, done: false },
        { id: "person-b", ordinal: 1, displayName: "Caio", avatarUrl: null, isGuest: true, removed: false, erased: false, done: false },
      ],
      claims,
      topic: null,
    },
  };
}

function hostView(
  claims: AssignmentRoomView["room"]["claims"],
  status: AssignmentRoomView["room"]["status"] = "open",
): AssignmentRoomView {
  const base = participantView(claims, status);
  return {
    role: "host",
    room: base.room,
    groupTarget: { kind: "new", name: "Bar da esquina" },
    participantRefs: [],
  };
}

const boardProps = {
  connected: true,
  joinUrl: "https://dividimos.test/room/00000000-0000-4000-8000-000000000001#secret",
  claimError: null,
  splitError: null,
  inviteOpen: false,
  onInviteOpenChange: noop,
  inviteError: null,
  rotatingInvite: false,
  onWriteShares: async () => 9,
  onSplitLeftovers: async () => true,
  onRotateInvite: noop,
  onRemoveParticipant: noop,
  onClose: noop,
  onCancel: noop,
  onCreateBill: noop,
  onDoneChange: noop,
};

type Items = AssignmentRoomView["room"]["items"];

function withItems(view: AssignmentRoomView, items: Items): AssignmentRoomView {
  return { ...view, room: { ...view.room, items } };
}

/** Whole things, one item per unit: what a new room holds. */
const whole = (id: string, ordinal: number, description: string): Items[number] => ({
  id, ordinal, revision: 4, description, quantityMilliunits: 1_000, unitPriceCents: 2_000, totalPriceCents: 2_000, splitMode: "shared",
});

type Participant = AssignmentRoomView["room"]["participants"][number];

function person(id: string, ordinal: number, displayName: string, done: boolean): Participant {
  return { id, ordinal, displayName, avatarUrl: null, isGuest: true, removed: false, erased: false, done };
}

function withParticipants(view: AssignmentRoomView, participants: Participant[]): AssignmentRoomView {
  return { ...view, room: { ...view.room, participants } };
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
    const view: AssignmentRoomView = {
      ...base,
      room: {
        ...base.room,
        serviceFeeBasisPoints: 0,
        totalCents: 2_001,
        items: [
          { id: "beer", ordinal: 0, revision: 2, description: "Cerveja", quantityMilliunits: 1_000, unitPriceCents: 2_000, totalPriceCents: 2_000, splitMode: "per_unit" },
        ],
        participants: [
          { id: "person-a", ordinal: 0, displayName: "Bia", avatarUrl: null, isGuest: true, removed: false, erased: false, done: false },
          { id: "person-b", ordinal: 1, displayName: "Caio", avatarUrl: null, isGuest: false, removed: false, erased: false, done: false },
        ],
      },
    };
    const user = userEvent.setup();
    render(<RoomBoard view={view} {...boardProps} />);
    const amount = within(screen.getByRole("contentinfo")).getByRole("button", { name: "R$ 10,01 ver cálculo" });
    await user.click(amount);
    expect(screen.getByRole("dialog", { name: "Cálculo de R$ 10,01" })).toHaveTextContent("Taxas fixas");
    expect(screen.queryByText("Minha parte")).not.toBeInTheDocument();
  });

  it("reflects the guest's done state in a pressed toggle and offers none to the host", async () => {
    const user = userEvent.setup();
    const onDoneChange = vi.fn();
    const view = participantView([]);
    const { rerender } = render(<RoomBoard view={view} {...boardProps} onDoneChange={onDoneChange} />);
    const toggle = screen.getByRole("button", { name: "Já escolhi tudo" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    await user.click(toggle);
    expect(onDoneChange).toHaveBeenLastCalledWith(true);

    const done = withParticipants(view, view.room.participants.map((participant) => participant.id === "person-a" ? { ...participant, done: true } : participant));
    rerender(<RoomBoard view={done} {...boardProps} onDoneChange={onDoneChange} />);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    await user.click(toggle);
    expect(onDoneChange).toHaveBeenLastCalledWith(false);

    rerender(<RoomBoard view={done} {...boardProps} onDoneChange={onDoneChange} donePending />);
    expect(screen.getByRole("button", { name: "Já escolhi tudo" })).toBeDisabled();

    rerender(<RoomBoard view={participantView([], "closed")} {...boardProps} onDoneChange={onDoneChange} />);
    expect(screen.queryByRole("button", { name: "Já escolhi tudo" })).not.toBeInTheDocument();

    rerender(<RoomBoard view={hostView([])} {...boardProps} onDoneChange={onDoneChange} />);
    expect(screen.queryByRole("button", { name: "Já escolhi tudo" })).not.toBeInTheDocument();
  });

  it("shows the host who finished choosing, one avatar per guest, and hides the strip without guests", () => {
    const host = person("person-a", 0, "Bia", false);
    const view = withParticipants(hostView([]), [
      host,
      person("person-b", 1, "Caio", true),
      person("person-c", 2, "Duda", false),
      person("person-d", 3, "Edu", false),
    ]);
    const { rerender } = render(<RoomBoard view={view} {...boardProps} />);
    const strip = screen.getByRole("img", { name: "Já escolheram: Caio" });
    for (const initials of ["CA", "DU", "ED"]) expect(within(strip).getByText(initials)).toBeInTheDocument();
    expect(within(strip).queryByText("BI")).not.toBeInTheDocument();
    expect(screen.getByText("Faltam Duda e Edu")).toBeInTheDocument();

    rerender(<RoomBoard view={withParticipants(view, view.room.participants.map((participant) => ({ ...participant, done: participant.id !== "person-a" })))} {...boardProps} />);
    expect(screen.getByText("Todos já escolheram")).toBeInTheDocument();

    rerender(<RoomBoard view={withParticipants(view, [host])} {...boardProps} />);
    expect(screen.queryByRole("img", { name: /Já escolheram/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Falta|Todos já escolheram/)).not.toBeInTheDocument();
  });

  it("renders the host invitation action only on an open host room", () => {
    const { rerender } = render(<RoomBoard view={hostView([])} {...boardProps} />);
    expect(screen.getByRole("button", { name: "Convidar" })).toBeInTheDocument();

    rerender(<RoomBoard view={hostView([])} {...boardProps} inviteOpen />);
    expect(screen.getByRole("dialog", { name: "Sala de itens" })).toBeInTheDocument();

    rerender(<RoomBoard view={participantView([])} {...boardProps} inviteOpen />);
    expect(screen.queryByRole("button", { name: "Convidar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Sala de itens" })).not.toBeInTheDocument();

    rerender(<RoomBoard view={hostView([], "closed")} {...boardProps} inviteOpen />);
    expect(screen.queryByRole("button", { name: "Convidar" })).not.toBeInTheDocument();
  });

  it("shows the zero-item copy and keeps an empty room incomplete", () => {
    const view = hostView([]);
    render(
      <RoomBoard
        view={{ ...view, room: { ...view.room, items: [] } }}
        {...boardProps}
      />,
    );

    expect(screen.getByText("Esta sala não tem itens.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Encerrar sala/ })).toBeDisabled();
  });

  it("shows closed and terminal guest states without host actions", () => {
    const { rerender } = render(
      <RoomBoard view={participantView([], "closed")} {...boardProps} />,
    );
    expect(screen.getByText("Aguardando confirmação")).toBeInTheDocument();
    expect(screen.queryByText("Controle da sala")).not.toBeInTheDocument();

    rerender(<RoomBoard view={participantView([], "finalized")} {...boardProps} />);
    expect(screen.getByText("Conta registrada")).toBeInTheDocument();
  });
  it("offers a fresh bill after cancellation", async () => {
    const user = userEvent.setup();
    const onCreateBill = vi.fn();
    render(
      <RoomBoard
        view={hostView([], "cancelled")}
        {...boardProps}
        onCreateBill={onCreateBill}
      />,
    );

    expect(screen.getByRole("heading", { name: "Sala cancelada" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Criar outra sala" }));
    expect(onCreateBill).toHaveBeenCalledOnce();
  });
  it("offers a host closed-room path back to the review", async () => {
    const user = userEvent.setup();
    const onReview = vi.fn();
    render(
      <RoomBoard
        view={hostView([], "closed")}
        {...boardProps}
        onReview={onReview}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Voltar à revisão" }));

    expect(onReview).toHaveBeenCalledOnce();
  });

  it("marks a whole item for the person tapping and takes it back on the next tap", async () => {
    const user = userEvent.setup();
    const onWriteShares = vi.fn(async () => 5);
    const view = withItems(participantView([]), [whole("wine", 0, "Vinho")]);
    const { rerender } = render(<RoomBoard view={view} {...boardProps} onWriteShares={onWriteShares} />);
    await user.click(screen.getByRole("button", { name: "Marcar Vinho" }));
    expect(onWriteShares).toHaveBeenLastCalledWith("wine", [{ participantId: "person-a", ticks: 120_000 }], 4);

    const mine = withItems(participantView([{ itemId: "wine", participantId: "person-a", ticks: 120_000 }]), [whole("wine", 0, "Vinho")]);
    rerender(<RoomBoard view={mine} {...boardProps} onWriteShares={onWriteShares} />);
    await user.click(screen.getByRole("button", { name: "Tirar Vinho" }));
    expect(onWriteShares).toHaveBeenLastCalledWith("wine", [{ participantId: "person-a", ticks: 0 }], 4);
    expect(screen.queryByRole("button", { name: /Salvar/ })).not.toBeInTheDocument();
  });

  it("shows the tap before the server answers", async () => {
    const user = userEvent.setup();
    const view = withItems(participantView([]), [whole("wine", 0, "Vinho")]);
    render(<RoomBoard view={view} {...boardProps} onWriteShares={() => new Promise<number | null>(() => {})} />);
    await user.click(screen.getByRole("button", { name: "Marcar Vinho" }));
    expect(screen.getByRole("button", { name: "Tirar Vinho" })).toHaveAttribute("aria-pressed", "true");
  });

  it("marks for whoever the host picks, or for everyone at once", async () => {
    const user = userEvent.setup();
    const onWriteShares = vi.fn(async () => 5);
    const view = withItems(hostView([]), [whole("wine", 0, "Vinho")]);
    render(<RoomBoard view={view} {...boardProps} onWriteShares={onWriteShares} />);
    const room = within(screen.getByRole("region", { name: "Na sala" }));

    await user.click(room.getByRole("button", { name: "Caio" }));
    expect(screen.getByText("Toque no que é de Caio")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Marcar Vinho para Caio" }));
    expect(onWriteShares).toHaveBeenLastCalledWith("wine", [{ participantId: "person-b", ticks: 120_000 }], 4);

    await user.click(room.getByRole("button", { name: "Todos" }));
    await user.click(screen.getByRole("button", { name: "Marcar Vinho para todos" }));
    expect(onWriteShares).toHaveBeenLastCalledWith("wine", [
      { participantId: "person-a", ticks: 60_000 },
      { participantId: "person-b", ticks: 60_000 },
    ], 4);
  });

  it("removes a person from their own place in the row of faces", async () => {
    const user = userEvent.setup();
    const onRemoveParticipant = vi.fn();
    render(<RoomBoard view={hostView([])} {...boardProps} onRemoveParticipant={onRemoveParticipant} />);
    const room = within(screen.getByRole("region", { name: "Na sala" }));
    await user.click(room.getByRole("button", { name: "Caio" }));
    await user.click(room.getByRole("button", { name: "Caio" }));
    await user.click(screen.getByRole("button", { name: "Remover da sala" }));
    expect(onRemoveParticipant).toHaveBeenCalledExactlyOnceWith("person-b");
  });

  it("gives a guest no row of faces, no parts and no split of the rest", () => {
    const claims = [
      { itemId: "wine", participantId: "person-a", ticks: 60_000 },
      { itemId: "wine", participantId: "person-b", ticks: 60_000 },
    ];
    render(<RoomBoard view={withItems(participantView(claims), [whole("wine", 0, "Vinho"), whole("water", 1, "Água")])} {...boardProps} />);
    expect(screen.queryByRole("region", { name: "Na sala" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /partes diferentes/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Dividir o resto/ })).not.toBeInTheDocument();
  });

  it("draws equal units as one line and marks a free one first", async () => {
    const user = userEvent.setup();
    const onWriteShares = vi.fn(async () => 5);
    const items = [whole("first", 0, "Caipirinha"), whole("second", 1, "Caipirinha")];
    const view = withItems(participantView([{ itemId: "first", participantId: "person-b", ticks: 120_000 }]), items);
    render(<RoomBoard view={view} {...boardProps} onWriteShares={onWriteShares} />);
    expect(within(screen.getByRole("region", { name: "Itens" })).getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Caipirinha 1 de 2, de Caio" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Somar 1 Caipirinha" }));
    expect(onWriteShares).toHaveBeenCalledExactlyOnceWith("second", [{ participantId: "person-a", ticks: 120_000 }], 4);
  });

  it("counts units on a long line and takes one back", async () => {
    const user = userEvent.setup();
    const onWriteShares = vi.fn(async () => 5);
    render(<RoomBoard view={participantView([{ itemId: "fries", participantId: "person-a", ticks: 120_000 }])} {...boardProps} onWriteShares={onWriteShares} />);
    await user.click(screen.getByRole("button", { name: "Tirar 1 Batata" }));
    expect(onWriteShares).toHaveBeenLastCalledWith("fries", [{ participantId: "person-a", ticks: 0 }], 1);
  });

  it("splits the rest between everyone in one tap and can undo it", async () => {
    const user = userEvent.setup();
    const onSplitLeftovers = vi.fn(async () => true);
    const onWriteShares = vi.fn(async () => 6);
    const items = [whole("wine", 0, "Vinho")];
    const { rerender } = render(<RoomBoard view={withItems(hostView([]), items)} {...boardProps} onSplitLeftovers={onSplitLeftovers} onWriteShares={onWriteShares} />);
    const footer = within(screen.getByRole("contentinfo"));
    expect(footer.getByText("Sem dono")).toBeInTheDocument();
    await user.click(footer.getByRole("button", { name: "Dividir o resto por 2" }));
    expect(onSplitLeftovers).toHaveBeenCalledExactlyOnceWith([{ itemId: "wine", expectedItemRevision: 4 }], ["person-a", "person-b"]);

    const split = hostView([
      { itemId: "wine", participantId: "person-a", ticks: 60_000 },
      { itemId: "wine", participantId: "person-b", ticks: 60_000 },
    ]);
    rerender(<RoomBoard view={withItems(split, items)} {...boardProps} onSplitLeftovers={onSplitLeftovers} onWriteShares={onWriteShares} />);
    expect(screen.getByText("Total")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Desfazer" }));
    expect(onWriteShares).toHaveBeenCalledExactlyOnceWith("wine", [
      { participantId: "person-a", ticks: 0 },
      { participantId: "person-b", ticks: 0 },
    ], 4);
  });

  it("saves different parts by itself, with no save button", async () => {
    const user = userEvent.setup();
    const onWriteShares = vi.fn(async () => 5);
    const view = withItems(hostView([
      { itemId: "wine", participantId: "person-a", ticks: 40_000 },
      { itemId: "wine", participantId: "person-b", ticks: 40_000 },
      { itemId: "wine", participantId: "person-c", ticks: 40_000 },
    ]), [whole("wine", 0, "Vinho")]);
    const trio = withParticipants(view, [...view.room.participants, person("person-c", 2, "Duda", false)]);
    render(<RoomBoard view={trio} {...boardProps} onWriteShares={onWriteShares} />);
    await user.click(screen.getByRole("button", { name: "Dividir Vinho em partes diferentes" }));
    const parts = within(screen.getByRole("group", { name: "Partes de Vinho" }));
    await user.click(parts.getByRole("button", { name: "Mais uma parte de Caio" }));
    expect(parts.getByText("2 partes")).toBeInTheDocument();
    await waitFor(() => expect(onWriteShares).toHaveBeenCalledExactlyOnceWith("wine", [
      { participantId: "person-a", ticks: 30_000 },
      { participantId: "person-b", ticks: 60_000 },
      { participantId: "person-c", ticks: 30_000 },
    ], 4), { timeout: 2000 });
    expect(await parts.findByText("Salvo")).toBeInTheDocument();
  });

  it("shows a failed change on its own line", () => {
    render(<RoomBoard view={participantView([])} {...boardProps} claimError={{ itemId: "beer", participantId: "person-a", message: "Não deu pra registrar sua escolha." }} />);
    expect(within(screen.getByRole("region", { name: "Itens" })).getByRole("alert")).toHaveTextContent("Não deu pra registrar sua escolha.");
  });

  it("leaves a closed room's list read-only for a guest", () => {
    render(<RoomBoard view={participantView([], "closed")} {...boardProps} />);
    expect(screen.getByRole("button", { name: "Somar 1 Cerveja" })).toBeDisabled();
  });
});
