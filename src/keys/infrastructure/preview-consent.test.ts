import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetWebPushPreviewConsentForTests,
  grantWebPushPreviewConsent,
  hasWebPushPreviewConsent,
  revokeWebPushPreviewConsent,
  subscribeWebPushPreviewConsent,
  webPushPermissionGranted,
} from "@/keys/infrastructure/preview-consent";

const USER = "0d9c5a3f-2f6f-4d0e-8f7a-9b1c2d3e4f5a";
const OTHER_USER = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  __resetWebPushPreviewConsentForTests();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("web push preview consent", () => {
  it("is off until the account grants it, and revoking turns it off again", () => {
    expect(hasWebPushPreviewConsent(USER)).toBe(false);

    grantWebPushPreviewConsent(USER);
    expect(hasWebPushPreviewConsent(USER)).toBe(true);

    revokeWebPushPreviewConsent(USER);
    expect(hasWebPushPreviewConsent(USER)).toBe(false);
  });

  it("is per account", () => {
    grantWebPushPreviewConsent(USER);
    expect(hasWebPushPreviewConsent(OTHER_USER)).toBe(false);

    grantWebPushPreviewConsent(OTHER_USER);
    revokeWebPushPreviewConsent(USER);

    expect(hasWebPushPreviewConsent(USER)).toBe(false);
    expect(hasWebPushPreviewConsent(OTHER_USER)).toBe(true);
  });

  it("counts no account as no consent", () => {
    grantWebPushPreviewConsent(USER);
    expect(hasWebPushPreviewConsent(null)).toBe(false);
  });

  it("treats unreadable storage as no consent", () => {
    localStorage.setItem("dividimos.push.preview", "{not json");
    expect(hasWebPushPreviewConsent(USER)).toBe(false);
  });

  it("ignores stored entries that are not booleans", () => {
    localStorage.setItem("dividimos.push.preview", JSON.stringify({ [USER]: "yes" }));
    expect(hasWebPushPreviewConsent(USER)).toBe(false);
  });

  it("throws when the browser refuses the grant, so the choice never looks granted", () => {
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("quota exceeded", "QuotaExceededError");
    });

    expect(() => grantWebPushPreviewConsent(USER)).toThrow("quota exceeded");

    vi.restoreAllMocks();
    expect(hasWebPushPreviewConsent(USER)).toBe(false);
  });

  it("reports permission only when the browser grants notifications", () => {
    vi.stubGlobal("Notification", undefined);
    expect(webPushPermissionGranted()).toBe(false);

    vi.stubGlobal("Notification", { permission: "default" });
    expect(webPushPermissionGranted()).toBe(false);

    vi.stubGlobal("Notification", { permission: "denied" });
    expect(webPushPermissionGranted()).toBe(false);

    vi.stubGlobal("Notification", { permission: "granted" });
    expect(webPushPermissionGranted()).toBe(true);
  });

  it("notifies subscribers of each choice made in this tab until they unsubscribe", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeWebPushPreviewConsent(listener);

    grantWebPushPreviewConsent(USER);
    revokeWebPushPreviewConsent(USER);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    grantWebPushPreviewConsent(USER);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
