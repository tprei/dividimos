import { useState } from "react";
import { copyText } from "@/shared/device/clipboard";
import { haptics } from "@/shared/device/haptics";
import { isShareSupported, shareLink } from "@/shared/device/share";
import { useClientOnly } from "@/shared/device/use-client-only";

/**
 * Copying and sharing one invite. The outcome is remembered against the link it
 * belongs to, so a new link or a reopened dialog starts without old messages.
 */
export function useInviteLink(url: string | null, open: boolean) {
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [copyFailedUrl, setCopyFailedUrl] = useState<string | null>(null);
  const [sharedUrl, setSharedUrl] = useState<string | null>(null);
  const [shareFailedUrl, setShareFailedUrl] = useState<string | null>(null);
  const canShare = useClientOnly(isShareSupported);
  const isCurrent = (outcomeUrl: string | null) => open && url !== null && outcomeUrl === url;

  async function copy() {
    if (!url) return;
    if (await copyText(url)) {
      haptics.success();
      setCopiedUrl(url);
      setCopyFailedUrl(null);
    } else {
      haptics.error();
      setCopiedUrl(null);
      setCopyFailedUrl(url);
    }
  }

  async function share() {
    if (!url || !canShare) return;
    const outcome = await shareLink({ title: "Dividimos", url });
    if (outcome === "shared") {
      haptics.success();
      setSharedUrl(url);
      setShareFailedUrl(null);
    } else if (outcome === "unsupported") {
      setSharedUrl(null);
      setShareFailedUrl(url);
    }
  }

  return {
    canShare,
    copied: isCurrent(copiedUrl),
    copyFailed: isCurrent(copyFailedUrl),
    shared: sharedUrl === url,
    shareFailed: isCurrent(shareFailedUrl),
    copy,
    share,
  };
}

export type InviteLink = ReturnType<typeof useInviteLink>;
