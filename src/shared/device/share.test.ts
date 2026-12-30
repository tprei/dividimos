import { Capacitor } from "@capacitor/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Share } from "@capacitor/share";
import { isShareSupported, keyedWhatsAppUsesShareSheet, shareKeyedLinkToWhatsApp, shareLink } from "./share";

vi.mock("@capacitor/share", () => ({ Share: { share: vi.fn() } }));

function stubShare(share: unknown): void {
  vi.stubGlobal("navigator", { ...navigator, share });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("isShareSupported", () => {
  it("is true when the browser exposes navigator.share", () => {
    stubShare(async () => {});

    expect(isShareSupported()).toBe(true);
  });

  it("is false when navigator.share is missing", () => {
    stubShare(undefined);

    expect(isShareSupported()).toBe(false);
  });
});

describe("shareLink", () => {
  it("shares the payload and reports shared", async () => {
    const share = vi.fn(async () => {});
    stubShare(share);

    await expect(
      shareLink({ title: "Dividimos", text: "Venha dividir", url: "https://dividimos.test/g/1" }),
    ).resolves.toBe("shared");
    expect(share).toHaveBeenCalledWith({
      title: "Dividimos",
      text: "Venha dividir",
      url: "https://dividimos.test/g/1",
    });
  });

  it("reports dismissed when the user closes the share sheet", async () => {
    stubShare(
      vi.fn(async () => {
        throw new DOMException("cancel", "AbortError");
      }),
    );

    await expect(shareLink({ url: "https://dividimos.test/g/1" })).resolves.toBe("dismissed");
  });

  it("treats a second tap while the share sheet is open as dismissed", async () => {
    stubShare(
      vi.fn(async () => {
        throw new DOMException("already sharing", "InvalidStateError");
      }),
    );

    await expect(shareLink({ url: "https://dividimos.test/g/1" })).resolves.toBe("dismissed");
  });

  it("reports unsupported when there is no share API", async () => {
    stubShare(undefined);

    await expect(shareLink({ url: "https://dividimos.test/g/1" })).resolves.toBe("unsupported");
  });

  it("reports unsupported when sharing fails", async () => {
    stubShare(
      vi.fn(async () => {
        throw new Error("share failed");
      }),
    );

    await expect(shareLink({ url: "https://dividimos.test/g/1" })).resolves.toBe("unsupported");
  });
});

const KEY = "A".repeat(43);
const MESSAGE = 'Entre no grupo "Viagem" no Dividimos!';
const LINK = `https://www.dividimos.ai/join/tok123#${KEY}`;
const TEXT = `${MESSAGE}\n${LINK}`;
const PHONE = "+55 (11) 99999-8888";
const DESKTOP_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const MAC_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";

function stubPlatform(native: "ios" | "android" | null, browser: Record<string, unknown> = {}) {
  vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(native !== null);
  vi.spyOn(Capacitor, "getPlatform").mockReturnValue(native ?? "web");
  const navigate = vi.fn<(url: string, rel: string) => void>();
  function navigationDocument() {
    const link = {
      href: "",
      rel: "",
      click() {
        navigate(this.href, this.rel);
      },
    };
    return { createElement: vi.fn(() => link) };
  }
  const document = navigationDocument();
  const composer = { opener: {}, closed: false, close: vi.fn(), document: navigationDocument() };
  const open = vi.fn<(url: string, target: string) => typeof composer | null>(() => composer);
  const assign = vi.fn<(url: string) => void>();
  const writeText = vi.fn<(text: string) => Promise<void>>(async () => {});
  const share = vi.fn<(data: ShareData) => Promise<void>>(async () => {});
  vi.stubGlobal("window", { open, location: { assign } });
  vi.stubGlobal("document", document);
  vi.stubGlobal("navigator", {
    userAgent: DESKTOP_UA,
    platform: "Linux x86_64",
    maxTouchPoints: 0,
    clipboard: { writeText },
    share,
    ...browser,
  });
  const webRequests = () =>
    [...open.mock.calls, ...assign.mock.calls, ...navigate.mock.calls]
      .map(([url]) => url)
      .filter((url) => url.startsWith("http"));
  return { composer, document, navigate, open, assign, writeText, share, webRequests };
}

describe("shareKeyedLinkToWhatsApp", () => {
  it.each([
    [undefined, "whatsapp://send?text="],
    [PHONE, "whatsapp://send?phone=5511999998888&text="],
  ])("hands the iOS app's scheme the message encoded once (phone %s)", async (phone, prefix) => {
    const browser = stubPlatform("ios");

    await expect(shareKeyedLinkToWhatsApp({ message: MESSAGE, url: LINK, phone })).resolves.toBe("dispatched");

    expect(browser.assign).toHaveBeenCalledTimes(1);
    const [scheme] = browser.assign.mock.calls[0];
    expect(scheme.startsWith(prefix)).toBe(true);
    expect(new URL(scheme).searchParams.get("text")).toBe(TEXT);
    expect(browser.writeText).not.toHaveBeenCalled();
    expect(browser.webRequests()).toEqual([]);
  });

  it("does not try HTTP when iOS rejects the scheme launch", async () => {
    const browser = stubPlatform("ios");
    browser.assign.mockImplementation(() => {
      throw new Error("denied");
    });

    await expect(shareKeyedLinkToWhatsApp({ message: MESSAGE, url: LINK })).resolves.toBe("unsupported");

    expect(browser.webRequests()).toEqual([]);
    expect(browser.writeText).not.toHaveBeenCalled();
  });

  it("copies the message in the Android app, then opens WhatsApp at the contact with no message", async () => {
    const browser = stubPlatform("android", { userAgent: ANDROID_UA });

    await expect(shareKeyedLinkToWhatsApp({ message: MESSAGE, url: LINK, phone: PHONE })).resolves.toBe("copied");

    expect(browser.writeText).toHaveBeenCalledWith(TEXT);
    expect(browser.webRequests()).toEqual(["https://wa.me/5511999998888"]);
    expect(browser.navigate).toHaveBeenCalledWith("https://wa.me/5511999998888", "noreferrer");
    expect(browser.share).not.toHaveBeenCalled();
  });

  it("opens nothing in the Android app when the copy fails", async () => {
    const browser = stubPlatform("android");
    browser.writeText.mockRejectedValue(new Error("denied"));

    await expect(shareKeyedLinkToWhatsApp({ message: MESSAGE, url: LINK })).resolves.toBe("clipboard_failed");

    expect(browser.webRequests()).toEqual([]);
  });

  it.each([
    { userAgentData: { mobile: true } },
    { userAgent: ANDROID_UA },
    { userAgent: IPHONE_UA },
    { userAgent: MAC_UA, platform: "MacIntel", maxTouchPoints: 5 },
  ])("hands a phone browser's share sheet the message and link, never the phone (%o)", async (phoneBrowser) => {
    const browser = stubPlatform(null, phoneBrowser);

    expect(keyedWhatsAppUsesShareSheet()).toBe(true);
    await expect(shareKeyedLinkToWhatsApp({ message: MESSAGE, url: LINK, phone: PHONE })).resolves.toBe("shared");

    expect(browser.share).toHaveBeenCalledTimes(1);
    expect(browser.share).toHaveBeenCalledWith({ title: "Dividimos", text: MESSAGE, url: LINK });
    expect(browser.writeText).not.toHaveBeenCalled();
    expect(browser.open).not.toHaveBeenCalled();
    expect(browser.webRequests()).toEqual([]);
  });

  it.each([
    [
      "dismissed",
      {
        share: vi.fn(async () => {
          throw new DOMException("cancel", "AbortError");
        }),
      },
    ],
    [
      "unsupported",
      {
        share: vi.fn(async () => {
          throw new Error("share failed");
        }),
      },
    ],
    ["unsupported", { share: undefined }],
  ])("leaves a phone browser on the page when the share ends %s", async (outcome, shareSheet) => {
    const browser = stubPlatform(null, { userAgent: ANDROID_UA, ...shareSheet });

    await expect(shareKeyedLinkToWhatsApp({ message: MESSAGE, url: LINK })).resolves.toBe(outcome);

    expect(browser.writeText).not.toHaveBeenCalled();
    expect(browser.open).not.toHaveBeenCalled();
    expect(browser.webRequests()).toEqual([]);
  });

  it("trusts a browser that reports itself as not mobile over a phone user agent", () => {
    stubPlatform(null, { userAgent: ANDROID_UA, userAgentData: { mobile: false } });

    expect(keyedWhatsAppUsesShareSheet()).toBe(false);
  });

  it.each([
    [undefined, "https://wa.me/"],
    [PHONE, "https://wa.me/5511999998888"],
  ])(
    "starts the copy, then opens a desktop window inside the tap and sends it to WhatsApp alone (phone %s)",
    async (phone, target) => {
      const browser = stubPlatform(null);

      const outcome = shareKeyedLinkToWhatsApp({ message: MESSAGE, url: LINK, phone });

      expect(browser.writeText).toHaveBeenCalledWith(TEXT);
      expect(browser.open).toHaveBeenCalledWith("", "_blank");
      expect(browser.writeText.mock.invocationCallOrder[0]).toBeLessThan(browser.open.mock.invocationCallOrder[0]);
      expect(browser.composer.opener).toBeNull();
      expect(browser.navigate).not.toHaveBeenCalled();
      await expect(outcome).resolves.toBe("copied");
      expect(browser.composer.document.createElement).toHaveBeenCalledWith("a");
      expect(browser.document.createElement).not.toHaveBeenCalled();
      expect(browser.navigate).toHaveBeenCalledWith(target, "noreferrer");
      expect(browser.webRequests()).toEqual([target]);
      expect(browser.share).not.toHaveBeenCalled();
    },
  );

  it("closes the desktop window without reaching WhatsApp when the copy fails", async () => {
    const browser = stubPlatform(null);
    browser.writeText.mockRejectedValue(new Error("denied"));

    await expect(shareKeyedLinkToWhatsApp({ message: MESSAGE, url: LINK })).resolves.toBe("clipboard_failed");

    expect(browser.composer.close).toHaveBeenCalled();
    expect(browser.webRequests()).toEqual([]);
  });

  it("reports a blocked desktop window instead of a copy, and reaches no WhatsApp", async () => {
    const browser = stubPlatform(null);
    browser.open.mockReturnValue(null);

    await expect(shareKeyedLinkToWhatsApp({ message: MESSAGE, url: LINK })).resolves.toBe("popup_blocked");

    expect(browser.webRequests()).toEqual([]);
  });
});

describe("Android share menu", () => {
  function onAndroid(installed: boolean): void {
    stubShare(undefined);
    vi.spyOn(Capacitor, "getPlatform").mockReturnValue("android");
    vi.spyOn(Capacitor, "isPluginAvailable").mockReturnValue(installed);
  }

  it("opens the phone's share menu", async () => {
    onAndroid(true);
    const share = vi.mocked(Share.share).mockResolvedValue({});

    expect(isShareSupported()).toBe(true);
    await expect(shareLink({ text: "Bora", url: "https://dividimos.test/g/1" })).resolves.toBe("shared");
    expect(share).toHaveBeenCalledWith({ text: "Bora", url: "https://dividimos.test/g/1" });
  });

  it("treats a closed menu as dismissed", async () => {
    onAndroid(true);
    vi.mocked(Share.share).mockRejectedValue(new Error("Share canceled"));

    await expect(shareLink({ url: "https://dividimos.test/g/1" })).resolves.toBe("dismissed");
  });

  it("leaves an app version without the plugin copying the link", async () => {
    onAndroid(false);

    expect(isShareSupported()).toBe(false);
    await expect(shareLink({ url: "https://dividimos.test/g/1" })).resolves.toBe("unsupported");
  });
});
