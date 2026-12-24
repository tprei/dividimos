"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { AccountLocalWipeError, deleteAccount } from "@/account/application/delete-account";
import { currentSession } from "@/shared/backend/session";
import type { AccountSignIn } from "./use-account-session";

export function useAccountDeletion({ signIn }: { signIn: AccountSignIn | null }) {
  const router = useRouter();
  const [deletionBusy, setDeletionBusy] = useState(false);
  const [deletionError, setDeletionError] = useState<string | null>(null);

  const finishDeletion = useCallback(async () => {
    const userId = signIn !== null ? signIn.userId : null;
    if (userId === null) return;
    // The epoch this finish starts under; the deletion replaces it with the
    // one its own sign-out confirms, so an account that took over mid-flight
    // keeps its screen and its navigation.
    let settledAuth = currentSession();
    setDeletionBusy(true);
    setDeletionError(null);
    let finished = false;
    try {
      const result = await deleteAccount(userId, (session) => {
        settledAuth = session;
      });
      if (!settledAuth.isCurrent()) {
        if (!result.ok) {
          console.error("[app-shell] account deletion failed after the session changed:", result);
        }
        return;
      }
      if (result.ok) {
        finished = true;
        router.replace("/excluir-conta?excluida=1");
        return;
      }
      setDeletionError(
        result.code === "unauthenticated"
          ? "Sua sessão foi encerrada. Entre de novo para verificar se a exclusão foi concluída."
          : "Não deu para excluir sua conta do Dividimos. Tente novamente.",
      );
    } catch (err) {
      if (err instanceof AccountLocalWipeError) {
        if (settledAuth.isCurrent()) {
          finished = true;
          router.replace("/excluir-conta?excluida=1&limpeza=parcial");
        } else {
          console.error("[app-shell] account deletion left local data behind after the session changed:", err.causes);
        }
        return;
      }
      if (settledAuth.isCurrent()) {
        setDeletionError("Não deu para excluir sua conta do Dividimos. Tente novamente.");
      } else {
        console.error("[app-shell] account deletion failed after the session changed:", err);
      }
    } finally {
      if (!finished) setDeletionBusy(false);
    }
  }, [signIn, router]);

  return { deletionBusy, deletionError, finishDeletion };
}
