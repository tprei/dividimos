import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { todayIsoDate } from "@/expenses/ui/wizard/use-wizard-submit";
import type { BillPerson } from "@/expenses/domain/bill-people";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import { requestClaimModes } from "@/expenses/application/request-claim-modes";
import type { ClaimMode } from "@/expenses/domain/claim-mode";
import { ScannedItemsReview } from "./scanned-items-review";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ back: vi.fn() }),
}));

vi.mock("@/expenses/application/request-claim-modes", () => ({
  requestClaimModes: vi.fn(() => new Promise(() => undefined)),
}));

const participants: BillPerson[] = [
  { id: "user-alice", name: "Alice", handle: "alice", avatarUrl: null, isGuest: false },
  { id: "user-bob", name: "Bob", handle: "bob", avatarUrl: null, isGuest: false },
];

const guest: BillPerson = {
  id: "guest-carol",
  name: "Carol Souza",
  handle: null,
  avatarUrl: null,
  isGuest: true,
};

const blockedMessage =
  "Você adicionou pessoas para dividir manualmente. Remova essas pessoas para criar uma sala.";

const makeResult = (overrides?: Partial<ScannedReceipt>): ScannedReceipt => ({
  merchant: "Bar do Zé",
  items: [
    {
      description: "Cerveja Brahma 600ml",
      quantity: 2,
      unitPriceCents: 1200,
      totalCents: 2400,
    },
    {
      description: "Picanha 400g",
      quantity: 1,
      unitPriceCents: 4500,
      totalCents: 4500,
    },
  ],
  serviceFeeBasisPoints: 1000,
  fixedFeesCents: 0,
  totalCents: 7590,
  ...overrides,
});

const matchingLines: ScannedReceipt["items"] = [
  {
    description: "Cerveja Brahma 600ml",
    quantity: 2,
    unitPriceCents: 1200,
    totalCents: 2400,
    icon: "beer",
  },
  {
    description: "Picanha 400g",
    quantity: 1,
    unitPriceCents: 4500,
    totalCents: 4500,
    icon: "meat",
  },
  {
    description: "CERVEJA BRAHMA 600ML",
    quantity: 3,
    unitPriceCents: 1200,
    totalCents: 3600,
    icon: "beer",
  },
];

const twoPairLines: ScannedReceipt["items"] = [
  {
    description: "Cerveja Brahma 600ml",
    quantity: 2,
    unitPriceCents: 1200,
    totalCents: 2400,
    icon: "beer",
  },
  {
    description: "Picanha 400g",
    quantity: 1,
    unitPriceCents: 4500,
    totalCents: 4500,
    icon: "meat",
  },
  {
    description: "CERVEJA BRAHMA 600ML",
    quantity: 3,
    unitPriceCents: 1200,
    totalCents: 3600,
    icon: "beer",
  },
  {
    description: "PICANHA 400G",
    quantity: 1,
    unitPriceCents: 4500,
    totalCents: 4500,
    icon: "meat",
  },
];

const twoMultiUnitLines: ScannedReceipt["items"] = [
  { description: "Cerveja Brahma 600ml", quantity: 2, unitPriceCents: 1200, totalCents: 2400 },
  { description: "Picanha 400g", quantity: 2, unitPriceCents: 4500, totalCents: 9000 },
];

const innermostText = (text: string) => (_: string, element: Element | null) =>
  element?.textContent === text &&
  !Array.from(element.children).some((child) => child.textContent === text);

function renderReview(
  result: ScannedReceipt = makeResult(),
  onConfirm = vi.fn(),
  onCancel = vi.fn(),
  overrides: {
    participants?: BillPerson[];
    sharePending?: boolean;
    shareError?: string | null;
    inGroup?: boolean;
    inConversation?: boolean;
  } = {},
) {
  const onShare = vi.fn();
  render(
    <ScannedItemsReview
      result={result}
      participants={overrides.participants ?? participants}
      onConfirm={onConfirm}
      onShare={onShare}
      onCancel={onCancel}
      onManageParticipants={vi.fn()}
      sharePending={overrides.sharePending}
      shareError={overrides.shareError}
      inGroup={overrides.inGroup}
      inConversation={overrides.inConversation}
    />,
  );
  return { onConfirm, onCancel, onShare };
}

describe("ScannedItemsReview", () => {
  it("renders the receipt draft and fee-inclusive total", () => {
    renderReview();

    expect(screen.getByRole("heading", { name: "Recibo" })).toBeInTheDocument();
    expect(screen.getByLabelText("Nome do estabelecimento")).toHaveValue("Bar do Zé");
    const [year, month, day] = todayIsoDate().split("-");
    expect(screen.getByRole("button", { name: "Data do recibo" })).toHaveTextContent(
      `${day}/${month}/${year}`,
    );
    expect(screen.getByText(/R\$\s*24,00/)).toBeInTheDocument();
    expect(screen.getByText(/R\$\s*45,00/)).toBeInTheDocument();
    expect(screen.getByText(/R\$\s*69,00/)).toBeInTheDocument();
    expect(screen.getByText(/R\$\s*75,90/)).toBeInTheDocument();
  });

  it("calls onCancel from the screen header", async () => {
    const user = userEvent.setup();
    const { onCancel } = renderReview();

    await user.click(screen.getByRole("button", { name: "Voltar" }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("creates a room when only self is selected and manual splitting waits for people", async () => {
    vi.mocked(requestClaimModes).mockResolvedValueOnce(["per_unit", "per_unit"]);
    const { onConfirm, onShare } = renderReview(makeResult(), vi.fn(), vi.fn(), {
      participants: [participants[0]],
    });
    await screen.findByText("Sugerimos como dividir cada item.");

    const createRoom = screen.getByRole("button", { name: "Criar sala de divisão" });
    expect(createRoom).toBeEnabled();
    expect(screen.getByRole("button", { name: "Dividir manualmente" })).toBeDisabled();
    expect(
      screen.getByText("Adicione pelo menos uma pessoa para dividir manualmente."),
    ).toBeInTheDocument();
    expect(screen.queryByText(blockedMessage)).not.toBeInTheDocument();

    fireEvent.click(createRoom);
    expect(onShare).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("blocks room creation while a selected account is present", () => {
    renderReview();

    const createRoom = screen.getByRole("button", { name: "Criar sala de divisão" });
    expect(createRoom).toBeDisabled();
    expect(createRoom).toHaveAccessibleDescription(blockedMessage);
    expect(screen.getByText(blockedMessage)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Gerenciar pessoas/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Dividir manualmente" })).toBeEnabled();
  });

  it("blocks room creation while a named guest is present", () => {
    renderReview(makeResult(), vi.fn(), vi.fn(), {
      participants: [participants[0], guest],
    });

    expect(screen.getByRole("button", { name: "Criar sala de divisão" })).toBeDisabled();
    expect(screen.getByText(blockedMessage)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Dividir manualmente" })).toBeEnabled();
  });

  it("opens a room for a group scan even with every member selected", async () => {
    vi.mocked(requestClaimModes).mockResolvedValueOnce(["per_unit", "per_unit"]);
    const { onConfirm, onShare } = renderReview(makeResult(), vi.fn(), vi.fn(), {
      inGroup: true,
    });
    await screen.findByText("Sugerimos como dividir cada item.");

    const createRoom = screen.getByRole("button", { name: "Criar sala de divisão" });
    expect(createRoom).toBeEnabled();
    expect(screen.queryByText(blockedMessage)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Dividir manualmente" })).toBeEnabled();

    fireEvent.click(createRoom);
    expect(onShare).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("shows the conversation caption when the room targets a DM", () => {
    renderReview(makeResult(), vi.fn(), vi.fn(), {
      inGroup: true,
      inConversation: true,
    });

    expect(
      screen.getByText("A conversa recebe um aviso e cada um escolhe o que consumiu."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("O grupo recebe um aviso e cada pessoa escolhe o que consumiu."),
    ).not.toBeInTheDocument();
  });

  it("re-enables room creation after the added people are removed", async () => {
    vi.mocked(requestClaimModes).mockResolvedValueOnce(["per_unit", "per_unit"]);
    const result = makeResult();
    const shared = {
      result,
      onConfirm: vi.fn(),
      onShare: vi.fn(),
      onCancel: vi.fn(),
      onManageParticipants: vi.fn(),
    };
    const { rerender } = render(<ScannedItemsReview {...shared} participants={participants} />);

    expect(screen.getByRole("button", { name: "Criar sala de divisão" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Dividir manualmente" })).toBeEnabled();

    await screen.findByText("Sugerimos como dividir cada item.");
    rerender(<ScannedItemsReview {...shared} participants={[participants[0]]} />);

    expect(screen.getByRole("button", { name: "Criar sala de divisão" })).toBeEnabled();
    expect(screen.queryByText(blockedMessage)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Adicionar pessoas/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Dividir manualmente" })).toBeDisabled();
  });

  it("disables both paths while the receipt is invalid", () => {
    const { onConfirm, onShare } = renderReview(
      makeResult({
        items: [{ description: "Cerveja", quantity: 3, unitPriceCents: 334, totalCents: 1000 }],
        totalCents: 1000,
      }),
      vi.fn(),
      vi.fn(),
      { participants: [participants[0]] },
    );

    expect(screen.getByRole("button", { name: "Criar sala de divisão" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Dividir manualmente" })).toBeDisabled();
    expect(onShare).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("prevents a second transition while a room is being created", () => {
    renderReview(makeResult(), vi.fn(), vi.fn(), {
      participants: [participants[0]],
      sharePending: true,
      shareError: "Não foi possível criar a sala. Tente novamente.",
    });

    expect(screen.getByRole("button", { name: "Criando sala…" })).toBeDisabled();

    expect(screen.getByRole("button", { name: "Dividir manualmente" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^Adicionar pessoas/ })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Não foi possível criar a sala. Tente novamente.",
    );
  });

  it("opens only one row panel at a time", async () => {
    const user = userEvent.setup();
    renderReview();

    await user.click(screen.getByRole("button", { name: "Editar Cerveja Brahma 600ml" }));
    expect(screen.getByLabelText("Nome de Cerveja Brahma 600ml")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Editar Picanha 400g" }));
    expect(screen.queryByLabelText("Nome de Cerveja Brahma 600ml")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Nome de Picanha 400g")).toBeInTheDocument();
  });

  it("shows the parsed quantity and per-unit price in the collapsed row", () => {
    renderReview(
      makeResult({
        items: [
          { description: "Cerveja", quantity: 2, unitPriceCents: 600, totalCents: 1200 },
          { description: "Picanha", quantity: 1, unitPriceCents: 4500, totalCents: 4500 },
        ],
        totalCents: 6270,
      }),
    );

    expect(screen.getByText(innermostText("2 × R$\u00a06,00"))).toBeInTheDocument();
    expect(screen.queryByText(innermostText("1 × R$\u00a045,00"))).not.toBeInTheDocument();
  });

  it("keeps the line total and reprices per unit when the quantity increases", async () => {
    vi.mocked(requestClaimModes).mockResolvedValueOnce(["per_unit", "per_unit"]);
    const user = userEvent.setup();
    const { onConfirm, onShare } = renderReview(
      makeResult({
        items: [
          { description: "Cerveja", quantity: 2, unitPriceCents: 600, totalCents: 1200 },
          { description: "Picanha", quantity: 1, unitPriceCents: 4500, totalCents: 4500 },
        ],
        totalCents: 6270,
      }),
      vi.fn(),
      vi.fn(),
      { participants: [participants[0]] },
    );
    await screen.findByText("Sugerimos como dividir cada item.");

    await user.click(screen.getByRole("button", { name: "Editar Cerveja" }));
    expect(screen.getByLabelText("Valor total de Cerveja")).toHaveValue("12,00");

    await user.click(screen.getByRole("button", { name: "Aumentar quantidade de Cerveja" }));

    expect(screen.getByLabelText("Valor total de Cerveja")).toHaveValue("12,00");
    fireEvent.click(screen.getByRole("button", { name: "Criar sala de divisão" }));
    expect(onShare).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();
    const [draft] = onShare.mock.calls[0] as [
      ScannedReceipt,
      string,
      readonly ClaimMode[],
    ];
    expect(draft.items[0]).toMatchObject({
      description: "Cerveja",
      quantity: 3000,
      unitPriceCents: 400,
      totalCents: 1200,
    });
    expect(draft.totalCents).toBe(6270);
  });

  it("disables decreasing the quantity at one unit", async () => {
    const user = userEvent.setup();
    renderReview();

    await user.click(screen.getByRole("button", { name: "Editar Picanha 400g" }));
    const decrease = screen.getByRole("button", { name: "Diminuir quantidade de Picanha 400g" });
    expect(decrease).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Aumentar quantidade de Picanha 400g" }));
    expect(decrease).toBeEnabled();
  });

  it("reconciles a rejected amount with the total when the quantity changes", async () => {
    vi.mocked(requestClaimModes).mockResolvedValueOnce(["per_unit", "per_unit"]);
    const user = userEvent.setup();
    const { onConfirm, onShare } = renderReview(
      makeResult({
        items: [
          { description: "Cerveja", quantity: 2, unitPriceCents: 500, totalCents: 1000 },
          { description: "Picanha", quantity: 1, unitPriceCents: 4500, totalCents: 4500 },
        ],
        totalCents: 6050,
      }),
      vi.fn(),
      vi.fn(),
      { participants: [participants[0]] },
    );
    await screen.findByText("Sugerimos como dividir cada item.");

    await user.click(screen.getByRole("button", { name: "Editar Cerveja" }));
    fireEvent.change(screen.getByLabelText("Valor total de Cerveja"), {
      target: { value: "10,05" },
    });

    expect(screen.getByText("Valor incompatível com a quantidade.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Criar sala de divisão" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Aumentar quantidade de Cerveja" }));

    expect(screen.queryByText("Valor incompatível com a quantidade.")).not.toBeInTheDocument();
    expect(screen.getByText(innermostText("3 × R$\u00a03,35"))).toBeInTheDocument();
    const createRoom = screen.getByRole("button", { name: "Criar sala de divisão" });
    expect(createRoom).toBeEnabled();

    fireEvent.click(createRoom);
    expect(onShare).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();
    const [draft] = onShare.mock.calls[0] as [
      ScannedReceipt,
      string,
      readonly ClaimMode[],
    ];
    expect(draft.items[0]).toMatchObject({
      description: "Cerveja",
      quantity: 3000,
      unitPriceCents: 335,
      totalCents: 1005,
    });
  });

  it("keeps fractional quantities editable in whole-unit steps", async () => {
    const user = userEvent.setup();
    renderReview(
      makeResult({
        items: [{ description: "Cerveja", quantity: 0.5, unitPriceCents: 600, totalCents: 300 }],
        totalCents: 330,
      }),
    );

    expect(screen.getByText(innermostText("0,5 × R$\u00a06,00"))).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Editar Cerveja" }));
    const decrease = screen.getByRole("button", { name: "Diminuir quantidade de Cerveja" });
    expect(decrease).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Aumentar quantidade de Cerveja" }));

    expect(screen.queryByText(innermostText("0,5 × R$\u00a06,00"))).not.toBeInTheDocument();
    expect(screen.getAllByText(innermostText("1,5 × R$\u00a02,00")).length).toBeGreaterThan(0);
    expect(decrease).toBeEnabled();
  });

  it("flags a quantity whose per-unit price cannot represent the total", async () => {
    const user = userEvent.setup();
    const { onConfirm, onShare } = renderReview(
      makeResult({
        items: [
          { description: "Cerveja", quantity: 2, unitPriceCents: 50, totalCents: 100 },
          { description: "Picanha", quantity: 1, unitPriceCents: 4500, totalCents: 4500 },
        ],
        totalCents: 5060,
      }),
    );

    await user.click(screen.getByRole("button", { name: "Editar Cerveja" }));
    await user.click(screen.getByRole("button", { name: "Aumentar quantidade de Cerveja" }));

    expect(screen.getByText("Valor incompatível com a quantidade.")).toBeInTheDocument();
    expect(screen.queryByText("cada")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Valor total de Cerveja")).toHaveValue("1,00");
    expect(screen.getByRole("button", { name: "Criar sala de divisão" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Dividir manualmente" })).toBeDisabled();
    expect(onShare).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("continues with details edited inside the row panel", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 8, 15, 12));
    try {
      const user = userEvent.setup();
      const { onConfirm } = renderReview();

      fireEvent.change(screen.getByLabelText("Nome do estabelecimento"), {
        target: { value: "Mercado" },
      });
      await user.click(screen.getByRole("button", { name: "Editar Cerveja Brahma 600ml" }));
      fireEvent.change(screen.getByLabelText("Nome de Cerveja Brahma 600ml"), {
        target: { value: "Cerveja" },
      });
      fireEvent.change(screen.getByLabelText("Valor total de Cerveja"), { target: { value: "30,00" } });
      await user.click(screen.getByRole("button", { name: "Pronto" }));
      await user.click(screen.getByRole("button", { name: "Data do recibo" }));
      await user.click(screen.getByRole("button", { name: "9 de setembro de 2026" }));
      await user.click(screen.getByRole("button", { name: "Dividir manualmente" }));

      expect(onConfirm).toHaveBeenCalledOnce();
      const [draft, occurredOn] = onConfirm.mock.calls[0] as [ScannedReceipt, string];
      expect(draft.merchant).toBe("Mercado");
      expect(draft.items[0]).toMatchObject({
        description: "Cerveja",
        totalCents: 3000,
        quantity: 2000,
      });
      expect(draft.totalCents).toBe(8250);
      expect(occurredOn).toBe("2026-09-09");
    } finally {
      vi.useRealTimers();
    }
  });

  it("blocks continue and names the broken row when a name is cleared", async () => {
    const user = userEvent.setup();
    renderReview();

    await user.click(screen.getByRole("button", { name: "Editar Cerveja Brahma 600ml" }));
    fireEvent.change(screen.getByLabelText("Nome de Cerveja Brahma 600ml"), {
      target: { value: "   " },
    });

    expect(screen.getByRole("button", { name: "Dividir manualmente" })).toBeDisabled();
    expect(screen.getByText("Informe o nome do item.")).toBeInTheDocument();
  });

  it("explains an unsatisfiable amount without opening a panel", () => {
    renderReview(
      makeResult({
        items: [{ description: "Cerveja", quantity: 3, unitPriceCents: 334, totalCents: 1000 }],
        totalCents: 1000,
      }),
    );

    expect(screen.getByText("Valor incompatível com a quantidade.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Dividir manualmente" })).toBeDisabled();
    expect(screen.queryByLabelText("Valor total de Cerveja")).not.toBeInTheDocument();
  });

  it("lets an unfixable row be removed so continue becomes reachable", async () => {
    const user = userEvent.setup();
    const { onConfirm } = renderReview(
      makeResult({
        items: [
          { description: "Cerveja", quantity: 3, unitPriceCents: 334, totalCents: 1000 },
          { description: "Picanha", quantity: 1, unitPriceCents: 4500, totalCents: 4500 },
        ],
        totalCents: 5500,
      }),
    );

    expect(screen.getByRole("button", { name: "Dividir manualmente" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Editar Cerveja" }));
    await user.click(screen.getByRole("button", { name: "Remover Cerveja" }));

    expect(screen.queryByText("Valor incompatível com a quantidade.")).not.toBeInTheDocument();
    const proceed = screen.getByRole("button", { name: "Dividir manualmente" });
    expect(proceed).toBeEnabled();

    await user.click(proceed);
    const [draft] = onConfirm.mock.calls[0] as [ScannedReceipt, string];
    expect(draft.items.map((item) => item.description)).toEqual(["Picanha"]);
  });

  it("shows the empty receipt state and disables continue", () => {
    renderReview(makeResult({ items: [], totalCents: 0 }));

    expect(
      screen.getByText("Nenhum item. Tente escanear novamente ou adicione manualmente."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Dividir manualmente" })).toBeDisabled();
  });

  it("shows a fee the receipt printed as an amount", () => {
    renderReview(makeResult({ serviceFeeBasisPoints: 0, fixedFeesCents: 1000, totalCents: 7900 }));

    // Without this line the user sees items summing to 69,00 against a
    // 79,00 total with nothing explaining the difference.
    expect(screen.getByText("Taxa impressa na nota")).toBeInTheDocument();
    expect(screen.getByText(/R\$\s*10,00/)).toBeInTheDocument();
  });

  it("surfaces the printed total when it disagrees with the item-derived total", () => {
    renderReview(makeResult({ totalCents: 7690 }));
    expect(screen.getByText(/Na nota o total impresso é/)).toBeInTheDocument();

    cleanup();

    renderReview(makeResult({ totalCents: 7590 }));
    expect(screen.queryByText(/Na nota o total impresso é/)).toBeNull();
  });

  it("keeps room creation disabled while the suggestion is pending even when every line is set", async () => {
    const user = userEvent.setup();
    renderReview(makeResult(), vi.fn(), vi.fn(), { participants: [participants[0]] });

    await user.click(
      within(screen.getByRole("radiogroup", { name: "Como dividir Cerveja Brahma 600ml" })).getByRole(
        "radio",
        { name: "Por unidade" },
      ),
    );

    expect(screen.getByRole("button", { name: "Criar sala de divisão" })).toBeDisabled();
  });

  it("passes the suggested modes to the room in item order", async () => {
    vi.mocked(requestClaimModes).mockResolvedValueOnce(["shared", "per_unit"]);
    const { onShare } = renderReview(makeResult({ items: twoMultiUnitLines }), vi.fn(), vi.fn(), {
      participants: [participants[0]],
    });
    await screen.findByText("Sugerimos como dividir cada item.");

    fireEvent.click(screen.getByRole("button", { name: "Criar sala de divisão" }));

    expect(onShare).toHaveBeenCalledOnce();
    const [, , splitModes] = onShare.mock.calls[0] as [
      ScannedReceipt,
      string,
      readonly ClaimMode[],
    ];
    expect(splitModes).toEqual(["shared", "per_unit"]);
  });

  it("enables room creation when a failed suggestion leaves every line set by hand", async () => {
    vi.mocked(requestClaimModes).mockRejectedValueOnce(new Error("timeout"));
    const user = userEvent.setup();
    const { onShare } = renderReview(makeResult(), vi.fn(), vi.fn(), {
      participants: [participants[0]],
    });
    await screen.findByText("Não consegui sugerir tipos de divisão, escolha manualmente por favor.");

    expect(screen.getByRole("button", { name: "Criar sala de divisão" })).toBeDisabled();
    await user.click(
      within(screen.getByRole("radiogroup", { name: "Como dividir Cerveja Brahma 600ml" })).getByRole(
        "radio",
        { name: "Por unidade" },
      ),
    );

    const createRoom = screen.getByRole("button", { name: "Criar sala de divisão" });
    expect(createRoom).toBeEnabled();
    fireEvent.click(createRoom);

    expect(onShare).toHaveBeenCalledOnce();
    const [, , splitModes] = onShare.mock.calls[0] as [
      ScannedReceipt,
      string,
      readonly ClaimMode[],
    ];
    expect(splitModes).toEqual(["per_unit", "shared"]);
  });

  it("asks whether to combine lines that match", () => {
    renderReview(makeResult({ items: matchingLines }));

    expect(screen.getByRole("heading", { name: "Combinar itens?" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Combinar" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Manter separado" })).toBeInTheDocument();
  });

  it("combines matching lines into one line that keeps the first line's mode", async () => {
    vi.mocked(requestClaimModes).mockResolvedValueOnce(["shared", "per_unit", "per_unit"]);
    const user = userEvent.setup();
    const { onShare } = renderReview(makeResult({ items: matchingLines }), vi.fn(), vi.fn(), {
      participants: [participants[0]],
    });
    await screen.findByText("Sugerimos como dividir cada item.");

    await user.click(screen.getByRole("button", { name: "Combinar" }));

    expect(screen.getByRole("button", { name: "2 pedidos combinados" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Criar sala de divisão" }));

    expect(onShare).toHaveBeenCalledOnce();
    const [draft, , splitModes] = onShare.mock.calls[0] as [
      ScannedReceipt,
      string,
      readonly ClaimMode[],
    ];
    expect(draft.items).toEqual([
      {
        description: "Cerveja Brahma 600ml",
        quantity: 5000,
        unitPriceCents: 1200,
        totalCents: 6000,
        icon: "beer",
      },
      {
        description: "Picanha 400g",
        quantity: 1000,
        unitPriceCents: 4500,
        totalCents: 4500,
        icon: "meat",
      },
    ]);
    expect(splitModes).toEqual(["shared", "shared"]);
  });

  it("offers the quiet combine action after the host keeps matching lines separate", async () => {
    const user = userEvent.setup();
    renderReview(makeResult({ items: matchingLines }));

    await user.click(screen.getByRole("button", { name: "Manter separado" }));

    expect(screen.queryByRole("heading", { name: "Combinar itens?" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Editar Cerveja Brahma 600ml" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Editar CERVEJA BRAHMA 600ML" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Combinar os 2 pedidos" }));

    expect(screen.getByRole("button", { name: "2 pedidos combinados" })).toBeInTheDocument();
  });

  it("moves focus to the combined line's disclosure after combining", async () => {
    const user = userEvent.setup();
    renderReview(makeResult({ items: matchingLines }));

    await user.click(screen.getByRole("button", { name: "Combinar" }));

    expect(screen.getByRole("button", { name: "2 pedidos combinados" })).toHaveFocus();
  });

  it("moves focus to the quiet combine action after keeping lines separate", async () => {
    const user = userEvent.setup();
    renderReview(makeResult({ items: matchingLines }));

    await user.click(screen.getByRole("button", { name: "Manter separado" }));

    expect(screen.getByRole("button", { name: "Combinar os 2 pedidos" })).toHaveFocus();
  });

  it("moves focus to the first restored line when separated", async () => {
    const user = userEvent.setup();
    renderReview(makeResult({ items: matchingLines }));

    await user.click(screen.getByRole("button", { name: "Combinar" }));
    await user.click(screen.getByRole("button", { name: "2 pedidos combinados" }));
    await user.click(screen.getByRole("button", { name: "Separar" }));

    expect(screen.getByRole("button", { name: "Editar Cerveja Brahma 600ml" })).toHaveFocus();
  });

  it("lists the original lines of a combined line in receipt order", async () => {
    const user = userEvent.setup();
    renderReview(
      makeResult({
        items: [
          { description: "Cerveja Brahma 600ml", quantity: 2, unitPriceCents: 1200, totalCents: 2400 },
          { description: "Água 500ml", quantity: 1, unitPriceCents: 1200, totalCents: 1200 },
          { description: "CERVEJA BRAHMA 600ML", quantity: 3, unitPriceCents: 1200, totalCents: 3600 },
        ],
      }),
    );

    await user.click(screen.getByRole("button", { name: "Combinar" }));
    await user.click(screen.getByRole("button", { name: "Editar Água 500ml" }));
    const description = screen.getByDisplayValue("Água 500ml");
    await user.clear(description);
    await user.type(description, "cerveja brahma 600ML");
    await user.click(screen.getByRole("button", { name: "Combinar os 3 pedidos" }));
    await user.click(screen.getByRole("button", { name: "3 pedidos combinados" }));

    const list = within(screen.getByRole("list", { name: "Pedidos na nota" }));
    const [first, second, third] = list.getAllByRole("listitem");
    expect(first).toHaveTextContent(/^Cerveja Brahma 600ml/);
    expect(second).toHaveTextContent(/^cerveja brahma 600ML/);
    expect(third).toHaveTextContent(/^CERVEJA BRAHMA 600ML/);
  });

  it("restores the original lines in their order, each with the combined line's mode, when separated", async () => {
    vi.mocked(requestClaimModes).mockResolvedValueOnce(["shared", "per_unit", "per_unit"]);
    const user = userEvent.setup();
    const { onShare } = renderReview(makeResult({ items: matchingLines }), vi.fn(), vi.fn(), {
      participants: [participants[0]],
    });
    await screen.findByText("Sugerimos como dividir cada item.");

    await user.click(screen.getByRole("button", { name: "Combinar" }));
    await user.click(screen.getByRole("button", { name: "2 pedidos combinados" }));

    expect(
      within(screen.getByRole("list", { name: "Pedidos na nota" })).getAllByRole("listitem"),
    ).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Separar" }));
    fireEvent.click(screen.getByRole("button", { name: "Criar sala de divisão" }));

    expect(onShare).toHaveBeenCalledOnce();
    const [draft, , splitModes] = onShare.mock.calls[0] as [
      ScannedReceipt,
      string,
      readonly ClaimMode[],
    ];
    expect(draft.items).toEqual([
      {
        description: "Cerveja Brahma 600ml",
        quantity: 2000,
        unitPriceCents: 1200,
        totalCents: 2400,
        icon: "beer",
      },
      {
        description: "Picanha 400g",
        quantity: 1000,
        unitPriceCents: 4500,
        totalCents: 4500,
        icon: "meat",
      },
      {
        description: "CERVEJA BRAHMA 600ML",
        quantity: 3000,
        unitPriceCents: 1200,
        totalCents: 3600,
        icon: "beer",
      },
    ]);
    expect(splitModes).toEqual(["shared", "shared", "shared"]);
  });

  it("keeps a mode set by hand on a combined line for both lines that Separar restores", async () => {
    vi.mocked(requestClaimModes).mockRejectedValueOnce(new Error("timeout"));
    const user = userEvent.setup();
    const { onShare } = renderReview(makeResult({ items: matchingLines }), vi.fn(), vi.fn(), {
      participants: [participants[0]],
    });
    await screen.findByText("Não consegui sugerir tipos de divisão, escolha manualmente por favor.");

    await user.click(screen.getByRole("button", { name: "Combinar" }));
    await user.click(
      within(screen.getByRole("radiogroup", { name: "Como dividir Cerveja Brahma 600ml" })).getByRole(
        "radio",
        { name: "Por unidade" },
      ),
    );
    await user.click(screen.getByRole("button", { name: "2 pedidos combinados" }));
    await user.click(screen.getByRole("button", { name: "Separar" }));

    expect(
      within(screen.getByRole("radiogroup", { name: "Como dividir Cerveja Brahma 600ml" })).getByRole(
        "radio",
        { name: "Por unidade" },
      ),
    ).toBeChecked();
    expect(
      within(screen.getByRole("radiogroup", { name: "Como dividir CERVEJA BRAHMA 600ML" })).getByRole(
        "radio",
        { name: "Por unidade" },
      ),
    ).toBeChecked();

    const createRoom = screen.getByRole("button", { name: "Criar sala de divisão" });
    expect(createRoom).toBeEnabled();
    fireEvent.click(createRoom);

    expect(onShare).toHaveBeenCalledOnce();
    const [, , splitModes] = onShare.mock.calls[0] as [
      ScannedReceipt,
      string,
      readonly ClaimMode[],
    ];
    expect(splitModes).toEqual(["per_unit", "shared", "per_unit"]);
  });

  it("does not offer to combine lines whose unit prices differ", () => {
    renderReview(
      makeResult({
        items: [
          {
            description: "Cerveja Brahma 600ml",
            quantity: 2,
            unitPriceCents: 1200,
            totalCents: 2400,
            icon: "beer",
          },
          {
            description: "CERVEJA BRAHMA 600ML",
            quantity: 3,
            unitPriceCents: 1300,
            totalCents: 3900,
            icon: "beer",
          },
        ],
      }),
    );

    expect(screen.getByRole("button", { name: "Editar CERVEJA BRAHMA 600ML" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Combinar itens?" })).not.toBeInTheDocument();
  });

  it("shows the explained block for the first matching pair only, and the quiet action for later pairs", async () => {
    const user = userEvent.setup();
    renderReview(makeResult({ items: twoPairLines }));

    expect(screen.getByRole("heading", { name: "Combinar itens?" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Combinar os 2 pedidos" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Manter separado" }));

    expect(screen.queryByRole("heading", { name: "Combinar itens?" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Combinar os 2 pedidos" })).toHaveLength(2);
  });

  it("shows only the quiet action for the other pair after the host combines the first pair", async () => {
    const user = userEvent.setup();
    renderReview(makeResult({ items: twoPairLines }));

    await user.click(screen.getByRole("button", { name: "Combinar" }));

    expect(screen.queryByRole("heading", { name: "Combinar itens?" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Combinar os 2 pedidos" })).toBeInTheDocument();
  });

  it("offers the quiet combine action on the plain line a combined line now matches", async () => {
    vi.mocked(requestClaimModes).mockResolvedValueOnce(["shared", "per_unit", "per_unit"]);
    const user = userEvent.setup();
    renderReview(
      makeResult({
        items: [
          {
            description: "Água 500ml",
            quantity: 1,
            unitPriceCents: 1200,
            totalCents: 1200,
          },
          {
            description: "Cerveja Brahma 600ml",
            quantity: 2,
            unitPriceCents: 1200,
            totalCents: 2400,
            icon: "beer",
          },
          {
            description: "CERVEJA BRAHMA 600ML",
            quantity: 3,
            unitPriceCents: 1200,
            totalCents: 3600,
            icon: "beer",
          },
        ],
      }),
      vi.fn(),
      vi.fn(),
      { participants: [participants[0]] },
    );
    await screen.findByText("Sugerimos como dividir cada item.");

    await user.click(screen.getByRole("button", { name: "Combinar" }));
    await user.click(screen.getByRole("button", { name: "Editar Água 500ml" }));
    const nameInput = screen.getByDisplayValue("Água 500ml");
    await user.clear(nameInput);
    await user.type(nameInput, "Cerveja Brahma 600ml");

    const quietAction = screen.getByRole("button", { name: "Combinar os 3 pedidos" });
    const combinedToggle = screen.getByRole("button", { name: "2 pedidos combinados" });
    expect(quietAction.compareDocumentPosition(combinedToggle)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    await user.click(quietAction);
    await user.click(screen.getByRole("button", { name: "3 pedidos combinados" }));

    expect(
      within(screen.getByRole("list", { name: "Pedidos na nota" })).getAllByRole("listitem"),
    ).toHaveLength(3);
  });

  it("offers no combine action for a group whose lines are all combined", async () => {
    const user = userEvent.setup();
    renderReview(
      makeResult({
        items: [
          {
            description: "Cerveja Brahma 600ml",
            quantity: 2,
            unitPriceCents: 1200,
            totalCents: 2400,
            icon: "beer",
          },
          {
            description: "CERVEJA BRAHMA 600ML",
            quantity: 3,
            unitPriceCents: 1200,
            totalCents: 3600,
            icon: "beer",
          },
          {
            description: "Água 500ml",
            quantity: 1,
            unitPriceCents: 1200,
            totalCents: 1200,
          },
          {
            description: "ÁGUA 500ML",
            quantity: 2,
            unitPriceCents: 1200,
            totalCents: 2400,
          },
        ],
      }),
    );

    await user.click(screen.getByRole("button", { name: "Combinar" }));
    await user.click(screen.getByRole("button", { name: "Combinar os 2 pedidos" }));
    await user.click(screen.getByRole("button", { name: "Editar Água 500ml" }));
    const nameInput = screen.getByDisplayValue("Água 500ml");
    await user.clear(nameInput);
    await user.type(nameInput, "Cerveja Brahma 600ml");

    expect(screen.getAllByRole("button", { name: "2 pedidos combinados" })).toHaveLength(2);
    expect(
      screen.queryByRole("button", { name: /^Combinar os \d+ pedidos$/ }),
    ).not.toBeInTheDocument();
  });

  it("drops a combined line's items and modes when the line is removed", async () => {
    vi.mocked(requestClaimModes).mockResolvedValueOnce(["shared", "per_unit", "per_unit"]);
    const user = userEvent.setup();
    const { onShare } = renderReview(makeResult({
      items: matchingLines.map((line) =>
        line.icon === "meat" ? { ...line, quantity: 2, totalCents: 9000 } : line,
      ),
    }), vi.fn(), vi.fn(), {
      participants: [participants[0]],
    });
    await screen.findByText("Sugerimos como dividir cada item.");

    await user.click(screen.getByRole("button", { name: "Combinar" }));
    await user.click(screen.getByRole("button", { name: "Editar Cerveja Brahma 600ml" }));
    await user.click(screen.getByRole("button", { name: "Remover Cerveja Brahma 600ml" }));

    fireEvent.click(screen.getByRole("button", { name: "Criar sala de divisão" }));

    expect(onShare).toHaveBeenCalledOnce();
    const [draft, , splitModes] = onShare.mock.calls[0] as [
      ScannedReceipt,
      string,
      readonly ClaimMode[],
    ];
    expect(draft.items.map((item) => item.description)).toEqual(["Picanha 400g"]);
    expect(splitModes).toEqual(["per_unit"]);
  });

  it("drops a removed line's mode before the room is created", async () => {
    vi.mocked(requestClaimModes).mockResolvedValueOnce(["shared", "per_unit"]);
    const user = userEvent.setup();
    const { onShare } = renderReview(makeResult({ items: twoMultiUnitLines }), vi.fn(), vi.fn(), {
      participants: [participants[0]],
    });
    await screen.findByText("Sugerimos como dividir cada item.");

    await user.click(screen.getByRole("button", { name: "Editar Cerveja Brahma 600ml" }));
    await user.click(screen.getByRole("button", { name: "Remover Cerveja Brahma 600ml" }));

    fireEvent.click(screen.getByRole("button", { name: "Criar sala de divisão" }));

    expect(onShare).toHaveBeenCalledOnce();
    const [draft, , splitModes] = onShare.mock.calls[0] as [
      ScannedReceipt,
      string,
      readonly ClaimMode[],
    ];
    expect(draft.items.map((item) => item.description)).toEqual(["Picanha 400g"]);
    expect(splitModes).toEqual(["per_unit"]);
  });

  it("asks how to divide only lines with several units", () => {
    renderReview();

    expect(screen.getByRole("radiogroup", { name: "Como dividir Cerveja Brahma 600ml" })).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: "Como dividir Picanha 400g" })).not.toBeInTheDocument();
    expect(screen.getByText(/Itens com mais de uma unidade/)).toBeInTheDocument();
  });

  it("creates the room without waiting when every line has one unit", () => {
    const { onShare } = renderReview(
      makeResult({
        items: [
          { description: "Picanha 400g", quantity: 1, unitPriceCents: 4500, totalCents: 4500 },
          { description: "Água 500ml", quantity: 1, unitPriceCents: 600, totalCents: 600 },
        ],
        totalCents: 5610,
      }),
      vi.fn(),
      vi.fn(),
      { participants: [participants[0]] },
    );

    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    expect(screen.queryByText(/Itens com mais de uma unidade/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Criar sala de divisão" }));

    expect(onShare).toHaveBeenCalledOnce();
    const [, , splitModes] = onShare.mock.calls[0] as [ScannedReceipt, string, readonly ClaimMode[]];
    expect(splitModes).toEqual(["shared", "shared"]);
  });
});
