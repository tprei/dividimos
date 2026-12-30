import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { describe, expect, it, vi, type Mock } from "vitest";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import { ScannedItemsReview } from "./scanned-items-review";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ back: vi.fn() }),
}));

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
  printedSubtotalCents: 6900,
  adjustments: [{ label: "Serviço 10%", kind: "service_fee", amountCents: 690, percentBasisPoints: 1_000 }],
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
    splitMode: "shared",
  },
  {
    description: "Picanha 400g",
    quantity: 1,
    unitPriceCents: 4500,
    totalCents: 4500,
    icon: "meat",
    splitMode: "per_unit",
  },
  {
    description: "CERVEJA BRAHMA 600ML",
    quantity: 3,
    unitPriceCents: 1200,
    totalCents: 3600,
    icon: "beer",
    splitMode: "per_unit",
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
  element?.textContent === text && !Array.from(element.children).some((child) => child.textContent === text);

function renderReview(
  result: ScannedReceipt = makeResult(),
  onConfirm = vi.fn(),
  onCancel = vi.fn(),
  overrides: {
    sharePending?: boolean;
    shareError?: string | null;
  } = {},
) {
  const onShare = vi.fn();
  render(
    <ScannedItemsReview
      result={result}
      onConfirm={onConfirm}
      onShare={onShare}
      onCancel={onCancel}
      sharePending={overrides.sharePending}
      shareError={overrides.shareError}
    />,
  );
  return { onConfirm, onCancel, onShare };
}

describe("ScannedItemsReview", () => {
  it("renders the receipt draft and fee-inclusive total", () => {
    renderReview();

    expect(screen.getByRole("heading", { name: "Recibo" })).toBeInTheDocument();
    expect(screen.getByLabelText("Nome do estabelecimento")).toHaveValue("Bar do Zé");
    expect(screen.getByRole("button", { name: "Data do recibo" })).toHaveTextContent("Hoje");
    expect(screen.getByText(/R\$\s*24,00/)).toBeInTheDocument();
    expect(screen.getByText(/R\$\s*45,00/)).toBeInTheDocument();
    expect(screen.getByText(/R\$\s*69,00/)).toBeInTheDocument();
    expect(screen.getByText(/R\$\s*75,90/)).toBeInTheDocument();
  });

  it("asks before going back throws the receipt away", async () => {
    const user = userEvent.setup();
    const { onCancel } = renderReview();

    await user.click(screen.getByRole("button", { name: "Voltar" }));
    const question = await screen.findByRole("alertdialog", { name: "Descartar esta nota?" });
    expect(onCancel).not.toHaveBeenCalled();
    await user.click(within(question).getByRole("button", { name: "Descartar" }));

    await waitFor(() => expect(onCancel).toHaveBeenCalledOnce());
  });

  it("creates a room or divides by hand without asking for people first", () => {
    const { onConfirm, onShare } = renderReview();

    fireEvent.click(screen.getByRole("button", { name: "Criar sala de divisão" }));
    expect(onShare).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Dividir manualmente" }));
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it("opens the first item that needs a fix instead of going on", async () => {
    const user = userEvent.setup();
    const { onConfirm, onShare } = renderReview(
      makeResult({
        items: [
          { description: "Picanha", quantity: 1, unitPriceCents: 4500, totalCents: 4500 },
          { description: "Cerveja", quantity: 3, unitPriceCents: 334, totalCents: 1000 },
        ],
        totalCents: 5500,
      }),
    );

    await user.click(screen.getByRole("button", { name: "Dividir manualmente" }));

    const amount = screen.getByLabelText("Valor total de Cerveja");
    expect(amount).toHaveFocus();
    expect(amount).toHaveAccessibleDescription("Valor incompatível com a quantidade.");
    await user.click(screen.getByRole("button", { name: "Criar sala de divisão" }));
    expect(onShare).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("asks for a service fee it can use before going on", async () => {
    const user = userEvent.setup();
    const { onConfirm } = renderReview();
    const fee = screen.getByRole("textbox", { name: "Taxa de serviço (%)" });

    await user.clear(fee);
    await user.type(fee, "120");
    await user.click(screen.getByRole("button", { name: "Dividir manualmente" }));

    expect(onConfirm).not.toHaveBeenCalled();
    expect(fee).toHaveFocus();
    expect(fee).toHaveAccessibleDescription("Use um número de 0 a 100.");

    await user.clear(fee);
    await user.click(screen.getByRole("button", { name: "Dividir manualmente" }));
    expect((onConfirm.mock.calls[0] as [ScannedReceipt])[0].totalCents).toBe(6900);
  });

  it("prevents a second transition while a room is being created", () => {
    renderReview(makeResult(), vi.fn(), vi.fn(), { sharePending: true });

    expect(screen.getByRole("button", { name: "Criando sala…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Dividir manualmente" })).toBeDisabled();
  });

  it("explains why the room was not created and lets the person try again", () => {
    renderReview(makeResult(), vi.fn(), vi.fn(), {
      shareError: "Não foi possível criar a sala. Tente novamente.",
    });

    expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível criar a sala. Tente novamente.");
    expect(screen.getByRole("button", { name: "Criar sala de divisão" })).toBeEnabled();
  });

  it("creates the room right after the scan with no further request", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { onShare } = renderReview(makeResult({ items: twoMultiUnitLines }));

    fireEvent.click(screen.getByRole("button", { name: "Criar sala de divisão" }));

    expect(onShare).toHaveBeenCalledOnce();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("adds a typed item to the total and to the bill", async () => {
    const user = userEvent.setup();
    const { onConfirm } = renderReview();

    await user.click(screen.getByRole("button", { name: "Adicionar item" }));
    expect(screen.getByLabelText("Nome de item")).toHaveFocus();
    await user.keyboard("Couvert{Enter}");
    expect(screen.getByLabelText("Valor total de Couvert")).toHaveFocus();
    await user.keyboard("15{Enter}");

    expect(screen.getByRole("button", { name: "Editar Couvert" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Dividir manualmente" }));
    const [receipt] = onConfirm.mock.calls[0] as [ScannedReceipt];
    expect(receipt.items[2]).toMatchObject({ description: "Couvert", quantity: 1000, totalCents: 1500 });
    expect(receipt.totalCents).toBe(9240);
  });

  it("drops a new item left blank", async () => {
    const user = userEvent.setup();
    const { onConfirm } = renderReview();

    await user.click(screen.getByRole("button", { name: "Adicionar item" }));
    expect(screen.queryByText("Informe o nome do item.")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Pronto" }));

    expect(screen.getByRole("button", { name: "Adicionar item" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Dividir manualmente" }));
    expect((onConfirm.mock.calls[0] as [ScannedReceipt])[0].items).toHaveLength(2);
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
    const user = userEvent.setup();
    const { onConfirm, onShare } = renderReview(
      makeResult({
        items: [
          { description: "Cerveja", quantity: 2, unitPriceCents: 600, totalCents: 1200 },
          { description: "Picanha", quantity: 1, unitPriceCents: 4500, totalCents: 4500 },
        ],
        totalCents: 6270,
      }),
    );

    await user.click(screen.getByRole("button", { name: "Editar Cerveja" }));
    expect(screen.getByLabelText("Valor total de Cerveja")).toHaveValue("12,00");

    await user.click(screen.getByRole("button", { name: "Aumentar quantidade de Cerveja" }));

    expect(screen.getByLabelText("Valor total de Cerveja")).toHaveValue("12,00");
    fireEvent.click(screen.getByRole("button", { name: "Criar sala de divisão" }));
    expect(onShare).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();
    const [draft] = onShare.mock.calls[0] as [ScannedReceipt, string];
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
    const user = userEvent.setup();
    const { onConfirm, onShare } = renderReview(
      makeResult({
        items: [
          { description: "Cerveja", quantity: 2, unitPriceCents: 500, totalCents: 1000 },
          { description: "Picanha", quantity: 1, unitPriceCents: 4500, totalCents: 4500 },
        ],
        totalCents: 6050,
      }),
    );

    await user.click(screen.getByRole("button", { name: "Editar Cerveja" }));
    fireEvent.change(screen.getByLabelText("Valor total de Cerveja"), {
      target: { value: "10,05" },
    });

    expect(screen.getByText("Valor incompatível com a quantidade.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Criar sala de divisão" }));
    expect(onShare).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Aumentar quantidade de Cerveja" }));

    expect(screen.queryByText("Valor incompatível com a quantidade.")).not.toBeInTheDocument();
    expect(screen.getByText(innermostText("3 × R$\u00a03,35"))).toBeInTheDocument();
    const createRoom = screen.getByRole("button", { name: "Criar sala de divisão" });
    expect(createRoom).toBeEnabled();

    fireEvent.click(createRoom);
    expect(onShare).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();
    const [draft] = onShare.mock.calls[0] as [ScannedReceipt, string];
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
    await user.click(screen.getByRole("button", { name: "Criar sala de divisão" }));
    await user.click(screen.getByRole("button", { name: "Dividir manualmente" }));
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

  it("asks for the name of a row left without one", async () => {
    const user = userEvent.setup();
    const { onConfirm } = renderReview();

    await user.click(screen.getByRole("button", { name: "Editar Cerveja Brahma 600ml" }));
    fireEvent.change(screen.getByLabelText("Nome de Cerveja Brahma 600ml"), {
      target: { value: "   " },
    });

    await user.click(screen.getByRole("button", { name: "Dividir manualmente" }));

    expect(onConfirm).not.toHaveBeenCalled();
    const name = screen.getByLabelText("Nome de item");
    expect(name).toHaveFocus();
    expect(name).toHaveAccessibleDescription("Informe o nome do item.");
  });

  it("explains an unsatisfiable amount without opening a panel", () => {
    renderReview(
      makeResult({
        items: [{ description: "Cerveja", quantity: 3, unitPriceCents: 334, totalCents: 1000 }],
        totalCents: 1000,
      }),
    );

    expect(screen.getByText("Valor incompatível com a quantidade.")).toBeInTheDocument();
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

    await user.click(screen.getByRole("button", { name: "Editar Cerveja" }));
    await user.click(screen.getByRole("button", { name: "Remover Cerveja" }));

    expect(screen.queryByText("Valor incompatível com a quantidade.")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Dividir manualmente" }));
    const [draft] = onConfirm.mock.calls[0] as [ScannedReceipt, string];
    expect(draft.items.map((item) => item.description)).toEqual(["Picanha"]);
  });

  it("starts a new item when none is left to divide", async () => {
    const user = userEvent.setup();
    const { onConfirm } = renderReview(makeResult({ items: [], totalCents: 0 }));

    await user.click(screen.getByRole("button", { name: "Dividir manualmente" }));

    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Nome de item")).toHaveFocus();
  });

  describe("fees, discounts and the printed total", () => {
    const dish = (description: string, totalCents: number) => ({
      description,
      quantity: 1,
      unitPriceCents: totalCents,
      totalCents,
    });
    const dishes = [dish("Strogonoff", 4500), dish("Feijoada", 4500), dish("Parmegiana", 3999), dish("Filé", 4999)];
    const voucher = { label: "Cupom ALMOÇO25", kind: "discount" as const, amountCents: 2500, percentBasisPoints: 0 };
    const serviceInReais = {
      label: "Service fee",
      kind: "service_fee" as const,
      amountCents: 199,
      percentBasisPoints: 0,
    };
    const hiddenDish: Partial<ScannedReceipt> = {
      items: [dish("Caldinho", 2990), dish("Baião de dois", 4290)],
      printedSubtotalCents: 10480,
      adjustments: [
        { label: "Taxa de entrega", kind: "delivery_fee", amountCents: 500, percentBasisPoints: 0 },
        { label: "Cupom", kind: "discount", amountCents: 1200, percentBasisPoints: 0 },
      ],
      totalCents: 9780,
    };
    const amountOf = (name: string | RegExp) => screen.getByRole("textbox", { name });
    const difference = (name: RegExp) => screen.queryByRole("region", { name });
    const choices = (name: RegExp) =>
      within(screen.getByRole("region", { name }))
        .getAllByRole("button")
        .map((button) => button.textContent);
    const confirmed = async (user: UserEvent, onConfirm: Mock) => {
      await user.click(screen.getByRole("button", { name: "Dividir manualmente" }));
      return (onConfirm.mock.calls[0] as [ScannedReceipt])[0];
    };

    it("shows each printed line by its name and adds up to the printed total", async () => {
      const user = userEvent.setup();
      const { onConfirm } = renderReview(
        makeResult({
          items: dishes,
          printedSubtotalCents: 17998,
          adjustments: [voucher, serviceInReais],
          totalCents: 15697,
        }),
      );

      expect(amountOf("Cupom ALMOÇO25 (valor descontado em R$)")).toHaveValue("25,00");
      expect(amountOf("Service fee (valor em R$)")).toHaveValue("1,99");
      expect(screen.queryByRole("textbox", { name: "Taxa de serviço (%)" })).not.toBeInTheDocument();
      expect(screen.getByText(/^R\$\s156,97$/)).toBeInTheDocument();
      expect(screen.queryByRole("region")).not.toBeInTheDocument();
      expect(await confirmed(user, onConfirm)).toMatchObject({
        adjustments: [voucher, serviceInReais],
        totalCents: 15697,
      });
    });

    it("changes and removes a printed line", async () => {
      const user = userEvent.setup();
      const { onConfirm } = renderReview(
        makeResult({ items: dishes, adjustments: [voucher, serviceInReais], totalCents: 15697 }),
      );

      await user.clear(amountOf(/Cupom ALMOÇO25/));
      await user.type(amountOf(/Cupom ALMOÇO25/), "20,00");
      await user.click(screen.getByRole("button", { name: "Remover Service fee" }));

      expect(screen.getByRole("button", { name: "Adicionar taxa" })).toHaveFocus();
      expect(difference(/^Sobram R\$\s3,01 em relação à nota$/)).toBeInTheDocument();
      expect(await confirmed(user, onConfirm)).toMatchObject({
        adjustments: [{ ...voucher, amountCents: 2000 }],
        totalCents: 15998,
      });
    });

    it("suggests the missing item first and opens it with the difference filled in", async () => {
      const user = userEvent.setup();
      const { onConfirm } = renderReview(makeResult(hiddenDish));

      expect(choices(/^Faltam R\$\s32,00 para bater com a nota$/)).toEqual(["Faltou um item", "Faltou uma taxa"]);
      await user.click(screen.getByRole("button", { name: "Faltou um item" }));

      expect(screen.getByLabelText("Nome de item")).toHaveFocus();
      await user.keyboard("Carne de sol{Enter}");
      expect(screen.getByText("O total bate com a nota", { ignore: "[role=status]" })).toBeInTheDocument();
      expect(await confirmed(user, onConfirm)).toMatchObject({
        items: [{ totalCents: 2990 }, { totalCents: 4290 }, { description: "Carne de sol", totalCents: 3200 }],
        totalCents: 9780,
      });
    });

    it("goes on without charging anyone for a difference nobody explained", async () => {
      const user = userEvent.setup();
      const { onConfirm } = renderReview(makeResult(hiddenDish));

      expect(await confirmed(user, onConfirm)).toMatchObject({
        items: [{ totalCents: 2990 }, { totalCents: 4290 }],
        adjustments: hiddenDish.adjustments,
        totalCents: 6580,
      });
    });

    it("explains a difference made of two lines one at a time", async () => {
      const user = userEvent.setup();
      const { onConfirm } = renderReview(
        makeResult({ items: dishes, printedSubtotalCents: 0, adjustments: [], totalCents: 15697 }),
      );

      expect(choices(/^Sobram R\$\s23,01 em relação à nota$/)).toEqual(["Faltou um desconto", "Corrigir um item"]);
      await user.click(screen.getByRole("button", { name: "Faltou um desconto" }));
      const discount = amountOf("Desconto (valor descontado em R$)");
      expect(discount).toHaveFocus();
      expect(discount).toHaveValue("23,01");
      await user.clear(discount);
      await user.type(discount, "25,00");

      expect(difference(/^Faltam R\$\s1,99 para bater com a nota$/)).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Faltou uma taxa" }));

      expect(amountOf("Taxa (valor em R$)")).toHaveValue("1,99");
      expect(screen.queryByRole("region")).not.toBeInTheDocument();
      expect(await confirmed(user, onConfirm)).toMatchObject({
        adjustments: [
          { kind: "discount", amountCents: 2500 },
          { kind: "other_fee", amountCents: 199 },
        ],
        totalCents: 15697,
      });
    });

    it("points at the items when one of them was read too high", async () => {
      const user = userEvent.setup();
      renderReview(makeResult({ items: dishes, adjustments: [], printedSubtotalCents: 17498, totalCents: 17498 }));

      expect(choices(/^Sobram R\$\s5,00 em relação à nota$/)).toEqual(["Corrigir um item", "Faltou um desconto"]);
      await user.click(screen.getByRole("button", { name: "Corrigir um item" }));

      expect(screen.getByRole("button", { name: "Editar Strogonoff" })).toHaveFocus();
      expect(screen.getByText("Toque no item errado para corrigir.")).toBeInTheDocument();
    });

    it.each([
      ["1,01", "O desconto não pode passar do subtotal."],
      ["1,00", "Com esse desconto não sobra nada para dividir."],
    ])("does not go on with a discount of %s on an item of R$ 1,00", async (typed, message) => {
      const user = userEvent.setup();
      const { onConfirm } = renderReview(makeResult({ items: [dish("Água", 100)], adjustments: [], totalCents: 0 }));

      await user.click(screen.getByRole("button", { name: "Adicionar desconto" }));
      await user.keyboard(typed);
      expect(screen.getByRole("alert")).toHaveTextContent(message);
      await user.click(screen.getByRole("button", { name: "Dividir manualmente" }));

      expect(onConfirm).not.toHaveBeenCalled();
      expect(amountOf(/^Desconto/)).toHaveFocus();
      expect(amountOf(/^Desconto/)).toHaveAccessibleDescription(message);
    });

    it("asks for the amount of an added line only when the person tries to go on", async () => {
      const user = userEvent.setup();
      const { onConfirm } = renderReview(makeResult({ items: dishes, adjustments: [], totalCents: 0 }));

      await user.click(screen.getByRole("button", { name: "Adicionar taxa" }));
      const fee = amountOf("Taxa (valor em R$)");
      expect(fee).toHaveFocus();
      expect(fee).not.toBeInvalid();
      await user.click(screen.getByRole("button", { name: "Dividir manualmente" }));

      expect(onConfirm).not.toHaveBeenCalled();
      expect(fee).toHaveFocus();
      expect(fee).toHaveAccessibleDescription("Informe um valor maior que zero.");
      await user.click(screen.getByRole("button", { name: "Adicionar desconto" }));
      expect(amountOf(/^Desconto/)).not.toBeInvalid();
    });

    it("counts an amount whose cents are still being typed", async () => {
      const user = userEvent.setup();
      renderReview(makeResult({ items: dishes, adjustments: [], totalCents: 0 }));

      await user.click(screen.getByRole("button", { name: "Adicionar desconto" }));
      await user.keyboard("25,");

      expect(screen.getByText(/^R\$\s154,98$/)).toBeInTheDocument();
      expect(amountOf(/^Desconto/)).not.toBeInvalid();
    });
  });

  it("asks whether to combine lines that match", () => {
    renderReview(makeResult({ items: matchingLines }));

    expect(screen.getByRole("heading", { name: "Combinar itens?" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Combinar" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Manter separado" })).toBeInTheDocument();
  });

  it("combines matching lines into one line with their summed quantity and total", async () => {
    const user = userEvent.setup();
    const { onShare } = renderReview(makeResult({ items: matchingLines }));

    await user.click(screen.getByRole("button", { name: "Combinar" }));

    expect(screen.getByRole("button", { name: "2 pedidos combinados" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Criar sala de divisão" }));

    expect(onShare).toHaveBeenCalledOnce();
    const [draft] = onShare.mock.calls[0] as [ScannedReceipt, string];
    expect(draft.items).toMatchObject([
      { description: "Cerveja Brahma 600ml", quantity: 5000, unitPriceCents: 1200, totalCents: 6000, icon: "beer" },
      { description: "Picanha 400g", quantity: 1000, unitPriceCents: 4500, totalCents: 4500, icon: "meat" },
    ]);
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

  it("restores the original lines in their order when separated", async () => {
    const user = userEvent.setup();
    const { onShare } = renderReview(makeResult({ items: matchingLines }));

    await user.click(screen.getByRole("button", { name: "Combinar" }));
    await user.click(screen.getByRole("button", { name: "2 pedidos combinados" }));

    expect(within(screen.getByRole("list", { name: "Pedidos na nota" })).getAllByRole("listitem")).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Separar" }));
    fireEvent.click(screen.getByRole("button", { name: "Criar sala de divisão" }));

    expect(onShare).toHaveBeenCalledOnce();
    const [draft] = onShare.mock.calls[0] as [ScannedReceipt, string];
    expect(draft.items).toMatchObject([
      { description: "Cerveja Brahma 600ml", quantity: 2000, unitPriceCents: 1200, totalCents: 2400, icon: "beer" },
      { description: "Picanha 400g", quantity: 1000, unitPriceCents: 4500, totalCents: 4500, icon: "meat" },
      { description: "CERVEJA BRAHMA 600ML", quantity: 3000, unitPriceCents: 1200, totalCents: 3600, icon: "beer" },
    ]);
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
    );

    await user.click(screen.getByRole("button", { name: "Combinar" }));
    await user.click(screen.getByRole("button", { name: "Editar Água 500ml" }));
    const nameInput = screen.getByDisplayValue("Água 500ml");
    await user.clear(nameInput);
    await user.type(nameInput, "Cerveja Brahma 600ml");

    const quietAction = screen.getByRole("button", { name: "Combinar os 3 pedidos" });
    const combinedToggle = screen.getByRole("button", { name: "2 pedidos combinados" });
    expect(quietAction.compareDocumentPosition(combinedToggle)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await user.click(quietAction);
    await user.click(screen.getByRole("button", { name: "3 pedidos combinados" }));

    expect(within(screen.getByRole("list", { name: "Pedidos na nota" })).getAllByRole("listitem")).toHaveLength(3);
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
    expect(screen.queryByRole("button", { name: /^Combinar os \d+ pedidos$/ })).not.toBeInTheDocument();
  });

  it("drops a combined line's items when the line is removed", async () => {
    const user = userEvent.setup();
    const { onShare } = renderReview(makeResult({ items: matchingLines }));

    await user.click(screen.getByRole("button", { name: "Combinar" }));
    await user.click(screen.getByRole("button", { name: "Editar Cerveja Brahma 600ml" }));
    await user.click(screen.getByRole("button", { name: "Remover Cerveja Brahma 600ml" }));

    fireEvent.click(screen.getByRole("button", { name: "Criar sala de divisão" }));

    expect(onShare).toHaveBeenCalledOnce();
    const [draft] = onShare.mock.calls[0] as [ScannedReceipt, string];
    expect(draft.items.map((item) => item.description)).toEqual(["Picanha 400g"]);
  });
});
