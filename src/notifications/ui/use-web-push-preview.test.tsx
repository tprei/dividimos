import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWebPushPreview } from "@/notifications/ui/use-web-push-preview";
import {
  __resetWebPushPreviewConsentForTests,
  grantWebPushPreviewConsent,
  hasWebPushPreviewConsent,
  revokeWebPushPreviewConsent,
} from "@/keys/infrastructure/preview-consent";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const CONSENT_KEY = "dividimos.push.preview";

const env = vi.hoisted(() => ({
  accountId: "11111111-1111-4111-8111-111111111111" as string | null,
  native: false,
  supported: true,
}));

const keys = vi.hoisted(() => ({
  publish: vi.fn<() => Promise<void>>(),
  withdraw: vi.fn<(userId: string) => Promise<void>>(),
}));

vi.mock("@/store/app-store", () => ({
  useAppStore: (selector: (state: { me: { id: string } | null }) => unknown) =>
    selector({ me: env.accountId === null ? null : { id: env.accountId } }),
}));
vi.mock("@/notifications/ui/use-push-notifications", () => ({
  isPushSupported: () => env.supported,
}));
vi.mock("@/notifications/application/native-push", () => ({
  isNativePlatform: () => env.native,
}));
vi.mock("@/keys/application/push-preview-keys", () => ({
  publishWebPushPreviewKeys: () => keys.publish(),
  withdrawWebPushPreview: (userId: string) => keys.withdraw(userId),
}));

beforeEach(() => {
  env.accountId = ACCOUNT;
  env.native = false;
  env.supported = true;
  __resetWebPushPreviewConsentForTests();
  keys.publish.mockReset().mockResolvedValue();
  keys.withdraw.mockReset().mockImplementation(async (userId) => {
    // The real withdrawal revokes the choice first; the double does the same so the hook sees it.
    revokeWebPushPreviewConsent(userId);
  });
  vi.stubGlobal("Notification", { permission: "granted" });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useWebPushPreview", () => {
  it("is off until the account turns previews on, on a web browser", () => {
    const { result } = renderHook(() => useWebPushPreview());
    expect(result.current.enabled).toBe(false);
    expect(result.current.available).toBe(true);
  });

  it("shows a choice already made on this browser", () => {
    grantWebPushPreviewConsent(ACCOUNT);
    const { result } = renderHook(() => useWebPushPreview());
    expect(result.current.enabled).toBe(true);
  });

  it("turns previews on and publishes the keys once notifications are granted", async () => {
    const { result } = renderHook(() => useWebPushPreview());
    await act(async () => {
      await result.current.setEnabled(true);
    });
    expect(keys.publish).toHaveBeenCalledOnce();
    expect(hasWebPushPreviewConsent(ACCOUNT)).toBe(true);
    expect(result.current).toMatchObject({ enabled: true, error: null, isLoading: false });
  });

  it("refuses to turn previews on while notifications are denied", async () => {
    vi.stubGlobal("Notification", { permission: "denied" });
    const { result } = renderHook(() => useWebPushPreview());
    await act(async () => {
      await result.current.setEnabled(true);
    });
    expect(result.current.error?.code).toBe("denied");
    expect(result.current.enabled).toBe(false);
    expect(keys.publish).not.toHaveBeenCalled();
  });

  it("asks for notification setup first when the browser was never asked", async () => {
    vi.stubGlobal("Notification", { permission: "default" });
    const { result } = renderHook(() => useWebPushPreview());
    await act(async () => {
      await result.current.setEnabled(true);
    });
    expect(result.current.error?.code).toBe("config");
    expect(hasWebPushPreviewConsent(ACCOUNT)).toBe(false);
  });

  it("rolls the choice back when the keys cannot be published", async () => {
    keys.publish.mockRejectedValueOnce(new Error("indexeddb busy"));
    const { result } = renderHook(() => useWebPushPreview());
    await act(async () => {
      await result.current.setEnabled(true);
    });
    expect(result.current.error?.code).toBe("worker");
    expect(result.current.enabled).toBe(false);
    expect(hasWebPushPreviewConsent(ACCOUNT)).toBe(false);
  });

  it("withdraws the keys and the choice when turned off", async () => {
    grantWebPushPreviewConsent(ACCOUNT);
    const { result } = renderHook(() => useWebPushPreview());
    await act(async () => {
      await result.current.setEnabled(false);
    });
    expect(keys.withdraw).toHaveBeenCalledWith(ACCOUNT);
    expect(result.current.enabled).toBe(false);
  });

  it("follows a choice made in another tab", () => {
    const { result } = renderHook(() => useWebPushPreview());
    act(() => {
      localStorage.setItem(CONSENT_KEY, JSON.stringify({ [ACCOUNT]: true }));
      window.dispatchEvent(new StorageEvent("storage", { key: CONSENT_KEY }));
    });
    expect(result.current.enabled).toBe(true);
  });

  it("follows a choice withdrawn in this tab when a sync drops it", () => {
    grantWebPushPreviewConsent(ACCOUNT);
    const { result } = renderHook(() => useWebPushPreview());
    act(() => {
      revokeWebPushPreviewConsent(ACCOUNT);
    });
    expect(result.current.enabled).toBe(false);
  });

  it("is unavailable in native shells and where web push is unsupported", () => {
    env.native = true;
    const native = renderHook(() => useWebPushPreview());
    expect(native.result.current.available).toBe(false);
    native.unmount();

    env.native = false;
    env.supported = false;
    const unsupported = renderHook(() => useWebPushPreview());
    expect(unsupported.result.current.available).toBe(false);
  });

  it("records nothing without a signed-in account", async () => {
    env.accountId = null;
    const { result } = renderHook(() => useWebPushPreview());
    await act(async () => {
      await result.current.setEnabled(true);
    });
    expect(keys.publish).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ enabled: false, error: null });
  });
});
