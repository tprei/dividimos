"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { deleteAccountOnScreen, deletedAccountHref } from "@/account/application/delete-account-on-screen";
import type { AccountSignIn } from "./use-account-session";

export function useAccountDeletion({ signIn }: { signIn: AccountSignIn | null }) {
  const router = useRouter();
  const [deletionBusy, setDeletionBusy] = useState(false);
  const [deletionError, setDeletionError] = useState<string | null>(null);

  const finishDeletion = useCallback(async () => {
    const userId = signIn !== null ? signIn.userId : null;
    if (userId === null) return;
    setDeletionBusy(true);
    setDeletionError(null);
    const outcome = await deleteAccountOnScreen(userId, "app-shell");
    if (outcome.kind === "deleted") {
      router.replace(deletedAccountHref(outcome));
      return;
    }
    setDeletionBusy(false);
    if (outcome.kind === "session_changed") return;
    setDeletionError(
      outcome.kind === "refused" && outcome.code === "unauthenticated"
        ? "Sua sessão foi encerrada. Entre de novo para verificar se a exclusão foi concluída."
        : "Não deu para excluir sua conta do Dividimos. Tente novamente.",
    );
  }, [signIn, router]);

  return { deletionBusy, deletionError, finishDeletion };
}
