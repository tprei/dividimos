import { render, screen, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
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
  pendingItemIds: [],
  claimError: null,
  splitError: null,
  onSplit: async () => true,
  onDismissSplitError: noop,
  inviteOpen: false,
  onInviteOpenChange: noop,
  inviteError: null,
  rotatingInvite: false,
  onClaim: async () => true,
  onShareMember: noop,
  onSwitchSplitMode: async () => true,
  onRotateInvite: noop,
  onRemoveParticipant: async () => undefined,
  onClose: noop,
  onCancel: async () => undefined,
  onCreateBill: noop,
  onReviewLeftovers: noop,
  onDoneChange: noop,
};

type Participant = AssignmentRoomView["room"]["participants"][number];

function person(id: string, ordinal: number, displayName: string, done: boolean): Participant {
  return { id, ordinal, displayName, avatarUrl: null, isGuest: true, removed: false, erased: false, done };
}

function withParticipants(view: AssignmentRoomView, participants: Participant[]): AssignmentRoomView {
  return { ...view, room: { ...view.room, participants } };
}

async function openAdjustment(user: UserEvent, itemName: string) {
  await user.click(screen.getByRole("button", { name: `Mais opções de ${itemName}` }));
  await user.click(screen.getByRole("button", { name: "Ajustar valores" }));
}

describe("RoomBoard", () => {
  it("sets a stepper claim with the current revision and leaves closed rooms read-only", async () => {
    const user = userEvent.setup();
    const onClaim = vi.fn(async () => true);
    const view = participantView([{ itemId: "beer", participantId: "person-a", ticks: 60_000 }]);
    const { rerender } = render(<RoomBoard view={view} {...boardProps} onClaim={onClaim} />);
    const stepper = screen.getByRole("group", { name: "Quantidade de Cerveja" });
    await user.click(within(stepper).getByRole("button", { name: "Zerar quantidade" }));
    expect(onClaim).toHaveBeenCalledExactlyOnceWith("beer", "person-a", 0, 2);
    rerender(<RoomBoard view={{ ...view, room: { ...view.room, status: "closed" } }} {...boardProps} onClaim={onClaim} />);
    expect(within(stepper).getByRole("button", { name: "Zerar quantidade" })).toBeDisabled();
    expect(within(stepper).getByRole("button", { name: /pegar uma parte/ })).toBeDisabled();
  });

  it("hides computed amounts and disables claims when the projection rejects overlapping claims", () => {
    render(<RoomBoard view={participantView([
      { itemId: "beer", participantId: "person-a", ticks: 120_000 },
      { itemId: "beer", participantId: "person-b", ticks: 120_000 },
    ])} {...boardProps} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível calcular a divisão.");
    expect(screen.queryByRole("button", { name: /ver cálculo/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Aumentar uma unidade" })).toBeDisabled();
  });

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

  it.each(["host", "participant"] as const)("puts shared before per-unit for the %s and omits empty sections", (role) => {
    const view = role === "host" ? hostView([]) : participantView([]);
    const [beer, fries] = view.room.items;
    const mixed = { ...view, room: { ...view.room, items: [beer, { ...fries, splitMode: "shared" as const }] } };
    const { rerender } = render(<RoomBoard view={mixed} {...boardProps} />);

    const headings = within(screen.getByRole("main")).getAllByRole("heading", { name: /Compartilhado|Por unidade/ });
    expect(headings.map((heading) => heading.textContent)).toEqual(["Compartilhado", "Por unidade"]);
    expect(within(screen.getByRole("region", { name: "Compartilhado" })).getByText("Batata")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Por unidade" })).getByText("Cerveja")).toBeInTheDocument();

    rerender(<RoomBoard view={view} {...boardProps} />);
    expect(screen.queryByRole("region", { name: "Compartilhado" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Por unidade" })).toBeInTheDocument();

    rerender(<RoomBoard view={{ ...mixed, room: { ...mixed.room, items: mixed.room.items.slice(1) } }} {...boardProps} />);
    expect(screen.getByRole("region", { name: "Compartilhado" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Por unidade" })).not.toBeInTheDocument();
  });

  it("keeps an exhausted line in the host overview and sends leftovers to review before closing", () => {
    render(<RoomBoard view={hostView([{ itemId: "beer", participantId: "person-a", ticks: 120_000 }])} {...boardProps} />);
    const items = within(screen.getByRole("region", { name: "Por unidade" }));
    expect(items.getByRole("button", { name: "Cerveja" })).toBeInTheDocument();
    expect(items.getByRole("button", { name: "Batata" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Revisar 1 pendência" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: /Encerrar sala/ })).not.toBeInTheDocument();
  });

  it("puts the bill total in the host footer and switches its action on leftovers", async () => {
    const user = userEvent.setup();
    const onReviewLeftovers = vi.fn();
    const onClose = vi.fn();
    const { rerender } = render(<RoomBoard view={hostView([])} {...boardProps} onReviewLeftovers={onReviewLeftovers} onClose={onClose} />);
    const footer = within(screen.getByRole("contentinfo"));
    expect(footer.getByText("Total")).toBeInTheDocument();
    expect(footer.getByText(/R\$\s*66,01/)).toBeInTheDocument();
    await user.click(footer.getByRole("button", { name: "Revisar 2 pendências" }));
    expect(onReviewLeftovers).toHaveBeenCalledOnce();

    rerender(<RoomBoard view={hostView([
      { itemId: "beer", participantId: "person-a", ticks: 120_000 },
      { itemId: "fries", participantId: "person-b", ticks: 360_000 },
    ])} {...boardProps} onReviewLeftovers={onReviewLeftovers} onClose={onClose} />);
    expect(screen.queryByRole("button", { name: /Revisar/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Encerrar sala" }));
    expect(onClose).toHaveBeenCalledOnce();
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
    expect(screen.getByRole("button", { name: "Já escolhi tudo" })).toHaveAttribute("aria-busy", "true");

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

  it("shows a matched claim failure in its row while the other claim remains usable", async () => {
    const user = userEvent.setup();
    const onClaim = vi.fn(async () => true);
    render(<RoomBoard view={participantView([])} {...boardProps} onClaim={onClaim} claimError={{ itemId: "beer", participantId: "person-a", message: "Não deu pra registrar sua escolha." }} />);
    const items = within(screen.getByRole("region", { name: "Por unidade" }));
    expect(items.getByRole("alert")).toHaveTextContent("Não deu pra registrar sua escolha.");
    await user.click(items.getByRole("button", { name: "Aumentar uma unidade" }));
    expect(onClaim).toHaveBeenCalledExactlyOnceWith("fries", "person-a", 120_000, 1);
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

  it("counts the roster and lists every host item in ordinal order", () => {
    const first = render(<RoomBoard view={participantView([])} {...boardProps} />);
    expect(first.getByText("Bar da esquina, 2 pessoas na sala")).toBeInTheDocument();
    expect(first.getByRole("listitem", { name: "Bia" })).toBeInTheDocument();
    expect(first.getByRole("listitem", { name: "Caio" })).toBeInTheDocument();
    first.unmount();

    render(
      <RoomBoard
        view={hostView([{ itemId: "fries", participantId: "person-b", ticks: 360_000 }])}
        {...boardProps}
      />,
    );
    const items = within(screen.getByRole("region", { name: "Por unidade" }));
    expect(items.getAllByRole("button", { name: /^(Cerveja|Batata)$/ }).map((row) => row.getAttribute("aria-label"))).toEqual(["Cerveja", "Batata"]);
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

  it("opens the split editor from Ajustar valores and saves with the item revision", async () => {
    const user = userEvent.setup();
    const onSplit = vi.fn(async () => true);
    render(<RoomBoard view={hostView([])} {...boardProps} onSplit={onSplit} />);
    await openAdjustment(user, "Cerveja");
    const editor = screen.getByRole("form", { name: "Dividir Cerveja" });
    await user.click(within(editor).getByRole("button", { name: "Todos" }));
    await user.click(within(editor).getByRole("button", { name: "Salvar divisão" }));
    expect(onSplit).toHaveBeenCalledWith("beer", [
      { participantId: "person-a", ticks: 60_000 },
      { participantId: "person-b", ticks: 60_000 },
    ], 2);
  });

  it("opens host ownership details without opening the editor", async () => {
    const user = userEvent.setup();
    render(<RoomBoard view={hostView([{ itemId: "beer", participantId: "person-b", ticks: 60_000 }])} {...boardProps} />);
    const row = screen.getByRole("button", { name: "Cerveja" });
    expect(row).toHaveAccessibleDescription(/1\/2 sem dono.*Caio/);
    await user.click(row);
    const owners = within(screen.getByRole("list", { name: "Quem pegou Cerveja" }));
    expect(owners.getByText("Caio")).toBeInTheDocument();
    expect(owners.getByRole("button", { name: "R$ 5,00 ver cálculo" })).toBeInTheDocument();
    expect(owners.getByText("Sem dono")).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Dividir Cerveja" })).not.toBeInTheDocument();
  });

  it("requests a mode switch from the host item menu with the item's revision", async () => {
    const user = userEvent.setup();
    const onSwitchSplitMode = vi.fn(async () => true);
    render(<RoomBoard view={hostView([])} {...boardProps} onSwitchSplitMode={onSwitchSplitMode} />);
    await user.click(screen.getByRole("button", { name: "Mais opções de Cerveja" }));
    await user.click(screen.getByRole("button", { name: "Mudar para Compartilhado" }));
    expect(onSwitchSplitMode).toHaveBeenCalledExactlyOnceWith("beer", "shared", 2);
  });

  it("opens the shared line's inline editor after switching to per-unit", async () => {
    const user = userEvent.setup();
    const onSwitchSplitMode = vi.fn(async () => true);
    const view = hostView([]);
    const [beer, fries] = view.room.items;
    const shared = { ...view, room: { ...view.room, items: [{ ...beer, splitMode: "shared" as const }, fries] } };
    const { rerender } = render(<RoomBoard view={shared} {...boardProps} onSwitchSplitMode={onSwitchSplitMode} />);
    await openAdjustment(user, "Cerveja");
    expect(onSwitchSplitMode).toHaveBeenCalledExactlyOnceWith("beer", "per_unit", 2);
    expect(screen.queryByRole("form", { name: "Dividir Cerveja" })).not.toBeInTheDocument();

    rerender(<RoomBoard view={view} {...boardProps} onSwitchSplitMode={onSwitchSplitMode} />);
    expect(within(screen.getByRole("region", { name: "Por unidade" })).getByRole("form", { name: "Dividir Cerveja" })).toBeInTheDocument();
  });

  it("shows a split error only inside its item's editor", async () => {
    const user = userEvent.setup();
    const view = hostView([]);
    const { rerender } = render(<RoomBoard view={view} {...boardProps}
      splitError={{ itemId: "fries", message: "Não foi possível salvar." }} />);
    await openAdjustment(user, "Cerveja");
    const editor = screen.getByRole("form", { name: "Dividir Cerveja" });
    expect(within(editor).queryByRole("alert")).not.toBeInTheDocument();
    rerender(<RoomBoard view={view} {...boardProps}
      splitError={{ itemId: "beer", message: "Não foi possível salvar." }} />);
    expect(within(editor).getByRole("alert")).toHaveTextContent("Não foi possível salvar.");
  });

  it("drops an item's split error when its row collapses from the header", async () => {
    const user = userEvent.setup();
    const onDismissSplitError = vi.fn();
    render(<RoomBoard view={hostView([])} {...boardProps} onDismissSplitError={onDismissSplitError}
      splitError={{ itemId: "beer", message: "Não foi possível salvar." }} />);
    await openAdjustment(user, "Cerveja");
    await user.click(screen.getByRole("button", { name: "Cerveja" }));
    expect(screen.queryByRole("form", { name: "Dividir Cerveja" })).not.toBeInTheDocument();
    expect(onDismissSplitError).toHaveBeenCalledOnce();
  });

  it("projects money by ownership and excludes regularly removed participants from the host roster", async () => {
    const user = userEvent.setup();
    const onRemoveParticipant = vi.fn();
    const view = hostView([{ itemId: "beer", participantId: "person-b", ticks: 60_000 }]);
    const { rerender } = render(<RoomBoard view={view} {...boardProps} onRemoveParticipant={onRemoveParticipant} />);
    const progress = screen.getByRole("progressbar", { name: "Valor com dono" });
    expect(progress).toHaveAttribute("aria-valuenow", "500");
    expect(progress).toHaveAttribute("aria-valuemax", "4000");
    await user.click(within(screen.getByRole("region", { name: "Na sala" })).getByRole("button", { name: "Caio" }));
    await user.click(screen.getByRole("button", { name: /Remover · libera/ }));
    expect(onRemoveParticipant).toHaveBeenCalledWith("person-b");
    rerender(<RoomBoard view={{ ...view, room: { ...view.room, participants: view.room.participants.map((person) => person.id === "person-b" ? { ...person, removed: true } : person) } }} {...boardProps} />);
    expect(within(screen.getByRole("region", { name: "Na sala" })).queryByText("Caio")).not.toBeInTheDocument();
    expect(progress).toHaveAttribute("aria-valuenow", "0");
  });

  it("shows a deleted account as a static identity with no claim or removal action", async () => {
    const user = userEvent.setup();
    const view = hostView([{ itemId: "beer", participantId: "person-b", ticks: 60_000 }]);
    Object.assign(view.room.participants[1], { displayName: "Conta excluída", erased: true, removed: true });

    render(<RoomBoard view={view} {...boardProps} />);

    const roster = screen.getByRole("region", { name: "Na sala" });
    const label = within(roster).getByText("Conta excluída");
    const row = label.closest("li")!;
    expect(within(row).getByText("CE")).toBeInTheDocument();
    expect(within(row).queryByRole("button")).not.toBeInTheDocument();
    expect(within(row).queryByText(/R\$/)).not.toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Valor com dono" })).toHaveAttribute("aria-valuenow", "0");

    await openAdjustment(user, "Cerveja");
    expect(within(screen.getByRole("form", { name: "Dividir Cerveja" })).queryByRole("button", { name: "Conta excluída" })).not.toBeInTheDocument();
  });
});
