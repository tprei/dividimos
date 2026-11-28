import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockReplace = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mockReplace }),
}));

const mockStartWithoutBackup = vi.fn<() => Promise<void>>();
const mockSyncKeyrings = vi.fn<() => Promise<void>>();
vi.mock("@/lib/sync/keys", () => ({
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
    vi.clearAllMocks();
    useKeyStore.getState().reset();
    mockStartWithoutBackup.mockResolvedValue();
    mockSyncKeyrings.mockResolvedValue();
  });

  it("starts without backup, syncs the keyrings, and continues to the validated destination", async () => {
    render(<UnlockPageClient next="/app/groups?view=info" />);

    fireEvent.click(screen.getByRole("button", { name: "Continuar sem backup" }));

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/app/groups?view=info");
    });
    expect(mockStartWithoutBackup).toHaveBeenCalledTimes(1);
    expect(mockSyncKeyrings).toHaveBeenCalledTimes(1);
    expect(mockStartWithoutBackup.mock.invocationCallOrder[0]).toBeLessThan(
      mockSyncKeyrings.mock.invocationCallOrder[0],
    );
    expect(mockSyncKeyrings.mock.invocationCallOrder[0]).toBeLessThan(
      mockReplace.mock.invocationCallOrder[0],
    );
  });

  it("falls back to the app when the destination is unsafe", async () => {
    render(<UnlockPageClient next="https://evil.example/app" />);

    fireEvent.click(screen.getByRole("button", { name: "Continuar sem backup" }));

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/app");
    });
  });

  it("redirects to the destination at once when the keys are already ready", async () => {
    useKeyStore.getState().setStatus("ready");

    render(<UnlockPageClient next="/app" />);

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/app");
    });
    expect(mockStartWithoutBackup).not.toHaveBeenCalled();
  });

  it("maps a failed registration to the screen's error message", async () => {
    mockStartWithoutBackup.mockRejectedValueOnce(new Error("offline"));
    render(<UnlockPageClient next="/app" />);

    fireEvent.click(screen.getByRole("button", { name: "Continuar sem backup" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(ledgerErrorMessage(new Error("offline")));
    });
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockSyncKeyrings).not.toHaveBeenCalled();
  });
});
