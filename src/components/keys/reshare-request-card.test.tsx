import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ReshareRequestCard, type ReshareRequestCardProps } from "./reshare-request-card";

vi.mock("@/hooks/use-haptics", () => ({
  haptics: { tap: vi.fn(), impact: vi.fn(), success: vi.fn(), error: vi.fn(), selectionChanged: vi.fn() },
}));

const user = { id: "u-thiago", name: "Thiago", avatarUrl: null };

function renderCard(overrides: Partial<ReshareRequestCardProps> = {}) {
  const props: ReshareRequestCardProps = { user, securityCodeChanged: false, state: "idle", onRelease: vi.fn(), ...overrides };
  return { props, ...render(<ReshareRequestCard {...props} />) };
}

describe("ReshareRequestCard", () => {
  it("releases with one tap", () => {
    const { props } = renderCard();
    expect(screen.getByText("precisa voltar a ver as contas")).toHaveTextContent("Thiago precisa voltar a ver as contas");
    fireEvent.click(screen.getByRole("button", { name: "Liberar contas para Thiago" }));
    expect(props.onRelease).toHaveBeenCalledOnce();
  });

  it("blocks a second tap while releasing, then moves focus to the confirmation", () => {
    const { props, rerender } = renderCard();
    const button = screen.getByRole("button", { name: "Liberar contas para Thiago" });
    button.focus();
    rerender(<ReshareRequestCard {...props} state="busy" />);
    expect(screen.getByRole("button", { name: "Liberando contas para Thiago" })).toBe(button);
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveFocus();
    fireEvent.click(button);
    expect(props.onRelease).not.toHaveBeenCalled();

    rerender(<ReshareRequestCard {...props} state="done" />);
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Liberado");
    expect(status).toHaveAttribute("tabindex", "-1");
    expect(status).toHaveFocus();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("leaves focus alone if it has moved off the release button", () => {
    const { props, rerender } = renderCard({ securityCodeChanged: true, onShowSecurityCode: vi.fn() });
    screen.getByRole("button", { name: "Liberar contas para Thiago" }).focus();
    rerender(<ReshareRequestCard {...props} state="busy" />);
    const codeButton = screen.getByRole("button", { name: "Ver código de segurança de Thiago" });
    codeButton.focus();

    rerender(<ReshareRequestCard {...props} state="done" />);
    expect(screen.getByRole("status")).not.toHaveFocus();
    expect(codeButton).toHaveFocus();
  });

  it("offers a retry after a failure", () => {
    const { props } = renderCard({ state: "error" });
    expect(screen.getByRole("alert")).toHaveTextContent("Não deu pra liberar agora.");
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo liberar contas para Thiago" }));
    expect(props.onRelease).toHaveBeenCalledOnce();
  });

  it("flags a changed security code and links to it only when the screen can show it", () => {
    const onShowSecurityCode = vi.fn();
    const { rerender, props } = renderCard({ securityCodeChanged: true });
    expect(screen.getByText("O código de segurança mudou")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ver código de segurança de Thiago" })).not.toBeInTheDocument();

    rerender(<ReshareRequestCard {...props} onShowSecurityCode={onShowSecurityCode} />);
    fireEvent.click(screen.getByRole("button", { name: "Ver código de segurança de Thiago" }));
    expect(onShowSecurityCode).toHaveBeenCalledOnce();
  });
});
