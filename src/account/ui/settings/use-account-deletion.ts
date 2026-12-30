"use client";

import { useCallback, useState, type Dispatch, type SetStateAction } from "react";
import type { useRouter } from "next/navigation";
import { previewAccountDeletion } from "@/account/application/delete-account";
import {
  deleteAccountOnScreen,
  deletedAccountHref,
  type DeletionOutcome,
} from "@/account/application/delete-account-on-screen";
import type { DeleteAccountDialogState } from "@/account/ui/settings/delete-account-dialog";
import type { Me } from "@/people/domain/person";
import { currentSession } from "@/shared/backend/session";

type RefusalCode = Extract<DeletionOutcome, { kind: "refused" }>["code"];
type Refusal = { committed: boolean; message: string };

const FAILED: Refusal = {
  committed: false,
  message: "Não deu para excluir sua conta do Dividimos. Tente novamente.",
};

/** `committed` means the data is already gone and only the access is left to end. */
const REFUSALS: Partial<Record<RefusalCode, Refusal>> = {
  auth_delete_failed: {
    committed: true,
    message: "Seus dados já foram apagados ou anonimizados. Falta encerrar o acesso. Tente novamente.",
  },
  apple_revoke_failed: {
    committed: true,
    message: "Seus dados já foram apagados ou anonimizados. Falta revogar o acesso na Apple. Tente novamente.",
  },
  apple_reauthorization_required: {
    committed: false,
    message: "Sua conta entra com a Apple. Pra excluir, confirme com a Apple no app do Dividimos no iPhone.",
  },
  unauthenticated: {
    committed: false,
    message: "Sua sessão foi encerrada. Entre de novo para verificar se a exclusão foi concluída.",
  },
};

function failureState(
  outcome: Exclude<DeletionOutcome, { kind: "deleted" | "session_changed" }>,
): DeleteAccountDialogState {
  if (outcome.kind === "unknown") {
    return { status: "unknown", message: "Não sabemos se sua conta foi excluída. Tente de novo." };
  }
  return { status: "error", ...((outcome.kind === "refused" && REFUSALS[outcome.code]) || FAILED) };
}

export interface UseAccountDeletionOptions {
  me: Me | null;
  router: Pick<ReturnType<typeof useRouter>, "replace">;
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

export function useAccountDeletion({
  me,
  router,
  initialDeletionOpen,
}: UseAccountDeletionOptions): UseAccountDeletionResult {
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
    setDeletionState({ status: "loading" });
    const outcome = await deleteAccountOnScreen(me.id, "settings");
    if (outcome.kind === "session_changed") return;
    if (outcome.kind !== "deleted") {
      setDeletionState(failureState(outcome));
      return;
    }
    if (!outcome.leftLocalData) setDeletionState({ status: "success" });
    router.replace(deletedAccountHref(outcome));
  }, [me, router]);

  const confirmAccountDeletion = useCallback(async () => {
    if (deletionState.status === "loading" || deletionState.status === "checking") return;
    // The confirmed deletion repeats as is: after an unknown outcome the account may already be gone, so no new preview.
    if (
      deletionState.status === "warning" ||
      deletionState.status === "unknown" ||
      (deletionState.status === "error" && deletionState.committed)
    ) {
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
