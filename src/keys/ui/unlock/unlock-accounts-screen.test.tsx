import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { UnlockAccountsScreen, type UnlockAccountsScreenProps } from "./unlock-accounts-screen";

const { preloadMiniature } = vi.hoisted(() => ({ preloadMiniature: vi.fn<(kind: string) => void>() }));
vi.mock("@/shared/ui/miniature", () => ({
  Miniature: ({ kind }: { kind: string }) => <i data-testid={`miniature-${kind}`} />,
  preloadMiniature,
}));
vi.mock("@/shared/device/haptics", () => ({
  haptics: { tap: vi.fn(), impact: vi.fn(), success: vi.fn(), error: vi.fn(), selectionChanged: vi.fn() },
}));

function renderScreen(overrides: Partial<UnlockAccountsScreenProps> = {}) {
  const props: UnlockAccountsScreenProps = {
    hasPasskeyBackup: true,
    passkeySupported: true,
    hasOtherDevice: true,
    state: { kind: "choose" },
    onUsePasskey: vi.fn(),
    onApproveFromOtherDevice: vi.fn(),
    onStartWithoutBackup: vi.fn(),
    onCancelApproval: vi.fn(),
    ...overrides,
  };
  return { props, ...render(<UnlockAccountsScreen {...props} />) };
}

function buttonNames(): string[] {
  return screen.getAllByRole("button").map((button) => button.textContent ?? "");
}

describe("UnlockAccountsScreen", () => {
  it("leads with the passkey and sends each choice to its own callback", () => {
    const { props } = renderScreen();
    expect(buttonNames()).toEqual(["Usar chave de acesso", "Aprovar em outro aparelho", "Continuar sem backup"]);

    fireEvent.click(screen.getByRole("button", { name: "Usar chave de acesso" }));
    fireEvent.click(screen.getByRole("button", { name: "Aprovar em outro aparelho" }));
    fireEvent.click(screen.getByRole("button", { name: "Continuar sem backup" }));
    expect(props.onUsePasskey).toHaveBeenCalledOnce();
    expect(props.onApproveFromOtherDevice).toHaveBeenCalledOnce();
    expect(props.onStartWithoutBackup).toHaveBeenCalledOnce();
  });

  it.each([
    [true, [["cadeado"], ["chave"], ["celular"]]],
    [false, [["cadeado"], ["chave"]]],
  ])("downloads only the art the next steps can show, with another device %s", (hasOtherDevice, kinds) => {
    preloadMiniature.mockClear();
    renderScreen({ hasOtherDevice });
    expect(preloadMiniature.mock.calls).toEqual(kinds);
  });

  it("says what continuing without the backup costs before that button", () => {
    renderScreen();
    const cost = screen.getByText(
      "Sem o backup, seus grupos atuais ficam fechados pra você até alguém de cada um abrir o Dividimos.",
    );
    const button = screen.getByRole("button", { name: "Continuar sem backup" });
    expect(cost.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(button).toHaveAccessibleDescription(
      "Sem o backup, seus grupos atuais ficam fechados pra você até alguém de cada um abrir o Dividimos. Grupos em que só você entrou não voltam, e você precisa cadastrar seu Pix de novo.",
    );
  });

  it("offers a plain retry after an error, without the cost of a choice nobody is making", () => {
    const { props } = renderScreen({ state: { kind: "error", message: "Sem conexão.", retry: true } });
    expect(buttonNames()).toEqual(["Tentar novamente"]);
    expect(screen.queryByText(/ficam fechados pra você/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(props.onStartWithoutBackup).toHaveBeenCalledOnce();
  });

  it("hides the passkey where this platform can't use it", () => {
    renderScreen({ passkeySupported: false });
    expect(buttonNames()).toEqual(["Aprovar em outro aparelho", "Continuar sem backup"]);
  });

  it("makes the groups path the only choice with no backup and no other device, and says what won't come back", () => {
    const { props } = renderScreen({ hasPasskeyBackup: false, hasOtherDevice: false });
    expect(buttonNames()).toEqual(["Continuar sem backup"]);
    expect(screen.getByText("Sem backup nem outro aparelho")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continuar sem backup" })).toHaveAccessibleDescription(
      "Seus grupos atuais ficam fechados pra você até alguém de cada um abrir o Dividimos. Grupos em que só você entrou não voltam, e você precisa cadastrar seu Pix de novo.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Continuar sem backup" }));
    expect(props.onStartWithoutBackup).toHaveBeenCalledOnce();
  });

  it("locks every option while the passkey prompt is open", () => {
    const { props } = renderScreen({ state: { kind: "passkey_pending" } });
    const passkey = screen.getByRole("button", { name: "Esperando a chave de acesso…" });
    expect(passkey).toHaveAttribute("aria-busy", "true");
    for (const button of screen.getAllByRole("button")) expect(button).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Continuar sem backup" }));
    expect(props.onStartWithoutBackup).not.toHaveBeenCalled();
  });

  it("moves the other device to the front after a passkey that can't unlock here", () => {
    renderScreen({ state: { kind: "passkey_failed", reason: "no_prf" } });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Essa chave de acesso não consegue desbloquear neste navegador.",
    );
    expect(buttonNames()).toEqual(["Aprovar em outro aparelho", "Usar chave de acesso", "Continuar sem backup"]);
  });

  it("keeps the passkey first after the person cancels its prompt", () => {
    renderScreen({ state: { kind: "passkey_failed", reason: "cancelled" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(buttonNames()[0]).toBe("Usar chave de acesso");
  });

  it("shows the code to compare while waiting and lets the person cancel", () => {
    const { props } = renderScreen({ state: { kind: "waiting_approval", code: "482 913" } });
    expect(screen.getByText("482")).toBeInTheDocument();
    expect(screen.getByText("913")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Usar chave de acesso" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(props.onCancelApproval).toHaveBeenCalledOnce();
  });

  it("waits without digits and keeps focus when the code appears", () => {
    const { props, rerender } = renderScreen({ state: { kind: "waiting_approval", code: null } });
    const panel = screen.getByText("Código para conferir").parentElement;
    expect(screen.getByRole("status")).toHaveTextContent("Esperando o outro aparelho…");
    expect(panel).toContainElement(screen.getByRole("status"));
    expect(panel).not.toHaveTextContent(/\d/);
    expect(screen.getByText(/toque no pedido de aprovação/)).not.toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText(/vai mostrar este mesmo código/)).toHaveAttribute("aria-hidden", "true");
    const cancel = screen.getByRole("button", { name: "Cancelar" });
    cancel.focus();
    fireEvent.click(cancel);
    expect(props.onCancelApproval).toHaveBeenCalledOnce();

    rerender(<UnlockAccountsScreen {...props} state={{ kind: "waiting_approval", code: "482 913" }} />);
    expect(screen.getByText("Código para conferir").parentElement).toBe(panel);
    expect(panel).toContainElement(screen.getByText("482"));
    expect(screen.getByRole("status")).toHaveTextContent("Esperando aprovação…");
    expect(cancel).toHaveFocus();
  });

  it("opens the padlock only while the accounts are really unlocking", () => {
    const { props, rerender } = renderScreen({ state: { kind: "loading", done: 0, total: 0 } });
    expect(screen.getByRole("heading", { name: "Carregando suas contas…" })).toBeInTheDocument();
    expect(screen.queryByTestId("miniature-cadeado")).not.toBeInTheDocument();

    rerender(<UnlockAccountsScreen {...props} state={{ kind: "loading", done: 0, total: 0, unlocking: true }} />);
    expect(screen.getByTestId("miniature-cadeado")).toBeInTheDocument();
  });

  it("reports group-by-group progress while loading", () => {
    renderScreen({ state: { kind: "loading", done: 3, total: 7 } });
    const progress = screen.getByRole("progressbar", { name: "Grupos carregados" });
    expect(progress).toHaveAttribute("aria-valuenow", "3");
    expect(progress).toHaveAttribute("aria-valuetext", "3 de 7 grupos");
    expect(screen.getByText("3 de 7 grupos")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows a loading line and no progress bar until the group count is known", () => {
    renderScreen({ state: { kind: "loading", done: 0, total: 0 } });
    expect(screen.getByText("Carregando suas contas…")).toBeInTheDocument();
    expect(screen.getByText("Só um instante")).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });
});
