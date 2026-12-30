import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BackupOfferCard } from "./backup-offer-card";

vi.mock("@/shared/device/haptics", () => ({
  haptics: { tap: vi.fn(), impact: vi.fn(), success: vi.fn(), error: vi.fn(), selectionChanged: vi.fn() },
}));

describe("BackupOfferCard", () => {
  it("creates a passkey with one tap", () => {
    const onCreate = vi.fn();
    render(<BackupOfferCard state="idle" onCreate={onCreate} onDismiss={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Criar chave de acesso" }));
    expect(onCreate).toHaveBeenCalledOnce();
  });

  it("dismisses at once and leaves the skip note with a way back", () => {
    const onCreate = vi.fn();
    const onDismiss = vi.fn();
    render(<BackupOfferCard state="idle" onCreate={onCreate} onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole("button", { name: "Agora não" }));

    expect(onDismiss).toHaveBeenCalledOnce();
    expect(
      screen.getByText(
        /Sem backup, se perder o celular, só seus grupos podem liberar suas contas\. O que só você via não volta\./,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Agora não" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Criar chave de acesso" }));
    expect(onCreate).toHaveBeenCalledOnce();
  });

  it("locks both buttons while creating", () => {
    render(<BackupOfferCard state="busy" onCreate={vi.fn()} onDismiss={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Criando…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Agora não" })).toBeDisabled();
  });

  it("turns the main button into a retry after a failure", () => {
    const onCreate = vi.fn();
    render(<BackupOfferCard state="error" onCreate={onCreate} onDismiss={vi.fn()} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Não deu para criar a chave de acesso.");
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(onCreate).toHaveBeenCalledOnce();
  });
});
