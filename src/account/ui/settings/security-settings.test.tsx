import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SecuritySettings, type SecuritySettingsProps } from "./security-settings";

vi.mock("@/shared/device/haptics", () => ({
  haptics: { tap: vi.fn(), impact: vi.fn(), success: vi.fn(), error: vi.fn(), selectionChanged: vi.fn() },
}));

const thisPhone = { id: "d-1", label: "Pixel 9", lastSeenAt: "2026-11-02T12:00:00Z", current: true };
const oldPhone = { id: "d-2", label: "iPhone 12", lastSeenAt: "2026-10-01T12:00:00Z", current: false };

function renderSettings(overrides: Partial<SecuritySettingsProps> = {}) {
  const props: SecuritySettingsProps = {
    passkeySupported: true,
    backups: [],
    devices: [thisPhone, oldPhone],
    loadFailed: false,
    onRetryLoad: vi.fn(),
    adding: false,
    removingBackupId: null,
    disconnectingDeviceId: null,
    error: null,
    onDismissError: vi.fn(),
    onAddPasskey: vi.fn(),
    onRemoveBackup: vi.fn(),
    onDisconnectDevice: vi.fn(),
    removingLocalKeys: false,
    onRemoveLocalKeys: vi.fn(),
    ...overrides,
  };
  render(<SecuritySettings {...props} />);
  return props;
}

describe("SecuritySettings", () => {
  it("offers the first passkey without a backup", () => {
    const props = renderSettings();
    expect(screen.getByText("Sem backup")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Adicionar chave de acesso" }));
    expect(props.onAddPasskey).toHaveBeenCalledOnce();
  });

  it("counts saved passkeys and offers another", () => {
    renderSettings({
      backups: [
        { id: "b-1", createdAt: "2026-10-01T12:00:00Z" },
        { id: "b-2", createdAt: "2026-11-01T12:00:00Z" },
      ],
    });
    expect(screen.getByText("2 chaves de acesso salvas")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Adicionar outra chave" })).toBeInTheDocument();
  });

  it("replaces the add action with a note where passkeys aren't available", () => {
    renderSettings({ passkeySupported: false });
    expect(screen.queryByRole("button", { name: "Adicionar chave de acesso" })).not.toBeInTheDocument();
    expect(screen.getByText(/só pode ser criada no Dividimos pelo navegador/)).toBeInTheDocument();
  });

  it("disconnects another device only after confirming", async () => {
    const props = renderSettings();
    expect(screen.queryByRole("button", { name: "Desconectar Pixel 9" })).not.toBeInTheDocument();
    expect(screen.getByText("Este aparelho")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Desconectar iPhone 12" }));
    expect(props.onDisconnectDevice).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog", { name: "Desconectar iPhone 12?" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Desconectar" }));
    await waitFor(() => expect(props.onDisconnectDevice).toHaveBeenCalledWith("d-2"));
  });

  it("removes a passkey after confirming and warns when it's the last one", async () => {
    const props = renderSettings({ backups: [{ id: "b-1", createdAt: "2026-10-01T12:00:00Z" }] });
    fireEvent.click(screen.getByRole("button", { name: "Remover chave de acesso" }));
    expect(screen.getByRole("alertdialog")).toHaveAccessibleDescription(
      "Sem backup, se perder o celular você depende dos seus grupos pra recuperar suas contas.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Remover" }));
    await waitFor(() => expect(props.onRemoveBackup).toHaveBeenCalledWith("b-1"));
  });

  it("locks every action while one is in flight", () => {
    renderSettings({ backups: [{ id: "b-1", createdAt: "2026-10-01T12:00:00Z" }], disconnectingDeviceId: "d-2" });
    expect(screen.getByRole("button", { name: "Desconectando iPhone 12" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Remover chave de acesso" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Adicionar outra chave" })).toBeDisabled();
  });

  it("shows a retry instead of rows when loading fails", () => {
    const props = renderSettings({ backups: null, devices: null, loadFailed: true });
    expect(screen.queryByRole("status", { name: "Carregando segurança" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(props.onRetryLoad).toHaveBeenCalledOnce();
  });
});
