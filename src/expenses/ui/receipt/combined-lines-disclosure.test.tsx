import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { CombinedLinesDisclosure } from "./combined-lines-disclosure";

it("discloses each printed order on demand and lets the host separate them", async () => {
  const user = userEvent.setup();
  const onSeparate = vi.fn();
  render(
    <CombinedLinesDisclosure
      originalLines={[
        { description: "Água de coco", quantity: 1500, unitPriceCents: 1200, totalCents: 1800 },
        { description: "AGUA DE COCO", quantity: 2000, unitPriceCents: 1200, totalCents: 2400 },
      ]}
      onSeparate={onSeparate}
    />,
  );

  const disclosure = screen.getByRole("button", { name: "2 pedidos combinados", expanded: false });
  expect(screen.queryByRole("list", { name: "Pedidos na nota" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Separar" })).not.toBeInTheDocument();
  await user.tab();
  expect(disclosure).toHaveFocus();
  await user.keyboard("{Enter}");

  expect(disclosure).toHaveAttribute("aria-expanded", "true");
  const [first, second] = within(screen.getByRole("list", { name: "Pedidos na nota" })).getAllByRole("listitem");
  expect(within(first).getByText("Água de coco", { exact: true })).toBeVisible();
  expect(within(second).getByText("AGUA DE COCO", { exact: true })).toBeVisible();
  expect(first).toHaveTextContent("1,5 × R$ 12,00");
  expect(second).toHaveTextContent("2 × R$ 12,00");
  expect(within(first).getByText("R$ 18,00", { exact: true })).toBeVisible();
  expect(within(second).getByText("R$ 24,00", { exact: true })).toBeVisible();
  expect(within(first).queryByRole("button")).not.toBeInTheDocument();
  expect(within(second).queryByRole("button")).not.toBeInTheDocument();

  await user.keyboard("[Space]");
  expect(screen.queryByRole("list", { name: "Pedidos na nota" })).not.toBeInTheDocument();
  await user.click(disclosure);
  await user.click(screen.getByRole("button", { name: "Separar" }));
  expect(onSeparate).toHaveBeenCalledOnce();
});
