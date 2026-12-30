import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockRouter = { replace: vi.fn(), refresh: vi.fn() };
const ensure = vi.fn<() => Promise<void>>();
const advance = vi.fn();
const cancel = vi.fn();
const abandon = vi.fn();
const listDevices = vi.fn<() => Promise<{ revokedAt: string | null; current: boolean }[]>>();

vi.mock("next/navigation", () => ({
  useRouter: () => mockRouter,
}));
vi.mock("@/account/application/sign-in-listener", () => ({ attachAuthListener: () => () => {} }));
vi.mock("@/keys/application/watch-device-approvals", () => ({
  subscribeDeviceApproval: () => () => {},
}));
vi.mock("@/keys/application/approve-device", () => ({
  startDeviceApproval: async () => ({ requestId: "request", expiresAt: new Date(Date.now() + 600_000).toISOString() }),
  advanceDeviceApproval: () => advance(),
  cancelDeviceApproval: (id: string) => cancel(id),
  abandonDeviceApproval: (requestId: string, userId: string) => abandon(requestId, userId),
}));
vi.mock("@/keys/infrastructure/device-approval-rpc", () => ({
  listAccountDevices: () => listDevices(),
}));

const mockStartWithoutBackup = vi.fn<() => Promise<void>>();
const mockSyncKeyrings = vi.fn<() => Promise<void>>();
vi.mock("@/keys/application/unlock-account", () => ({
  recoveryAccountUserId: async () => "me",
  startWithoutBackup: () => mockStartWithoutBackup(),
  unlockAccountKeys: () => ensure(),
}));
vi.mock("@/keys/application/load-group-keys", () => ({
  loadGroupKeys: () => mockSyncKeyrings(),
}));
const supports = vi.fn<() => boolean>();
const listBackups = vi.fn<() => Promise<{ id: string; createdAt: string }[]>>();
const restore = vi.fn<() => Promise<{ kind: "ok" | "no_prf" | "cancelled" | "not_found" }>>();
vi.mock("@/keys/infrastructure/passkey", () => ({ supportsPasskeyBackup: () => supports() }));
vi.mock("@/keys/application/back-up-account", () => ({
  listPasskeyBackups: () => listBackups(),
  restorePasskeyBackup: () => restore(),
}));
const BACKUP = { id: "backup", createdAt: "2026-11-26T12:00:00.000Z" };

vi.mock("@/shared/device/haptics", () => ({
  haptics: { tap: vi.fn(), impact: vi.fn(), success: vi.fn(), error: vi.fn(), selectionChanged: vi.fn() },
}));

import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { useKeyStore } from "@/keys/application/keys-store";
import { UnlockPageClient } from "./unlock-page-client";

describe("unlock page client", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    useKeyStore.getState().reset();
    ensure.mockImplementation(async () => {
      useKeyStore.getState().setUserId("me");
      useKeyStore.getState().setStatus("needs_unlock");
    });
    mockStartWithoutBackup.mockImplementation(async () => useKeyStore.getState().setStatus("ready"));
    mockSyncKeyrings.mockResolvedValue();
    supports.mockReturnValue(true);
    listBackups.mockResolvedValue([]);
    listDevices.mockResolvedValue([{ revokedAt: null, current: false }]);
  });

  it("starts without backup and continues once after the recovery action completes", async () => {
    render(<UnlockPageClient userId="me" next="/app/groups?view=info" />);
    fireEvent.click(await screen.findByRole("button", { name: "Continuar sem backup" }));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledExactlyOnceWith("/app/groups?view=info"));
    expect(mockStartWithoutBackup).toHaveBeenCalledOnce();
    expect(mockSyncKeyrings).not.toHaveBeenCalled();
  });

  it("checks a cold route and waits for keyrings before redirecting once to a safe path", async () => {
    ensure.mockImplementationOnce(async () => {
      useKeyStore.getState().setUserId("me");
      useKeyStore.getState().setStatus("ready");
    });
    const sync = Promise.withResolvers<void>();
    mockSyncKeyrings.mockReturnValueOnce(sync.promise);
    render(<UnlockPageClient userId="me" next="https://evil.example/app" />);
    await waitFor(() => expect(mockSyncKeyrings).toHaveBeenCalledOnce());
    expect(mockRouter.replace).not.toHaveBeenCalled();
    sync.resolve();
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledExactlyOnceWith("/app"));
    expect(mockStartWithoutBackup).not.toHaveBeenCalled();
  });

  it("does not publish a late code after cancellation", async () => {
    const result = Promise.withResolvers<unknown>();
    advance.mockReturnValueOnce(result.promise);
    render(<UnlockPageClient userId="me" next="/app" />);
    fireEvent.click(await screen.findByRole("button", { name: "Aprovar em outro aparelho" }));
    await waitFor(() => expect(advance).toHaveBeenCalledOnce());
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }));
    result.resolve({ kind: "waiting", code: "123 456" });
    await screen.findByRole("button", { name: "Aprovar em outro aparelho" });
    expect(screen.queryByText("123")).not.toBeInTheDocument();
    expect(cancel).toHaveBeenCalledExactlyOnceWith("request");
    expect(abandon).toHaveBeenCalledExactlyOnceWith("request", "me");
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it("maps a failed registration to the screen's error message", async () => {
    mockStartWithoutBackup.mockRejectedValueOnce(new Error("offline"));
    render(<UnlockPageClient userId="me" next="/app" />);
    fireEvent.click(await screen.findByRole("button", { name: "Continuar sem backup" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(requestErrorMessage(new Error("offline")));
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it("restores with the passkey and continues once to the safe destination", async () => {
    listBackups.mockResolvedValue([BACKUP]);
    restore.mockImplementation(async () => {
      useKeyStore.getState().setStatus("ready");
      return { kind: "ok" };
    });
    render(<UnlockPageClient userId="me" next="/app/groups/g1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Usar chave de acesso" }));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledExactlyOnceWith("/app/groups/g1"));
    expect(restore).toHaveBeenCalledOnce();
    expect(mockStartWithoutBackup).not.toHaveBeenCalled();
  });

  it("names a passkey failure and keeps the other ways in", async () => {
    listBackups.mockResolvedValue([BACKUP]);
    restore.mockResolvedValue({ kind: "not_found" });
    render(<UnlockPageClient userId="me" next="/app" />);
    fireEvent.click(await screen.findByRole("button", { name: "Usar chave de acesso" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Não achamos uma chave de acesso do Dividimos aqui.");
    expect(screen.getByRole("button", { name: "Aprovar em outro aparelho" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Continuar sem backup" })).toBeEnabled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it("never offers the passkey where it can't run and treats a failed inventory as an error, not as none", async () => {
    supports.mockReturnValue(false);
    const view = render(<UnlockPageClient userId="me" next="/app" />);
    await screen.findByRole("button", { name: "Continuar sem backup" });
    expect(screen.queryByRole("button", { name: "Usar chave de acesso" })).not.toBeInTheDocument();
    expect(listBackups).not.toHaveBeenCalled();
    view.unmount();

    supports.mockReturnValue(true);
    listBackups.mockRejectedValue(new RequestError("network"));
    render(<UnlockPageClient userId="me" next="/app" />);
    expect(await screen.findByRole("alert")).toHaveTextContent(requestErrorMessage(new RequestError("network")));
    expect(screen.queryByRole("button", { name: "Continuar sem backup" })).not.toBeInTheDocument();
    expect(mockStartWithoutBackup).not.toHaveBeenCalled();
  });

  it("offers approval from another device only while a device besides this one is connected", async () => {
    listDevices.mockResolvedValue([
      { revokedAt: null, current: true },
      { revokedAt: "2026-11-26T12:00:00.000Z", current: false },
    ]);
    render(<UnlockPageClient userId="me" next="/app" />);
    await screen.findByRole("button", { name: "Continuar sem backup" });
    expect(screen.queryByRole("button", { name: "Aprovar em outro aparelho" })).not.toBeInTheDocument();
  });
});
