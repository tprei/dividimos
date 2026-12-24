import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SplitModeTag } from "./split-mode-tag";

describe("SplitModeTag", () => {
  it("renders the Portuguese labels for both split modes", () => {
    render(
      <>
        <SplitModeTag mode="per_unit" />
        <SplitModeTag mode="shared" />
      </>,
    );

    expect(screen.getByText("Por unidade")).toBeVisible();
    expect(screen.getByText("Compartilhado")).toBeVisible();
  });
});
