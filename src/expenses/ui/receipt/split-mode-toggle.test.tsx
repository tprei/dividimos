import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SplitModeToggle } from "./split-mode-toggle";

const itemName = "Água de coco";

describe("SplitModeToggle", () => {
  it("names the two radios and marks the chosen one", () => {
    render(
      <SplitModeToggle itemName={itemName} value="shared" pending={false} missing={false} onChange={vi.fn()} />,
    );

    const group = within(screen.getByRole("radiogroup", { name: "Como dividir Água de coco" }));
    expect(group.getAllByRole("radio")).toHaveLength(2);
    expect(group.getByRole("radio", { name: "Por unidade" })).not.toBeChecked();
    expect(group.getByRole("radio", { name: "Compartilhado" })).toBeChecked();
  });

  it("has no checked radio when a mode has not been chosen", () => {
    render(<SplitModeToggle itemName={itemName} value={null} pending={false} missing onChange={vi.fn()} />);

    const group = within(screen.getByRole("radiogroup", { name: "Como dividir Água de coco" }));
    expect(group.queryByRole("radio", { checked: true })).not.toBeInTheDocument();
    expect(screen.getByRole("radiogroup")).toBeInvalid();
  });

  it("lets the host choose either mode while a suggestion is pending", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(
      <SplitModeToggle itemName={itemName} value={null} pending missing={false} onChange={onChange} />,
    );
    const perUnit = screen.getByRole("radio", { name: "Por unidade" });
    const shared = screen.getByRole("radio", { name: "Compartilhado" });

    expect(perUnit).toBeEnabled();
    expect(shared).toBeEnabled();
    await user.click(perUnit);
    expect(onChange).toHaveBeenNthCalledWith(1, "per_unit");
    rerender(<SplitModeToggle itemName={itemName} value="per_unit" pending missing={false} onChange={onChange} />);
    expect(perUnit).toBeChecked();
    await user.click(shared);
    expect(onChange).toHaveBeenNthCalledWith(2, "shared");
  });
});
