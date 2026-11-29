import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockRouter = { replace: vi.fn(), refresh: vi.fn() };
const ensure = vi.fn<() => Promise<void>>();
const advance = vi.fn();
const cancel = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => mockRouter,
}));
vi.mock("@/lib/sync/auth", () => ({ attachAuthListener: () => () => {} }));
vi.mock("@/lib/sync/realtime", () => ({ subscribeDeviceApproval: () => () => {} }));
vi.mock("@/lib/sync/device-approval", () => ({
  listAccountDevices: async () => [{ revokedAt: null }],
  startDeviceApproval: async () => ({ requestId: "request", expiresAt: new Date(Date.now() + 600_000).toISOString() }),
  advanceDeviceApproval: () => advance(),
  cancelDeviceApproval: (id: string) => cancel(id),
}));

const mockStartWithoutBackup = vi.fn<() => Promise<void>>();
const mockSyncKeyrings = vi.fn<() => Promise<void>>();
vi.mock("@/lib/sync/keys", () => ({
  ensureAccountKeys: () => ensure(),
  recoveryAccountUserId: async () => "me",
  startWithoutBackup: () => mockStartWithoutBackup(),
  syncKeyrings: () => mockSyncKeyrings(),
}));

vi.mock("@/hooks/use-haptics", () => ({
  haptics: { tap: vi.fn(), impact: vi.fn(), success: vi.fn(), error: vi.fn(), selectionChanged: vi.fn() },
}));

import { ledgerErrorMessage } from "@/lib/sync/errors";
import { useKeyStore } from "@/stores/key-store";
import UnlockPageClient from "./unlock-page-client";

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
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it("maps a failed registration to the screen's error message", async () => {
    mockStartWithoutBackup.mockRejectedValueOnce(new Error("offline"));
    render(<UnlockPageClient userId="me" next="/app" />);
    fireEvent.click(await screen.findByRole("button", { name: "Continuar sem backup" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(ledgerErrorMessage(new Error("offline")));
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });
});
