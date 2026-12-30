import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ClosingSection } from "./closing-section";

describe("the closing section", () => {
  it("links to the iPhone app on the App Store", () => {
    render(<ClosingSection />);
    expect(screen.getByRole("link", { name: "Baixar na App Store" })).toHaveAttribute(
      "href",
      "https://apps.apple.com/br/app/id6819034896",
    );
  });
});
