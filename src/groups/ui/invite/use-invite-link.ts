"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { createInviteLink, deactivateInviteLink } from "@/groups/application/share-invite-link";
import { inviteLinkPath } from "@/groups/domain/invite-link-key";
import { useKeyStore } from "@/keys/application/keys-store";
import { isCurrentSeal, type ClaimLinkSeal } from "@/keys/infrastructure/claim-link-storage";
import { haptics } from "@/shared/device/haptics";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

type LinkState = "idle" | "creating" | "ready" | "revoked";

export function useInviteLink({ open, groupId }: { open: boolean; groupId: string }) {
  const requestedRef = useRef(false);
  const [linkState, setLinkState] = useState<LinkState>("idle");
  const [link, setLink] = useState<{
    token: string;
    linkKey: string;
    sealedAt: ClaimLinkSeal;
    ownerId: string;
  } | null>(null);
  const ownerId = useAppStore((s) => s.me?.id ?? null);
  const groupEpoch = useKeyStore((s) => s.groupEpochs[groupId]);
  const [deactivating, setDeactivating] = useState(false);
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (!open) {
      setLink(null);
      setLinkState("idle");
      requestedRef.current = false;
    }
  }

  useEffect(() => {
    if (!open || linkState !== "idle" || requestedRef.current) return;
    requestedRef.current = true;
    let active = true;
    // A QR in a group photo or screenshot would otherwise be a permanent
    // backdoor; two hours covers everyone scanning in the moment.
    createInviteLink(groupId, new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(), null)
      .then((created) => {
        if (!active || ownerId === null || useAppStore.getState().me?.id !== ownerId) return;
        setLink({ token: created.token, linkKey: created.linkKey, sealedAt: created.sealedAt, ownerId });
        setLinkState("ready");
      })
      .catch((e: unknown) => {
        if (!active) return;
        toast.error(requestErrorMessage(e));
        setLinkState("revoked");
      })
      .finally(() => {
        active = false;
      });
    return () => {
      active = false;
    };
  }, [open, groupId, linkState, ownerId]);

  const usable = link !== null && link.ownerId === ownerId
    && isCurrentSeal(link.sealedAt, groupEpoch === undefined ? {} : { [groupId]: groupEpoch });
  const joinUrl =
    link !== null && usable && typeof window !== "undefined"
      ? `${window.location.origin}${inviteLinkPath(link.token, link.linkKey)}`
      : "";

  const handleDeactivate = useCallback(async () => {
    const owner = ownerId;
    setDeactivating(true);
    try {
      await deactivateInviteLink(groupId);
      if (owner === null || useAppStore.getState().me?.id !== owner) return;
      setLink(null);
      setLinkState("revoked");
      haptics.success();
      toast.success("Link desativado");
    } catch (e) {
      toast.error(requestErrorMessage(e));
    } finally {
      setDeactivating(false);
    }
  }, [groupId, ownerId]);

  const handleRegenerate = useCallback(() => {
    requestedRef.current = false;
    setLinkState("idle");
  }, []);

  return {
    linkState,
    link,
    usable,
    joinUrl,
    deactivating,
    handleDeactivate,
    handleRegenerate,
  };
}
