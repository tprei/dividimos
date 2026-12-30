import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ItemDivisionValue } from "@/expenses/domain/item-division";
import { ItemDivisionEditor } from "./item-division-editor";
import type { SplitPerson } from "./split-editor";

const PEOPLE: SplitPerson[] = [
  { id: "u1", name: "Ana Lima", label: "Você", avatarUrl: null, isGuest: false },
  { id: "u2", name: "Bruno Reis", label: "Bruno", avatarUrl: null, isGuest: false },
  { id: "g1", name: "Maria", label: "Maria", avatarUrl: null, isGuest: true },
];

function renderEditor(initial: ItemDivisionValue | null = null) {
  const onChange = vi.fn<(value: ItemDivisionValue | null) => void>();
  function Harness() {
    const [value, setValue] = useState(initial);
    return (
      <ItemDivisionEditor
        itemName="Picanha"
        itemCents={12900}
        people={PEOPLE}
        value={value}
        onChange={(next) => {
          setValue(next);
          onChange(next);
        }}
      />
    );
  }
  render(<Harness />);
  return { onChange, latest: () => onChange.mock.calls.at(-1)?.[0] };
}

const tile = (name: string) =>
  within(screen.getByRole("list", { name: "Quem consumiu Picanha" })).getByRole("button", { name });
const mode = (name: string) => fireEvent.click(screen.getByRole("radio", { name }));

describe("ItemDivisionEditor", () => {
  it("hands over nothing on its own and says somebody is missing", () => {
    const { onChange } = renderEditor();
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("Escolha quem consumiu.");
  });

  it("hands over the equal split at every tap, down to nobody", () => {
    const { latest } = renderEditor();
    fireEvent.click(tile("Você"));
    expect(latest()).toEqual({ mode: "equal", shares: [{ participantId: "u1", cents: 12900 }] });
    fireEvent.click(tile("Maria"));
    expect(latest()).toEqual({
      mode: "equal",
      shares: [
        { participantId: "u1", cents: 6450 },
        { participantId: "g1", cents: 6450 },
      ],
    });
    fireEvent.click(tile("Você"));
    fireEvent.click(tile("Maria"));
    expect(latest()).toBeNull();
  });

  it("brings everyone in with one tap", () => {
    const { latest } = renderEditor();
    fireEvent.click(screen.getByRole("button", { name: "Todos" }));
    expect(latest()).toEqual({
      mode: "equal",
      shares: [
        { participantId: "u1", cents: 4300 },
        { participantId: "u2", cents: 4300 },
        { participantId: "g1", cents: 4300 },
      ],
    });
    expect(screen.queryByRole("button", { name: "Todos" })).not.toBeInTheDocument();
  });

  it("moves the other shares so typed percentages always close on 100%", () => {
    const { latest } = renderEditor({
      mode: "equal",
      shares: [
        { participantId: "u1", cents: 6450 },
        { participantId: "u2", cents: 6450 },
      ],
    });
    mode("%");
    fireEvent.change(screen.getByRole("textbox", { name: "Percentual que Ana Lima consumiu" }), {
      target: { value: "49" },
    });
    expect(latest()).toEqual({
      mode: "percentage",
      shares: [
        { participantId: "u1", cents: 6321, basisPoints: 4900 },
        { participantId: "u2", cents: 6579, basisPoints: 5100 },
      ],
    });
  });

  it("reopens saved amounts as they were, without handing them over again", () => {
    const { onChange } = renderEditor({
      mode: "fixed",
      shares: [
        { participantId: "u1", cents: 10000 },
        { participantId: "g1", cents: 2900 },
      ],
    });
    expect(screen.getByRole("radio", { name: "Valores" })).toBeChecked();
    expect(screen.getByRole("textbox", { name: "Valor que Ana Lima consumiu" })).toHaveValue("100,00");
    expect(screen.getByRole("textbox", { name: "Valor que Maria consumiu" })).toHaveValue("29,00");
    expect(screen.queryByRole("textbox", { name: "Valor que Bruno Reis consumiu" })).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("leaves out of the item whoever is typed as zero", () => {
    const { latest } = renderEditor({
      mode: "fixed",
      shares: [
        { participantId: "u1", cents: 10000 },
        { participantId: "g1", cents: 2900 },
      ],
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Valor que Maria consumiu" }), { target: { value: "0" } });
    expect(latest()).toEqual({ mode: "fixed", shares: [{ participantId: "u1", cents: 12900 }] });
  });
});
