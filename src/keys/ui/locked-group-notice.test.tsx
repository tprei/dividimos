import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LockedGroupNotice } from "./locked-group-notice";

vi.mock("@/shared/device/haptics", () => ({
  haptics: { tap: vi.fn(), impact: vi.fn(), success: vi.fn(), error: vi.fn(), selectionChanged: vi.fn() },
}));

describe("LockedGroupNotice", () => {
  it("says why the device is closed and who can open it, and asks through the button", () => {
    const onAsk = vi.fn();
    render(<LockedGroupNotice onAsk={onAsk} />);
    expect(screen.getByRole("heading", { name: "Acesso pendente" })).toBeInTheDocument();
    expect(
      screen.getByText(
        "Por segurança, este aparelho ainda não tem acesso. Peça pra alguém do grupo abrir o Dividimos.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Pedir acesso" }));
    expect(onAsk).toHaveBeenCalledOnce();
  });

  it("names the other person in a direct conversation", () => {
    const { container } = render(<LockedGroupNotice personName="Bia" />);
    expect(container).toHaveTextContent("Peça pra Bia abrir o Dividimos.");
  });

  it("shows no button when there is no way to ask", () => {
    render(<LockedGroupNotice />);
    expect(screen.getByRole("heading", { name: "Acesso pendente" })).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("keeps the row to its label, so it can sit inside a link", () => {
    const { container } = render(<LockedGroupNotice variant="row" onAsk={vi.fn()} />);
    expect(container).toHaveTextContent(/^Acesso pendente$/);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
