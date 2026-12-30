import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { haptics } from "@/shared/device/haptics";
import { swipe } from "@/test/swipe";
import { SwipeTabs } from "./swipe-tabs";

// The shared setup swaps motion elements for plain ones, which have no pan recognizer.
vi.unmock("framer-motion");
vi.mock("@/shared/device/haptics", () => ({ haptics: { selectionChanged: vi.fn() } }));

const OPTIONS = [
  { value: "saldos", label: "Saldos" },
  { value: "contas", label: "Contas" },
  { value: "membros", label: "Membros" },
];

function Host() {
  const [value, setValue] = useState("contas");
  return (
    <SwipeTabs aria-label="Seções" value={value} onChange={setValue} options={OPTIONS} footer={<p>Rodapé</p>}>
      <p>Conteúdo de {value}</p>
      <a href="#jantar">Jantar</a>
      <input aria-label="Buscar" />
      <div data-swipe-row>Linha com ações</div>
      <div data-no-swipe>Gravando</div>
    </SwipeTabs>
  );
}

describe("SwipeTabs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    render(<Host />);
  });

  it("goes to the next tab on a swipe left and back on a swipe right, from anywhere in the box", async () => {
    await swipe(screen.getByText("Conteúdo de contas"), { x: -120 });
    expect(screen.getByRole("radio", { name: "Membros" })).toBeChecked();
    expect(screen.getByText("Conteúdo de membros")).toBeInTheDocument();
    expect(haptics.selectionChanged).toHaveBeenCalledTimes(1);

    await swipe(screen.getByRole("radio", { name: "Saldos" }), { x: 120 });
    expect(screen.getByRole("radio", { name: "Contas" })).toBeChecked();

    await swipe(screen.getByText("Rodapé"), { x: 120 });
    expect(screen.getByRole("radio", { name: "Saldos" })).toBeChecked();
  });

  it("swipes from a link", async () => {
    await swipe(screen.getByRole("link", { name: "Jantar" }), { x: -120 });
    expect(screen.getByRole("radio", { name: "Membros" })).toBeChecked();
  });

  it("still changes tab on a tap", async () => {
    await userEvent.click(screen.getByRole("radio", { name: "Saldos" }));
    expect(screen.getByText("Conteúdo de saldos")).toBeInTheDocument();
  });

  it.each([
    ["a text field", () => screen.getByRole("textbox", { name: "Buscar" })],
    ["a row with its own swipe", () => screen.getByText("Linha com ações")],
    ["work a tab change would lose", () => screen.getByText("Gravando")],
  ])("leaves the drag alone on %s", async (_, target) => {
    await swipe(target(), { x: -120 });
    expect(screen.getByRole("radio", { name: "Contas" })).toBeChecked();
  });

  it("ignores scrolls, a mouse selecting text and a touch the browser took over", async () => {
    const content = screen.getByText("Conteúdo de contas");
    await swipe(content, { x: -60, y: 200 });
    await swipe(content, { x: -120, pointerType: "mouse" });
    await swipe(content, { x: 120, cancelled: true });
    expect(screen.getByRole("radio", { name: "Contas" })).toBeChecked();
  });
});
