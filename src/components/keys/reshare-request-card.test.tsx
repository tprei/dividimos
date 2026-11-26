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
    expect(screen.getByText("trocou de celular", { exact: false })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Liberar contas para Thiago" }));
    expect(props.onRelease).toHaveBeenCalledOnce();
  });

  it("blocks a second tap while releasing, then confirms without an action", () => {
    const { props, rerender } = renderCard({ state: "busy" });
    const button = screen.getByRole("button", { name: "Liberando contas para Thiago" });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(props.onRelease).not.toHaveBeenCalled();

    rerender(<ReshareRequestCard {...props} state="done" />);
    expect(screen.getByRole("status")).toHaveTextContent("Liberado");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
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
