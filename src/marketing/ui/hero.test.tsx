import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Hero } from "./hero";

describe("the top of the landing page", () => {
  it("offers the iPhone app right after the button that opens the web app", () => {
    render(<Hero />);
    const web = screen.getByRole("link", { name: "Bora rachar" });
    const store = screen.getByRole("link", { name: "Baixar na App Store" });
    expect(store).toHaveAttribute("href", "https://apps.apple.com/br/app/id6819034896");
    expect(web.nextElementSibling).toBe(store);
  });
});
