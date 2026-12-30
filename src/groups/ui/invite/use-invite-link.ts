"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { createInviteLink, deactivateInviteLink, savedInviteLink } from "@/groups/application/share-invite-link";
import { inviteLinkPath } from "@/groups/domain/invite-link-key";
import { useKeyStore } from "@/keys/application/keys-store";
import { isCurrentSeal, type ClaimLinkSeal } from "@/keys/infrastructure/claim-link-storage";
import { haptics } from "@/shared/device/haptics";
import { isUnknownOutcome, requestErrorMessage } from "@/shared/kernel/request-error";
import type { ShareLinkState } from "@/shared/ui/share-panel";
import { useAppStore } from "@/store/app-store";

/**
 * The same seven days as guest and room links, because people open a link from a chat days after it was
 * sent. A QR code caught in a photo works just as long, unless someone taps "Desativar link".
 */
const LINK_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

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
    expiresAt: string | null;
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
    const findOrCreate = async () => {
      const saved = linkState === "opening" ? await savedInviteLink(groupId) : null;
      if (saved || !active) return saved;
      return createInviteLink(groupId, new Date(Date.now() + LINK_LIFETIME_MS).toISOString(), null, () => {
        sent = true;
      });
    };
    findOrCreate()
      .then((found) => {
        if (!active || !found || ownerId === null || useAppStore.getState().me?.id !== ownerId) return;
        setLink({
          token: found.token,
          linkKey: found.linkKey,
          sealedAt: found.sealedAt,
          expiresAt: found.expiresAt,
          ownerId,
        });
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

  const usable =
    link !== null &&
    link.ownerId === ownerId &&
    isCurrentSeal(link.sealedAt, groupEpoch === undefined ? {} : { [groupId]: groupEpoch });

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

  const request = useCallback((next: "opening" | "requested") => {
    requestedRef.current = false;
    setLinkState(next);
  }, []);
  const regenerate = useCallback(() => request("requested"), [request]);
  // Nothing was made, so a saved link the server couldn't be asked about may still be good.
  const reopen = useCallback(() => request("opening"), [request]);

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
    share = {
      status: "missing",
      note: missingNote(linkState),
      creating,
      disabled: deactivating,
      onCreate: linkState === "failed" ? reopen : regenerate,
    };
  }

  const expiresAt = usable ? link.expiresAt : null;
  return {
    link: share,
    expiresAt,
    unconfirmed: linkState === "unconfirmed" || linkState === "unanswered",
    deactivating,
    deactivate,
    regenerate,
  };
}
