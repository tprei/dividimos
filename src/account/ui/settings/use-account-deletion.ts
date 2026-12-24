"use client";

import { useCallback, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { previewAccountDeletion } from "@/account/application/delete-account";
import type { DeleteAccountDialogState } from "@/account/ui/settings/delete-account-dialog";
import type { Me } from "@/people/domain/person";
import { currentSession } from "@/shared/backend/session";
import { runAccountDeletion, type DeletionRouter } from "@/account/ui/settings/run-account-deletion";

export interface UseAccountDeletionOptions {
  me: Me | null;
  router: DeletionRouter;
  initialDeletionOpen: boolean;
}

export interface UseAccountDeletionResult {
  deletionOpen: boolean;
  setDeletionOpen: Dispatch<SetStateAction<boolean>>;
  deletionConfirmed: boolean;
  setDeletionConfirmed: Dispatch<SetStateAction<boolean>>;
  warningConfirmed: boolean;
  setWarningConfirmed: Dispatch<SetStateAction<boolean>>;
  deletionState: DeleteAccountDialogState;
  closeDeletionDialog: () => void;
  confirmAccountDeletion: () => Promise<void>;
}

export function useAccountDeletion({ me, router, initialDeletionOpen }: UseAccountDeletionOptions): UseAccountDeletionResult {
  const [deletionOpen, setDeletionOpen] = useState(initialDeletionOpen);
  const [deletionConfirmed, setDeletionConfirmed] = useState(false);
  const [warningConfirmed, setWarningConfirmed] = useState(false);
  const [deletionState, setDeletionState] = useState<DeleteAccountDialogState>({ status: "idle" });
  const [deletionOwnerId, setDeletionOwnerId] = useState(me?.id);

  const closeDeletionDialog = useCallback(() => {
    setDeletionOpen(false);
    setDeletionConfirmed(false);
    setWarningConfirmed(false);
    setDeletionState({ status: "idle" });
  }, []);

  // The typed confirmations were given for the account that was on screen. A
  // different owner must confirm from scratch instead of inheriting them.
  if (deletionOwnerId !== me?.id) {
    setDeletionOwnerId(me?.id);
    setDeletionConfirmed(false);
    setWarningConfirmed(false);
    setDeletionState({ status: "idle" });
  }

  const runDeletion = useCallback(async () => {
    if (me === null) return;
    await runAccountDeletion(me.id, { router, setDeletionState });
  }, [me, router]);

  const confirmAccountDeletion = useCallback(async () => {
    if (deletionState.status === "loading" || deletionState.status === "checking") return;
    // The confirmed deletion repeats as is: after an unknown outcome the account may already be gone, so no new preview.
    if (deletionState.status === "warning" || deletionState.status === "unknown" || (deletionState.status === "error" && deletionState.committed)) {
      await runDeletion();
      return;
    }
    if (me === null) return;
    setDeletionState({ status: "checking" });
    const session = currentSession();
    const preview = await previewAccountDeletion(me.id).catch(() => null);
    if (!session.isCurrent()) return;
    if (preview === null) {
      setDeletionState({
        status: "error",
        committed: false,
        message: "Não deu para conferir seus grupos agora. Tente novamente.",
      });
      return;
    }
    if (preview.affectedGroups.length > 0) {
      setWarningConfirmed(false);
      setDeletionState({ status: "warning", groups: preview.affectedGroups });
      return;
    }
    await runDeletion();
  }, [deletionState, me, runDeletion]);

  return {
    deletionOpen,
    setDeletionOpen,
    deletionConfirmed,
    setDeletionConfirmed,
    warningConfirmed,
    setWarningConfirmed,
    deletionState,
    closeDeletionDialog,
    confirmAccountDeletion,
  };
}
