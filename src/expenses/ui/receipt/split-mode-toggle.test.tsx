import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SplitModeToggle } from "./split-mode-toggle";

const itemName = "Água de coco";

describe("SplitModeToggle", () => {
  it("names the two radios and marks the chosen one", () => {
    render(<SplitModeToggle itemName={itemName} value="shared" onChange={vi.fn()} />);

    const group = within(screen.getByRole("radiogroup", { name: "Como dividir Água de coco" }));
    expect(group.getAllByRole("radio")).toHaveLength(2);
    expect(group.getByRole("radio", { name: "Por unidade" })).not.toBeChecked();
    expect(group.getByRole("radio", { name: "Compartilhado" })).toBeChecked();
  });

  it("reports the mode the host picks", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<SplitModeToggle itemName={itemName} value="shared" onChange={onChange} />);

    await user.click(screen.getByRole("radio", { name: "Por unidade" }));

    expect(onChange).toHaveBeenCalledExactlyOnceWith("per_unit");
  });
});
