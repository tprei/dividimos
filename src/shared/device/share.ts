import { Capacitor } from "@capacitor/core";
import { Share } from "@capacitor/share";
import * as z from "zod/mini";
import { buildNativeWhatsAppLink, buildWhatsAppOpenUrl } from "@/shared/device/whatsapp-link";
import { copyText } from "@/shared/device/clipboard";
import { WireBool } from "@/shared/kernel/wire";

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

function hasAndroidShareSheet(): boolean {
  return Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("Share");
}

export function isShareSupported(): boolean {
  return hasAndroidShareSheet() || (
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function"
  );
}

interface SharedMessage {
  title?: string;
  text?: string;
  /** Android glues it to the end of the text, so a text that ends in a code to copy goes without one. */
  url?: string;
}

async function shareThroughAndroid(input: SharedMessage): Promise<ShareOutcome> {
  try {
    await Share.share(input);
    return "shared";
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    return /share canceled|while sharing is in progress/i.test(message) ? "dismissed" : "unsupported";
  }
}

export async function shareLink(input: SharedMessage): Promise<ShareOutcome> {
  if (hasAndroidShareSheet()) return shareThroughAndroid(input);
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

const UserAgentDataFields = z.object({ mobile: WireBool });

function reportedMobile(): boolean | null {
  if (!("userAgentData" in navigator)) return null;
  const parsed = UserAgentDataFields.safeParse(navigator.userAgentData);
  return parsed.success ? parsed.data.mobile : null;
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

function openWhatsAppWithoutText(target: Document, phone?: string): void {
  const link = target.createElement("a");
  link.href = buildWhatsAppOpenUrl(phone);
  link.rel = "noreferrer";
  link.click();
}

export async function shareKeyedLinkToWhatsApp(input: KeyedLinkShare): Promise<KeyedWhatsAppOutcome> {
  const native = Capacitor.isNativePlatform();
  if (!native && isMobileBrowser()) {
    return shareLink({ title: "Dividimos", text: input.message, url: input.url });
  }

  const text = `${input.message}\n${input.url}`;
  if (native) {
    const platform = Capacitor.getPlatform();
    if (platform === "ios") {
      try {
        window.location.assign(buildNativeWhatsAppLink(text, input.phone));
        return "dispatched";
      } catch {
        return "unsupported";
      }
    }
    if (platform !== "android") return "unsupported";
    if (!(await copyText(text))) return "clipboard_failed";
    openWhatsAppWithoutText(document, input.phone);
    return "copied";
  }

  // Opening a new tab spends the gesture that Chromium's clipboard write needs.
  const copying = copyText(text);
  const composer = window.open("", "_blank");
  if (!composer) {
    await copying;
    return "popup_blocked";
  }
  composer.opener = null;
  if (!(await copying)) {
    composer.close();
    return "clipboard_failed";
  }
  if (composer.closed) return "popup_blocked";
  openWhatsAppWithoutText(composer.document, input.phone);
  return "copied";
}
