import { Capacitor } from "@capacitor/core";

/**
 * The one share boundary. Web and Capacitor call sites go through here so a
 * native share plugin, when one is installed, lands in this file alone.
 * "dismissed" is the user closing the share sheet, not a failure.
 */
export type ShareOutcome = "shared" | "dismissed" | "unsupported";

/** "dispatched" requests a launch; it doesn't confirm installation or delivery. */
export type KeyedWhatsAppOutcome =
  | "dispatched"
  | "shared"
  | "copied"
  | "dismissed"
  | "unsupported"
  | "clipboard_failed"
  | "popup_blocked";

export interface KeyedLinkShare {
  message: string;
  url: string;
  phone?: string;
}

export function isShareSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function"
  );
}

export async function shareLink(input: {
  title?: string;
  text?: string;
  url: string;
}): Promise<ShareOutcome> {
  if (!isShareSupported()) return "unsupported";
  try {
    await navigator.share(input);
    return "shared";
  } catch (error) {
    // InvalidStateError means a share sheet is already open from an earlier
    // tap; falling back to copy would consume the gesture a second time.
    if (
      error instanceof DOMException &&
      (error.name === "AbortError" || error.name === "InvalidStateError")
    ) {
      return "dismissed";
    }
    return "unsupported";
  }
}

function reportedMobile(): boolean | null {
  if (!("userAgentData" in navigator)) return null;
  const data = navigator.userAgentData;
  if (typeof data !== "object" || data === null || !("mobile" in data)) return null;
  return typeof data.mobile === "boolean" ? data.mobile : null;
}

function isMobileBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  return (
    reportedMobile() ??
    (/Android|iPhone|iPad|iPod|Mobi/i.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1))
  );
}

export function keyedWhatsAppUsesShareSheet(): boolean {
  return !Capacitor.isNativePlatform() && isMobileBrowser();
}
