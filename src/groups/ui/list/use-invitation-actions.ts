"use client";

import { createElement, useCallback, useRef, useState } from "react";
import toast from "react-hot-toast";
import { DeclineInvitationDialog, type DeclineInvitationWarning } from "@/groups/ui/list/decline-invitation-dialog";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import {
  acceptInvitation,
  declineInvitation,
  readInvitationNetForConsent,
} from "@/groups/application/answer-invitation";
import { currentSession, type Session } from "@/shared/backend/session";

interface DeclineOptions {
  alwaysConfirm?: boolean;
  onDeclined?: () => void;
}

interface DeclineConsent {
  groupId: string;
  session: Session;
  warning: DeclineInvitationWarning;
  onDeclined?: () => void;
}

export interface InvitationActions {
  accept: (groupId: string) => Promise<boolean>;
  decline: (groupId: string, options?: DeclineOptions) => Promise<boolean>;
  pendingGroupId: string | null;
  declineDialog: React.ReactNode;
}

export function useInvitationActions(): InvitationActions {
  const [pendingGroupId, setPendingGroupId] = useState<string | null>(null);
  const [consent, setConsent] = useState<DeclineConsent | null>(null);
  const busy = useRef(false);

  const accept = useCallback(async (groupId: string) => {
    if (busy.current || consent !== null) return false;
    busy.current = true;
    setPendingGroupId(groupId);
    try {
      await acceptInvitation(groupId);
      toast.success("Convite aceito");
      return true;
    } catch (err) {
      toast.error(requestErrorMessage(err));
      return false;
    } finally {
      busy.current = false;
      setPendingGroupId(null);
    }
  }, [consent]);

  const commitDecline = useCallback(async (groupId: string, onDeclined?: () => void) => {
    const session = currentSession();
    try {
      await declineInvitation(groupId);
      if (!session.isCurrent()) return false;
      toast.success("Convite recusado");
      onDeclined?.();
      return true;
    } catch (err) {
      if (session.isCurrent()) toast.error(requestErrorMessage(err));
      return false;
    }
  }, []);

  const decline = useCallback(async (groupId: string, options?: DeclineOptions) => {
    if (busy.current || consent !== null) return false;
    busy.current = true;
    setPendingGroupId(groupId);
    const session = currentSession();
    try {
      const net = await readInvitationNetForConsent(groupId);
      if (!session.isCurrent()) return false;
      if (net !== 0 || options?.alwaysConfirm) {
        setConsent({
          groupId, session, onDeclined: options?.onDeclined,
          warning: net === null ? "unavailable" : net === 0 ? "settled" : "outstanding",
        });
        return false;
      }
      return await commitDecline(groupId, options?.onDeclined);
    } finally {
      busy.current = false;
      setPendingGroupId(null);
    }
  }, [commitDecline, consent]);

  const confirmDecline = async () => {
    if (busy.current || consent === null) return;
    if (!consent.session.isCurrent()) {
      setConsent(null);
      return;
    }
    busy.current = true;
    setPendingGroupId(consent.groupId);
    try {
      if (await commitDecline(consent.groupId, consent.onDeclined)) setConsent(null);
    } finally {
      busy.current = false;
      setPendingGroupId(null);
    }
  };

  const declineDialog = createElement(DeclineInvitationDialog, {
    warning: consent?.warning ?? null,
    busy: pendingGroupId !== null,
    onCancel: () => { if (!busy.current) setConsent(null); },
    onConfirm: () => void confirmDecline(),
  });
  return { accept, decline, pendingGroupId, declineDialog };
}
