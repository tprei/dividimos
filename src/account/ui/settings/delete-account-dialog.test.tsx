import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DeleteAccountDialog, type DeleteAccountDialogState } from "./delete-account-dialog";

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...rest
  }: {
    children: React.ReactNode;
    href: string;
    "aria-label"?: string;
    className?: string;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const base = {
  open: true,
  confirmed: false,
  onConfirmedChange: vi.fn(),
  warningConfirmed: false,
  onWarningConfirmedChange: vi.fn(),
  onClose: vi.fn(),
  onConfirm: vi.fn(),
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("DeleteAccountDialog", () => {
  it("requires the explicit checkbox before enabling the destructive action", () => {
    render(<DeleteAccountDialog {...base} state={{ status: "idle" }} />);

    const confirm = screen.getByRole("button", { name: "Excluir minha conta do Dividimos" });
    expect(confirm).toBeDisabled();

    fireEvent.click(screen.getByRole("checkbox"));
    expect(base.onConfirmedChange).toHaveBeenCalledWith(true);
  });

  it("keeps dismissal available while idle", () => {
    render(<DeleteAccountDialog {...base} state={{ status: "idle" }} />);

    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(base.onClose).toHaveBeenCalled();
  });

  it("blocks submissions and dismissal while loading", () => {
    render(<DeleteAccountDialog {...base} confirmed state={{ status: "loading" }} />);

    expect(screen.getByRole("button", { name: "Excluindo sua conta…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancelar" })).toBeDisabled();
    expect(base.onClose).not.toHaveBeenCalled();
  });

  it("says it is checking the groups while the preview runs", () => {
    render(<DeleteAccountDialog {...base} confirmed state={{ status: "checking" }} />);

    expect(screen.getByRole("button", { name: "Conferindo seus grupos…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancelar" })).toBeDisabled();
  });

  it("lists each warned group with its state and needs a second confirmation", () => {
    const state: DeleteAccountDialogState = {
      status: "warning",
      groups: [
        { id: "g-1", name: "Grupo devendo", state: "outstanding" },
        { id: "g-2", name: "Grupo trancado", state: "unavailable" },
      ],
    };
    const { rerender } = render(<DeleteAccountDialog {...base} confirmed state={state} />);

    expect(screen.getByRole("link", { name: "Abrir grupo Grupo devendo" }).getAttribute("href")).toBe(
      "/app/groups/g-1",
    );
    expect(screen.getByText("Saldo em aberto")).toBeDefined();
    expect(screen.getByRole("link", { name: "Abrir grupo Grupo trancado" }).getAttribute("href")).toBe(
      "/app/groups/g-2",
    );
    expect(screen.getByText("Não deu para conferir o saldo")).toBeDefined();
    expect(screen.getByRole("button", { name: "Excluir mesmo assim" })).toBeDisabled();

    fireEvent.click(screen.getByRole("checkbox", { name: "Entendi que esses saldos ficam sem acerto pelo app." }));
    expect(base.onWarningConfirmedChange).toHaveBeenCalledWith(true);

    rerender(<DeleteAccountDialog {...base} confirmed warningConfirmed state={state} />);
    fireEvent.click(screen.getByRole("button", { name: "Excluir mesmo assim" }));
    expect(base.onConfirm).toHaveBeenCalledTimes(1);
  });

  it("offers no undo after the deletion committed", () => {
    const state: DeleteAccountDialogState = {
      status: "error",
      committed: true,
      message: "Seus dados já foram apagados ou anonimizados. Falta encerrar o acesso. Tente novamente.",
    };
    render(<DeleteAccountDialog {...base} state={state} />);

    expect(screen.getByText(/Seus dados já foram apagados ou anonimizados/)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Cancelar" })).toBeNull();
    expect(screen.getByRole("button", { name: "Tentar novamente" })).toBeDefined();
  });

  it("offers a retry after an unknown outcome without marking the deletion committed", () => {
    const state: DeleteAccountDialogState = {
      status: "unknown",
      message: "Não sabemos se sua conta foi excluída. Tente de novo.",
    };
    render(<DeleteAccountDialog {...base} confirmed state={state} />);

    expect(screen.getByRole("alert")).toHaveTextContent("Não sabemos se sua conta foi excluída. Tente de novo.");
    expect(screen.getByRole("button", { name: "Cancelar" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(base.onConfirm).toHaveBeenCalledTimes(1);
  });

  it("shows the success state", () => {
    render(<DeleteAccountDialog {...base} state={{ status: "success" }} />);
    expect(screen.getByText("Sua conta do Dividimos foi excluída.")).toBeDefined();
  });
});
