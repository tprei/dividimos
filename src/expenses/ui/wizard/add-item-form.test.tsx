import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AddItemForm } from "./add-item-form";
import { haptics } from "@/shared/device/haptics";

vi.mock("@/shared/device/haptics", () => ({
  haptics: {
    tap: vi.fn(),
    impact: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    selectionChanged: vi.fn(),
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
});

function renderForm() {
  const onAdd = vi.fn();
  const onCancel = vi.fn();
  render(<AddItemForm onAdd={onAdd} onCancel={onCancel} autoFocus={false} />);
  return { onAdd, onCancel, user: userEvent.setup() };
}

const nameField = () => screen.getByRole("textbox", { name: "Nome do item novo" });
const priceField = () => screen.getByRole("textbox", { name: "Preço unitário" });
const addButton = () => screen.getByRole("button", { name: "Adicionar" });

describe("AddItemForm", () => {
  it("adds the line total and stays ready for the next item", async () => {
    const { onAdd, user } = renderForm();

    await user.type(nameField(), "Chopp");
    await user.click(screen.getByLabelText("Aumentar quantidade"));
    fireEvent.change(priceField(), { target: { value: "12,50" } });
    await user.click(addButton());

    expect(onAdd).toHaveBeenCalledWith({
      description: "Chopp",
      quantity: 2000,
      unitPriceCents: 1250,
      totalPriceCents: 2500,
    });
    expect(nameField()).toHaveValue("");
    expect(nameField()).toHaveFocus();
    expect(screen.getByText("1x")).toBeInTheDocument();
  });

  it("moves from the name to the price on Enter instead of submitting", async () => {
    const { onAdd, user } = renderForm();

    await user.type(nameField(), "Chopp{Enter}");

    expect(priceField()).toHaveFocus();
    expect(onAdd).not.toHaveBeenCalled();
  });

  it("adds nothing until the item has a name and a price", async () => {
    const { onAdd, user } = renderForm();
    expect(addButton()).toBeDisabled();

    await user.type(nameField(), "Chopp");
    expect(addButton()).toBeDisabled();
    fireEvent.submit(nameField());
    expect(onAdd).not.toHaveBeenCalled();
  });

  it("never adds a price other than the one typed", async () => {
    const { onAdd, user } = renderForm();

    await user.type(nameField(), "Buffet");
    await user.type(priceField(), "1000000");
    expect(priceField()).toHaveValue("1000000");
    await user.click(addButton());
    await user.type(nameField(), "{Enter}");

    expect(onAdd).not.toHaveBeenCalled();
    expect(priceField()).toHaveFocus();
    expect(screen.getByRole("alert")).toHaveTextContent("Escreva assim: 10,50. O máximo é R$ 999.999,99.");

    await user.clear(priceField());
    await user.type(priceField(), "7.831,13{Enter}");

    expect(onAdd).toHaveBeenCalledExactlyOnceWith({
      description: "Buffet",
      quantity: 1000,
      unitPriceCents: 783113,
      totalPriceCents: 783113,
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("calls onCancel when the composer is closed", async () => {
    const { onCancel, user } = renderForm();

    await user.click(screen.getByRole("button", { name: "Fechar inclusão de item" }));

    expect(onCancel).toHaveBeenCalled();
  });

  it("feels every change of the quantity", async () => {
    const { user } = renderForm();

    await user.click(screen.getByLabelText("Aumentar quantidade"));
    expect(haptics.selectionChanged).toHaveBeenCalledTimes(1);
    await user.click(screen.getByLabelText("Diminuir quantidade"));
    expect(haptics.selectionChanged).toHaveBeenCalledTimes(2);
  });
});
