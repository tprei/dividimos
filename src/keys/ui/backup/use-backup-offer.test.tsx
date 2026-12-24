import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useBackupOffer } from "./use-backup-offer";

const accountBackups = vi.hoisted(() => ({
  listPasskeyBackups: vi.fn<() => Promise<{ id: string; createdAt: string }[]>>(),
  createPasskeyBackup: vi.fn(),
}));
vi.mock("@/keys/application/back-up-account", () => accountBackups);
vi.mock("@/keys/infrastructure/passkey", () => ({ supportsPasskeyBackup: () => true }));

type User = { id: string; handle: string };
const ana: User = { id: "user-ana", handle: "ana" };
const bia: User = { id: "user-bia", handle: "bia" };

async function mountFor(user: User) {
  const hook = renderHook(() => useBackupOffer(user));
  await act(async () => hook.result.current?.showAfterOrphanWrite());
  return hook;
}

async function declineOffer(user: User) {
  const hook = await mountFor(user);
  render(<>{hook.result.current?.card}</>);
  fireEvent.click(screen.getByRole("button", { name: "Agora não" }));
  hook.unmount();
}

describe("useBackupOffer", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    accountBackups.listPasskeyBackups.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("offers a passkey backup to a user with none and no decline", async () => {
    const hook = await mountFor(ana);
    expect(hook.result.current?.card).toBeTruthy();
  });

  it("does not offer again on a fresh mount after the user said Agora não", async () => {
    await declineOffer(ana);
    accountBackups.listPasskeyBackups.mockClear();

    const hook = await mountFor(ana);
    expect(hook.result.current?.card).toBeNull();
    expect(accountBackups.listPasskeyBackups).not.toHaveBeenCalled();
  });

  it("holds the offer back for 30 days after a decline, then offers again", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-01T12:00:00.000Z"));
    await declineOffer(ana);

    vi.setSystemTime(new Date("2026-11-30T12:00:00.000Z"));
    const withinWindow = await mountFor(ana);
    expect(withinWindow.result.current?.card).toBeNull();
    withinWindow.unmount();

    vi.setSystemTime(new Date("2026-12-02T12:00:00.000Z"));
    const afterWindow = await mountFor(ana);
    expect(afterWindow.result.current?.card).toBeTruthy();
  });

  it("keeps a decline with the user who made it", async () => {
    await declineOffer(ana);

    const anaAgain = await mountFor(ana);
    expect(anaAgain.result.current?.card).toBeNull();
    anaAgain.unmount();

    const other = await mountFor(bia);
    expect(other.result.current?.card).toBeTruthy();
  });
});
