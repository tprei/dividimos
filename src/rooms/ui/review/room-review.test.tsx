import { useMemo, useState } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { RoomFinalizationParticipant, AssignmentBillBreakdown, RoomView } from "@/rooms/domain/room";
import { RoomBreakdown } from "@/rooms/ui/finished/room-breakdown";
import { splitPaymentEqually, type RoomPayerDraft } from "@/rooms/domain/room-payers";
import { RoomReview } from "./room-review";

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
    participantRefs: [
      { participantId: "host", ref: { kind: "user", userId: "user-host" } },
    ],
    room: {
      id: ROOM_ID,
      revision: 4,
      status: "closed",
      title: "Almoço",
      occurredOn: "2026-09-19",
      serviceFeeBasisPoints: 1_000,
      fixedFeeCents: 2,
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
        { id: "host", ordinal: 0, displayName: "Ana", avatarUrl: null, isGuest: false, removed: false, erased: false, done: false },
        { id: "guest", ordinal: 1, displayName: "Bia", avatarUrl: null, isGuest: true, removed: false, erased: false, done: false },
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
        { id: "caio", ordinal: 2, displayName: "Caio", avatarUrl: null, isGuest: false, removed: false, erased: false, done: false },
      ],
    },
  };
}

const TWO_PAYER_ROUTES: readonly RoomFinalizationParticipant[] = [
  ...DEFAULT_ROUTES,
  { roomParticipantId: "caio", userId: "user-caio" },
];

const HOST_VIEW = hostView();

function ControlledRoomReview({
  onFinalize,
  blockerMessage,
  view = HOST_VIEW,
  routes = DEFAULT_ROUTES,
  onEditClaims = vi.fn(),
  onBack = vi.fn(),
}: {
  onFinalize: () => void;
  onEditClaims?: () => void;
  onBack?: () => void;
  blockerMessage?: string;
  view?: Extract<RoomView, { role: "host" }>;
  routes?: readonly RoomFinalizationParticipant[] | null;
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
      pending={false}
      blockerMessage={blockerMessage}
      payers={payers}
      payerActions={payerActions}
      onBack={onBack}
      onEditClaims={onEditClaims}
      onFinalize={onFinalize}
    />
  );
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

    await user.click(screen.getByRole("button", { name: /Bia/ }));
    expect(screen.getByRole("button", { name: /Bia/ })).toHaveTextContent(/R\$\s*0,01/);
    await user.click(screen.getByRole("button", { name: /^Registrar conta/ }));

    expect(onFinalize).toHaveBeenCalledOnce();
  });

  it("shows the full tombstone label in the allocation preview", () => {
    const view = hostView();
    view.room.participants[1].displayName = "Conta excluída";
    view.room.participants[1].erased = true;
    render(<ControlledRoomReview view={view} onFinalize={vi.fn()} />);

    const preview = screen.getByRole("region", { name: "Quadro final" });
    const person = within(preview).getByRole("button", { name: /Conta excluída/ });
    expect(within(person).getByText("CE")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Quem pagou" })).queryByText("Conta excluída")).not.toBeInTheDocument();
  });

  it("names stale blockers and never submits while blocked", async () => {
    const user = userEvent.setup();
    const onFinalize = vi.fn();
    render(
      <ControlledRoomReview
        blockerMessage="A sala mudou. Revise os dados atuais."
        onFinalize={onFinalize}
      />,
    );

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Registrar conta/ }));
    expect(screen.getByRole("alert")).toHaveTextContent("A sala mudou");
    expect(onFinalize).not.toHaveBeenCalled();
  });

  it("asks who paid after the host unticks everyone", async () => {
    const user = userEvent.setup();
    const onFinalize = vi.fn();
    render(<ControlledRoomReview view={twoPayerView()} routes={TWO_PAYER_ROUTES} onFinalize={onFinalize} />);
    const payerSection = screen.getByRole("region", { name: "Quem pagou" });
    await user.click(within(payerSection).getByRole("button", { name: /Você/ }));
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
              { id: "guest", ordinal: 0, displayName: "Bia", avatarUrl: null, isGuest: true, removed: false, erased: false, done: false },
              { id: "host", ordinal: 1, displayName: "Ana", avatarUrl: null, isGuest: false, removed: false, erased: false, done: false },
            ],
            claims: [
              { itemId: "meal", participantId: "guest", ticks: 60_000 },
              { itemId: "meal", participantId: "host", ticks: 60_000 },
            ],
          },
        }}
      />,
    );
    const board = screen.getByRole("region", { name: "Por pessoa" });
    expect(within(board).getByRole("button", { name: /Você/ })).toHaveTextContent(/R\$\s*55,01/);
    expect(within(board).getByRole("button", { name: /Bia/ })).toHaveTextContent(/R\$\s*55,00/);
  });

  it("shows the board as pending and blocks finalize until the routes load", async () => {
    const user = userEvent.setup();
    const onFinalize = vi.fn();
    render(<ControlledRoomReview onFinalize={onFinalize} routes={null} />);
    expect(screen.getByRole("heading", { name: "Quadro final" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Por pessoa" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Registrar conta/ }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Carregando a divisão final. Aguarde antes de registrar a conta.",
    );
    expect(onFinalize).not.toHaveBeenCalled();
  });

});

describe("RoomBreakdown", () => {
  it.each([
    ["Conta excluída", "Conta excluída"],
  ])("keeps saved amounts and items readable when the person is shown as %s", async (displayName, label) => {
    const user = userEvent.setup();
    const bill = currentBill();
    bill.participants[0].displayName = displayName;
    render(<RoomBreakdown bill={bill} selfParticipantIndex={1} />);

    expect(screen.getByRole("region", { name: "Sua parte" })).toHaveTextContent(label);
    const person = within(screen.getByRole("region", { name: "Por pessoa" })).getByRole("button", { name: new RegExp(label) });
    expect(person).toHaveTextContent(/R\$\s*77,01/);
    await user.click(person);
    expect(person).toHaveAttribute("aria-expanded", "true");
    expect(within(person.closest("li")!).getByText("Prato feito")).toBeVisible();
  });

  it("keeps an expanded person on current-bill updates and restores focus when removed", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <RoomBreakdown bill={currentBill()} selfParticipantIndex={null} />,
    );

    const biaButton = screen.getByRole("button", { name: /Bia/ });
    await user.click(biaButton);
    expect(biaButton).toHaveAttribute("aria-expanded", "true");
    expect(
      within(biaButton.closest("li") as HTMLElement).getByText("Prato feito").parentElement,
    ).toHaveTextContent(/R\$\s*30,00/);

    rerender(
      <RoomBreakdown
        selfParticipantIndex={null}
        bill={currentBill({
          versionNo: 2,
          itemAssignments: [
            { itemIndex: 0, participantIndex: 0, amountCents: 6_000 },
            { itemIndex: 0, participantIndex: 1, amountCents: 4_000 },
          ],
          shares: [6_601, 4_401],
        })}
      />,
    );
    const updatedBia = screen.getByRole("button", { name: /Bia/ });
    expect(updatedBia).toHaveAttribute("aria-expanded", "true");
    expect(
      within(updatedBia.closest("li") as HTMLElement).getByText("Prato feito").parentElement,
    ).toHaveTextContent(/R\$\s*40,00/);

    rerender(
      <RoomBreakdown
        selfParticipantIndex={null}
        bill={currentBill({
          versionNo: 3,
          participants: [{ participantIndex: 0, displayName: "Ana", avatarUrl: null, isGuest: false, erased: false }],
          itemAssignments: [{ itemIndex: 0, participantIndex: 0, amountCents: 10_000 }],
          shares: [11_002],
        })}
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Por pessoa" })).toHaveFocus(),
    );
  });

  it("opens the viewer's item amounts by default and allows collapsing them", async () => {
    const user = userEvent.setup();
    render(<RoomBreakdown bill={currentBill()} selfParticipantIndex={1} />);
    const self = screen.getByRole("button", { name: /Você/ });
    expect(self).toHaveAttribute("aria-expanded", "true");
    expect(within(self.closest("li") as HTMLElement).getByText("Prato feito").parentElement).toHaveTextContent(/R\$\s*30,00/);
    expect(screen.getByRole("region", { name: "Sua parte" })).toHaveTextContent(/R\$\s*33,01/);
    await user.click(self);
    expect(self).toHaveAttribute("aria-expanded", "false");
    expect(within(self.closest("li") as HTMLElement).getByText("Prato feito")).not.toBeVisible();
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
    render(
      <RoomBreakdown
        bill={currentBill({ status: "deleted" })}
        selfParticipantIndex={null}
      />,
    );
    const deleted = screen.getByText("Conta excluída").closest("section");
    expect(deleted).toBeInTheDocument();
    expect(within(deleted as HTMLElement).queryByText(/R\$/)).not.toBeInTheDocument();
    expect(screen.queryByText("Prato feito")).not.toBeInTheDocument();
  });
});
