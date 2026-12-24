import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { ReceiptItemRow } from "./receipt-item-row";

it("keeps the summed quantity, split mode, and original orders when a combined row can combine again", async () => {
  const user = userEvent.setup();
  const onCombine = vi.fn();
  render(
    <ReceiptItemRow
      row={{
        origin: 0,
        item: { description: "Queijo", quantity: 1000, unitPriceCents: 2400, totalCents: 2400 },
        amountText: "24,00",
        members: [],
      }}
      showIcon={false}
      index={0}
      keepsChoiceColumn
      open={false}
      showsProblems
      onOpen={vi.fn()}
      onClose={vi.fn()}
      onNameChange={vi.fn()}
      onQuantityChange={vi.fn()}
      onAmountChange={vi.fn()}
      onRemove={vi.fn()}
      splitMode={{ value: "shared", pending: false, missing: false, onChange: vi.fn() }}
      combination={{
        kind: "combined",
        originalLines: [
          { description: "Queijo", quantity: 350, unitPriceCents: 2400, totalCents: 840 },
          { description: "Queijo", quantity: 650, unitPriceCents: 2400, totalCents: 1560 },
        ],
        onSeparate: vi.fn(),
        linkedFromPrevious: true,
        action: { kind: "quiet", count: 3, onCombine },
      }}
    />,
  );

  expect(screen.getByText("1 × R$ 24,00")).toBeVisible();
  expect(screen.getByRole("button", { name: "Editar Queijo" })).toHaveTextContent("R$ 24,00");
  const split = within(screen.getByRole("radiogroup", { name: "Como dividir Queijo" }));
  expect(split.getByRole("radio", { name: "Compartilhado" })).toBeChecked();
  await user.click(screen.getByRole("button", { name: "2 pedidos combinados" }));
  expect(screen.getByRole("list", { name: "Pedidos na nota" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Combinar os 3 pedidos" }));
  expect(onCombine).toHaveBeenCalledOnce();
});
