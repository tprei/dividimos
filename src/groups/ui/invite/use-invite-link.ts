"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { createInviteLink, deactivateInviteLink } from "@/groups/application/share-invite-link";
import { inviteLinkPath } from "@/groups/domain/invite-link-key";
import { useKeyStore } from "@/keys/application/keys-store";
import { isCurrentSeal, type ClaimLinkSeal } from "@/keys/infrastructure/claim-link-storage";
import { haptics } from "@/shared/device/haptics";
import { isUnknownOutcome, requestErrorMessage } from "@/shared/kernel/request-error";
import type { ShareLinkState } from "@/shared/ui/share-panel";
import { useAppStore } from "@/store/app-store";

/** "unanswered" is a first link the server may have made; "unconfirmed", one that may no longer work. */
type LinkState = "opening" | "requested" | "ready" | "revoked" | "failed" | "unanswered" | "unconfirmed";

function missingNote(linkState: LinkState): string {
  if (linkState === "failed") return "O link não foi gerado.";
  if (linkState === "unanswered") return "Não deu para confirmar se o link foi gerado.";
  if (linkState === "revoked") return "Este grupo não tem link ativo.";
  if (linkState === "unconfirmed") return "Não deu para confirmar se o link ainda vale.";
  return "Este link não vale mais.";
}

export function useInviteLink({ open, groupId }: { open: boolean; groupId: string }) {
  const requestedRef = useRef(false);
  const serverLinkRef = useRef<"none" | "live" | "unanswered" | "unconfirmed">("none");
  const [linkState, setLinkState] = useState<LinkState>("opening");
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
      setLinkState("opening");
      requestedRef.current = false;
    }
  }

  useEffect(() => {
    if (!open || (linkState !== "opening" && linkState !== "requested") || requestedRef.current) return;
    requestedRef.current = true;
    let active = true;
    let sent = false;
    // A QR in a group photo or screenshot would otherwise be a permanent
    // backdoor; two hours covers everyone scanning in the moment.
    createInviteLink(groupId, new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(), null, () => { sent = true; })
      .then((created) => {
        if (!active || ownerId === null || useAppStore.getState().me?.id !== ownerId) return;
        setLink({ token: created.token, linkKey: created.linkKey, sealedAt: created.sealedAt, ownerId });
        serverLinkRef.current = "live";
        setLinkState("ready");
      })
      .catch((e: unknown) => {
        if (!active) return;
        toast.error(requestErrorMessage(e));
        if (sent && isUnknownOutcome(e)) {
          setLink(null);
          const first = serverLinkRef.current === "none" || serverLinkRef.current === "unanswered";
          serverLinkRef.current = first ? "unanswered" : "unconfirmed";
        }
        const server = serverLinkRef.current;
        setLinkState(server === "unanswered" || server === "unconfirmed" ? server : "failed");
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

  const deactivate = useCallback(async () => {
    const owner = ownerId;
    setDeactivating(true);
    try {
      await deactivateInviteLink(groupId);
      if (owner === null || useAppStore.getState().me?.id !== owner) return;
      setLink(null);
      serverLinkRef.current = "none";
      setLinkState("revoked");
      haptics.success();
      toast.success("Link desativado");
    } catch (e) {
      toast.error(requestErrorMessage(e));
      if (isUnknownOutcome(e)) {
        setLink(null);
        serverLinkRef.current = "unconfirmed";
        setLinkState("unconfirmed");
      }
    } finally {
      setDeactivating(false);
    }
  }, [groupId, ownerId]);

  const regenerate = useCallback(() => {
    requestedRef.current = false;
    setLinkState("requested");
  }, []);

  const creating = linkState === "requested";
  let share: ShareLinkState;
  if (usable) {
    share = {
      status: "ready",
      url: `${window.location.origin}${inviteLinkPath(link.token, link.linkKey)}`,
      replacing: creating,
      disabling: deactivating,
    };
  } else if (linkState === "opening") {
    share = { status: "loading" };
  } else {
    share = { status: "missing", note: missingNote(linkState), creating, disabled: deactivating, onCreate: regenerate };
  }

  return { link: share, unconfirmed: linkState === "unconfirmed" || linkState === "unanswered", deactivating, deactivate, regenerate };
}
