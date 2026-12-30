import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MyPart } from "./my-part";

function textOf(shareCents: number, paidCents: number): string {
  const { container } = render(
    <p>
      <MyPart shareCents={shareCents} paidCents={paidCents} />
    </p>,
  );
  return (container.textContent ?? "").replace(/\u00a0/g, " ");
}

describe("MyPart", () => {
  it("shows what the viewer lent to the others", () => {
    expect(textOf(4200, 12600)).toBe("você adiantou R$ 84,00");
    expect(screen.getByText(/84,00/)).toHaveClass("text-success-text");
  });

  it("shows the viewer's part when someone else paid", () => {
    expect(textOf(4200, 0)).toBe("sua parte R$ 42,00");
    expect(screen.getByText(/42,00/)).toHaveClass("text-destructive-text");
  });

  it("stays neutral when the viewer paid exactly their part", () => {
    expect(textOf(4200, 4200)).toBe("sua parte R$ 42,00");
    expect(screen.getByText(/42,00/)).not.toHaveClass("text-destructive-text");
  });

  it("says when the viewer is not in the bill", () => {
    expect(textOf(0, 0)).toBe("você não entrou");
  });

  it("matches the size of the line it sits on", () => {
    render(
      <>
        <MyPart shareCents={4200} paidCents={0} />
        <MyPart shareCents={5000} paidCents={0} size="sm" />
      </>,
    );
    expect(screen.getByText(/42,00/)).toHaveClass("text-xs");
    expect(screen.getByText(/50,00/)).toHaveClass("text-sm");
  });
});
