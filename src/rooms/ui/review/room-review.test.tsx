import { useMemo, useState } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { RoomFinalizationParticipant, AssignmentBillBreakdown, RoomView } from "@/rooms/domain/room";
import { RoomBreakdown } from "@/rooms/ui/finished/room-breakdown";
import { splitPaymentEqually, type RoomPayerDraft } from "@/rooms/domain/room-payers";
import { snapshot } from "@/test/store-fixtures";
import { RoomReview, type RoomDestination } from "./room-review";

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn() }) }));

const ROOM_ID = "00000000-0000-4000-8000-000000000001";

const DEFAULT_ROUTES: readonly RoomFinalizationParticipant[] = [
  { roomParticipantId: "host", userId: "user-host" },
  { roomParticipantId: "guest", userId: null },
];

function hostView(): Extract<RoomView, { role: "host" }> {
  return {
    role: "host",
    groupTarget: { kind: "new", name: "Almoço" },
    participantRefs: [{ participantId: "host", ref: { kind: "user", userId: "user-host" } }],
    room: {
      id: ROOM_ID,
      revision: 4,
      status: "closed",
      title: "Almoço",
      occurredOn: "2026-09-19",
      serviceFeeBasisPoints: 1_000,
      fixedFeeCents: 2,
      discountCents: 0,
      totalCents: 11_002,
      selfParticipantId: "host",
      items: [
        {
          id: "meal",
          ordinal: 0,
          revision: 2,
          description: "Prato feito",
          quantityMilliunits: 1_000,
          unitPriceCents: 10_000,
          totalPriceCents: 10_000,
          splitMode: "per_unit",
        },
      ],
      participants: [
        {
          id: "host",
          ordinal: 0,
          displayName: "Ana",
          avatarUrl: null,
          isGuest: false,
          removed: false,
          erased: false,
          done: false,
        },
        {
          id: "guest",
          ordinal: 1,
          displayName: "Bia",
          avatarUrl: null,
          isGuest: true,
          removed: false,
          erased: false,
          done: false,
        },
      ],
      claims: [{ itemId: "meal", participantId: "host", ticks: 120_000 }],
      topic: null,
    },
  };
}

function currentBill(overrides: Partial<AssignmentBillBreakdown> = {}): AssignmentBillBreakdown {
  return {
    status: "active",
    versionNo: 1,
    title: "Almoço",
    occurredOn: "2026-09-19",
    items: [
      {
        description: "Prato feito",
        quantityMilliunits: 1_000,
        unitPriceCents: 10_000,
        totalPriceCents: 10_000,
      },
    ],
    itemAssignments: [
      { itemIndex: 0, participantIndex: 0, amountCents: 7_000 },
      { itemIndex: 0, participantIndex: 1, amountCents: 3_000 },
    ],
    participants: [
      { participantIndex: 0, displayName: "Ana", avatarUrl: null, isGuest: false, erased: false },
      { participantIndex: 1, displayName: "Bia", avatarUrl: null, isGuest: true, erased: false },
    ],
    shares: [7_701, 3_301],
    payers: [{ participantIndex: 0, amountCents: 11_002 }],
    totalCents: 11_002,
    serviceFeeBasisPoints: 1_000,
    fixedFeeCents: 2,
    discountCents: 0,
    ...overrides,
  };
}

function twoPayerView(): Extract<RoomView, { role: "host" }> {
  const base = hostView();
  return {
    ...base,
    participantRefs: [...base.participantRefs, { participantId: "caio", ref: { kind: "user", userId: "user-caio" } }],
    room: {
      ...base.room,
      participants: [
        ...base.room.participants,
        {
          id: "caio",
          ordinal: 2,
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
}

const TWO_PAYER_ROUTES: readonly RoomFinalizationParticipant[] = [
  ...DEFAULT_ROUTES,
  { roomParticipantId: "caio", userId: "user-caio" },
];

const HOST_VIEW = hostView();

function threePayerView(): Extract<RoomView, { role: "host" }> {
  const base = twoPayerView();
  return {
    ...base,
    participantRefs: [...base.participantRefs, { participantId: "duda", ref: { kind: "user", userId: "user-duda" } }],
    room: {
      ...base.room,
      participants: [
        ...base.room.participants,
        {
          id: "duda",
          ordinal: 3,
          displayName: "Duda",
          avatarUrl: null,
          isGuest: false,
          removed: false,
          erased: false,
          done: false,
        },
      ],
    },
  };
}

const THREE_PAYER_ROUTES: readonly RoomFinalizationParticipant[] = [
  ...TWO_PAYER_ROUTES,
  { roomParticipantId: "duda", userId: "user-duda" },
];

function inNewGroup(...joiningIds: string[]): RoomDestination {
  return { status: "read", place: { kind: "new", name: "Sexta no bar" }, joiningIds };
}

function ControlledRoomReview({
  onFinalize,
  blockerMessage,
  view = HOST_VIEW,
  routes = DEFAULT_ROUTES,
  routesFailed = false,
  destination = inNewGroup(),
  onEditClaims = vi.fn(),
  onBack = vi.fn(),
}: {
  onFinalize: () => void;
  onEditClaims?: () => void;
  onBack?: () => void;
  blockerMessage?: string;
  view?: Extract<RoomView, { role: "host" }>;
  routes?: readonly RoomFinalizationParticipant[] | null;
  routesFailed?: boolean;
  destination?: RoomDestination;
}) {
  const [payers, setPayers] = useState<RoomPayerDraft[]>([]);
  const totalCents = view.room.totalCents;
  const payerActions = useMemo(
    () => ({
      setPayerFull: (userId: string) => setPayers([{ userId, amountCents: totalCents }]),
      splitPaymentEqually: (userIds: string[]) => setPayers(splitPaymentEqually(totalCents, userIds) ?? []),
      setPayerAmount: (userId: string, amountCents: number) =>
        setPayers((current) => [...current.filter((payer) => payer.userId !== userId), { userId, amountCents }]),
      removePayerEntry: (userId: string) => setPayers((current) => current.filter((payer) => payer.userId !== userId)),
    }),
    [totalCents],
  );
  return (
    <RoomReview
      view={view}
      routes={routes}
      routesFailed={routesFailed}
      pending={false}
      blockerMessage={blockerMessage}
      payers={payers}
      payerActions={payerActions}
      destination={destination}
      guests={[]}
      onPickGuest={() => undefined}
      onBack={onBack}
      onEditClaims={onEditClaims}
      onFinalize={onFinalize}
    />
  );
}

function boardRow(name: string): HTMLElement {
  const board = within(screen.getByRole("region", { name: "Por pessoa" }));
  const row = board.getByText(name, { selector: "p" }).closest("li");
  if (row === null) throw new Error(`${name} is not on the final board`);
  return row;
}

describe("RoomReview", () => {
  it("preselects the eligible host and previews exact fee-inclusive shares", async () => {
    const user = userEvent.setup();
    const onFinalize = vi.fn();
    render(<ControlledRoomReview onFinalize={onFinalize} />);

    const payerSection = screen.getByRole("region", { name: "Quem pagou" });
    expect(within(payerSection).getByText("Você pagou")).toBeInTheDocument();
    expect(payerSection).toHaveTextContent(/R\$\s*110,02/);
    expect(within(payerSection).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Registrar conta/ })).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    expect(boardRow("Bia")).toHaveTextContent(/R\$\s*0,01/);
    await user.click(screen.getByRole("button", { name: /^Registrar conta/ }));

    expect(onFinalize).toHaveBeenCalledOnce();
  });

  it.each([
    { serviceFeeBasisPoints: 1_000, discountCents: 1_000, totalCents: 10_002, note: "Total com serviço e desconto" },
    { serviceFeeBasisPoints: 0, discountCents: 1_000, totalCents: 9_002, note: "Total com desconto" },
  ])("says what the total carries: $note", ({ note, ...money }) => {
    const base = hostView();
    render(<ControlledRoomReview onFinalize={vi.fn()} view={{ ...base, room: { ...base.room, ...money } }} />);

    expect(within(screen.getByRole("region", { name: "Quem pagou" })).getByText(note)).toBeInTheDocument();
  });

  it("shows the full tombstone label in the allocation preview", () => {
    const view = hostView();
    view.room.participants[1].displayName = "Conta excluída";
    view.room.participants[1].erased = true;
    render(<ControlledRoomReview view={view} onFinalize={vi.fn()} />);

    expect(within(boardRow("Conta excluída")).getByText("CE")).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Quem pagou" })).queryByText("Conta excluída"),
    ).not.toBeInTheDocument();
  });

  it("names stale blockers and never submits while blocked", async () => {
    const user = userEvent.setup();
    const onFinalize = vi.fn();
    render(<ControlledRoomReview blockerMessage="A sala mudou. Revise os dados atuais." onFinalize={onFinalize} />);

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Registrar conta/ }));
    expect(screen.getByRole("alert")).toHaveTextContent("A sala mudou");
    expect(onFinalize).not.toHaveBeenCalled();
  });

  it("asks who paid after the host unticks everyone, and never takes a guest for it", async () => {
    const user = userEvent.setup();
    const onFinalize = vi.fn();
    render(<ControlledRoomReview view={twoPayerView()} routes={TWO_PAYER_ROUTES} onFinalize={onFinalize} />);
    const payerSection = screen.getByRole("region", { name: "Quem pagou" });
    await user.click(within(payerSection).getByRole("button", { name: /Você/ }));
    const guest = within(payerSection).getByRole("button", { name: "Bia" });
    expect(guest).toHaveAttribute("aria-disabled", "true");
    await user.click(guest);
    expect(guest).toHaveAttribute("aria-pressed", "false");
    await user.click(screen.getByRole("button", { name: /^Registrar conta/ }));
    expect(screen.getByRole("alert")).toHaveTextContent("Falta dizer quem pagou a conta.");
    expect(onFinalize).not.toHaveBeenCalled();
  });

  it("leaves the room from the header and keeps the choices behind their own button", async () => {
    const user = userEvent.setup();
    const onEditClaims = vi.fn();
    const onBack = vi.fn();
    render(<ControlledRoomReview onFinalize={vi.fn()} onEditClaims={onEditClaims} onBack={onBack} />);
    await user.click(screen.getByRole("button", { name: "Voltar" }));
    expect(onBack).toHaveBeenCalledOnce();
    expect(onEditClaims).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Corrigir escolhas" }));
    expect(onEditClaims).toHaveBeenCalledOnce();
  });

  it("keeps a two-person payment through a room refresh", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <ControlledRoomReview view={twoPayerView()} routes={TWO_PAYER_ROUTES} onFinalize={vi.fn()} />,
    );
    const payerSection = () => screen.getByRole("region", { name: "Quem pagou" });
    await user.click(within(payerSection()).getByRole("button", { name: /Caio/ }));

    rerender(<ControlledRoomReview view={twoPayerView()} routes={TWO_PAYER_ROUTES} onFinalize={vi.fn()} />);

    for (const name of [/Você/, /Caio/]) {
      const row = within(payerSection()).getByRole("button", { name });
      expect(row).toHaveAttribute("aria-pressed", "true");
      expect(row.closest("li")).toHaveTextContent(/R\$\s*55,01/);
    }
  });

  it("orders the final board users before a guest when the fixed-fee cent is tied", () => {
    const base = hostView();
    render(
      <ControlledRoomReview
        onFinalize={vi.fn()}
        view={{
          ...base,
          room: {
            ...base.room,
            fixedFeeCents: 1,
            totalCents: 11_001,
            participants: [
              {
                id: "guest",
                ordinal: 0,
                displayName: "Bia",
                avatarUrl: null,
                isGuest: true,
                removed: false,
                erased: false,
                done: false,
              },
              {
                id: "host",
                ordinal: 1,
                displayName: "Ana",
                avatarUrl: null,
                isGuest: false,
                removed: false,
                erased: false,
                done: false,
              },
            ],
            claims: [
              { itemId: "meal", participantId: "guest", ticks: 60_000 },
              { itemId: "meal", participantId: "host", ticks: 60_000 },
            ],
          },
        }}
      />,
    );
    expect(boardRow("Você")).toHaveTextContent(/R\$\s*55,01/);
    expect(boardRow("Bia")).toHaveTextContent(/R\$\s*55,00/);
  });

  it("shows the save as loading until the routes load, then saves on the first tap", async () => {
    const user = userEvent.setup();
    const onFinalize = vi.fn();
    const { rerender } = render(<ControlledRoomReview onFinalize={onFinalize} routes={null} />);
    expect(screen.getByRole("heading", { name: "Quadro final" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Por pessoa" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Carregando…" })).toBeDisabled();

    rerender(<ControlledRoomReview onFinalize={onFinalize} />);
    await user.click(screen.getByRole("button", { name: /^Registrar conta/ }));
    expect(onFinalize).toHaveBeenCalledOnce();
  });

  it("stops loading and says why when the routes fail to load", async () => {
    const user = userEvent.setup();
    const onFinalize = vi.fn();
    render(<ControlledRoomReview onFinalize={onFinalize} routes={null} routesFailed />);

    expect(screen.queryByRole("heading", { name: "Quadro final" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Registrar conta/ }));

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Não deu pra carregar a divisão final. Volte e abra a sala de novo.",
    );
    expect(onFinalize).not.toHaveBeenCalled();
  });

  it("explains on the new member's avatar that saving adds them, without touching who paid", async () => {
    const user = userEvent.setup();
    render(
      <ControlledRoomReview
        view={twoPayerView()}
        routes={TWO_PAYER_ROUTES}
        destination={inNewGroup("caio")}
        onFinalize={vi.fn()}
      />,
    );

    await user.click(within(boardRow("Caio")).getByRole("button", { name: "Entrada de Caio no grupo" }));

    expect(screen.getByRole("dialog", { name: "Sexta no bar" })).toHaveTextContent(
      "Ao criar essa conta, Caio fará parte do grupo.",
    );
    await user.keyboard("{Escape}");
    const payerSection = within(screen.getByRole("region", { name: "Quem pagou" }));
    expect(
      payerSection.getByRole("button", { name: "Caio", description: "entra no grupo", pressed: false }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Registrar conta/ })).toHaveAccessibleDescription(
      "Ao criar essa conta, Caio fará parte do grupo.",
    );
  });

  it("speaks of several new members together and names them beside the save button", async () => {
    const user = userEvent.setup();
    render(
      <ControlledRoomReview
        view={threePayerView()}
        routes={THREE_PAYER_ROUTES}
        destination={inNewGroup("caio", "duda")}
        onFinalize={vi.fn()}
      />,
    );

    expect(within(boardRow("Caio")).getByRole("button", { name: "Entrada de Caio no grupo" })).toBeInTheDocument();
    await user.click(within(boardRow("Duda")).getByRole("button", { name: "Entrada de Duda no grupo" }));

    expect(screen.getByRole("dialog", { name: "Sexta no bar" })).toHaveTextContent(
      "Ao criar essa conta, esses membros farão parte do grupo.",
    );
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: /^Registrar conta/ })).toHaveAccessibleDescription(
      "Ao criar essa conta, Caio e Duda farão parte do grupo.",
    );
  });

  it("only says where the bill goes when nobody is joining", () => {
    const truco = snapshot("truco");
    render(
      <ControlledRoomReview
        view={twoPayerView()}
        routes={TWO_PAYER_ROUTES}
        destination={{
          status: "read",
          place: { kind: "group", snapshot: { ...truco, group: { ...truco.group, name: "Truco de quinta" } } },
          joiningIds: [],
        }}
        onFinalize={vi.fn()}
      />,
    );

    expect(screen.getByText("Almoço em Truco de quinta")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Por pessoa" })).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Registrar conta/ })).toHaveAccessibleDescription("");
  });

  it("shows the save as loading until it knows who joins, then saves on the first tap", async () => {
    const user = userEvent.setup();
    const onFinalize = vi.fn();
    const { rerender } = render(<ControlledRoomReview destination={{ status: "reading" }} onFinalize={onFinalize} />);

    expect(screen.getByText("Almoço em…")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Carregando o grupo");
    expect(screen.queryByRole("region", { name: "Por pessoa" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Carregando…" })).toBeDisabled();

    rerender(<ControlledRoomReview onFinalize={onFinalize} />);
    await user.click(screen.getByRole("button", { name: /^Registrar conta/ }));
    expect(onFinalize).toHaveBeenCalledOnce();
  });

  it("saves nothing after the group failed to load, until a retry works", async () => {
    const user = userEvent.setup();
    const onFinalize = vi.fn();
    const failed: RoomDestination = { status: "failed", retrying: false, retry: vi.fn() };
    const { rerender } = render(
      <ControlledRoomReview
        view={twoPayerView()}
        routes={TWO_PAYER_ROUTES}
        destination={failed}
        onFinalize={onFinalize}
      />,
    );
    const save = screen.getByRole("button", { name: /^Registrar conta/ });

    await user.click(save);
    expect(
      screen.getByText("Falta ver quem entra no grupo. Tente de novo antes de registrar a conta."),
    ).toBeInTheDocument();
    expect(onFinalize).not.toHaveBeenCalled();

    rerender(
      <ControlledRoomReview
        view={twoPayerView()}
        routes={TWO_PAYER_ROUTES}
        destination={inNewGroup("caio")}
        onFinalize={onFinalize}
      />,
    );
    await user.click(save);
    expect(onFinalize).toHaveBeenCalledOnce();
  });

  it("says that who is joining is unknown, and waits on the same button", async () => {
    const user = userEvent.setup();
    const retry = vi.fn();
    const { rerender } = render(
      <ControlledRoomReview destination={{ status: "failed", retrying: false, retry }} onFinalize={vi.fn()} />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Não deu pra ver quem entra no grupo.");
    expect(screen.getByRole("button", { name: /^Registrar conta/ })).toHaveAccessibleDescription(
      "Não deu pra ver quem entra no grupo.",
    );
    await user.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(retry).toHaveBeenCalledOnce();

    rerender(<ControlledRoomReview destination={{ status: "failed", retrying: true, retry }} onFinalize={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Tentando…" })).toBeDisabled();
  });
});

describe("RoomBreakdown", () => {
  it.each([["Conta excluída", "Conta excluída"]])(
    "keeps saved amounts and items readable when the person is shown as %s",
    (displayName, label) => {
      const bill = currentBill();
      bill.participants[0].displayName = displayName;
      render(<RoomBreakdown bill={bill} selfParticipantIndex={1} />);

      expect(screen.getByRole("region", { name: "Sua parte" })).toHaveTextContent(label);
      expect(boardRow(label)).toHaveTextContent(/R\$\s*77,01/);
      expect(within(boardRow(label)).getByText("Prato feito")).toBeVisible();
    },
  );

  it("shows what every person took with nothing to open", () => {
    render(<RoomBreakdown bill={currentBill()} selfParticipantIndex={1} />);

    const board = within(screen.getByRole("region", { name: "Por pessoa" }));
    expect(board.queryByRole("button")).not.toBeInTheDocument();
    expect(within(boardRow("Você")).getByText("Prato feito").closest("li")).toHaveTextContent(/R\$\s*30,00/);
    expect(within(boardRow("Ana")).getByText("Prato feito").closest("li")).toHaveTextContent(/R\$\s*70,00/);
    expect(screen.getByRole("region", { name: "Sua parte" })).toHaveTextContent(/R\$\s*33,01/);
  });

  it("shows the whole bill's total under the person's part", () => {
    render(<RoomBreakdown bill={currentBill()} selfParticipantIndex={1} />);

    const part = within(screen.getByRole("region", { name: "Sua parte" }));
    expect(part.getByText("Total da conta").nextElementSibling).toHaveTextContent(/^R\$\s*110,02$/);
  });

  it("leads with the whole bill's total for someone with no part in it", () => {
    render(<RoomBreakdown bill={currentBill()} selfParticipantIndex={null} />);

    expect(screen.getByRole("region", { name: "Total da conta" })).toHaveTextContent(/R\$\s*110,02/);
    expect(screen.queryByRole("region", { name: "Sua parte" })).not.toBeInTheDocument();
  });

  it("says once that the items of an older bill are not available", () => {
    render(<RoomBreakdown bill={currentBill({ itemAssignments: null })} selfParticipantIndex={1} />);

    expect(screen.getAllByText("Os itens de cada pessoa não estão disponíveis.")).toHaveLength(1);
    expect(screen.queryByText("Sem itens")).not.toBeInTheDocument();
  });

  it("exposes the completion action without embedding room credentials", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(
      <RoomBreakdown
        bill={currentBill()}
        selfParticipantIndex={null}
        actionLabel="Entrar no Dividimos"
        onAction={onAction}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Entrar no Dividimos" }));
    expect(onAction).toHaveBeenCalledOnce();
  });

  it("holds the completion action while it is pending", () => {
    render(
      <RoomBreakdown
        bill={currentBill()}
        selfParticipantIndex={null}
        actionLabel="Entrar no Dividimos"
        onAction={vi.fn()}
        actionPending
      />,
    );

    const action = screen.getByRole("button", { name: "Entrar no Dividimos" });
    expect(action).toBeDisabled();
    expect(action).toHaveAttribute("aria-busy", "true");
  });

  it("sanitizes deleted bills", () => {
    render(<RoomBreakdown bill={currentBill({ status: "deleted" })} selfParticipantIndex={null} />);
    const deleted = screen.getByText("Conta excluída").closest("section");
    expect(deleted).toBeInTheDocument();
    expect(within(deleted as HTMLElement).queryByText(/R\$/)).not.toBeInTheDocument();
    expect(screen.queryByText("Prato feito")).not.toBeInTheDocument();
  });
});
