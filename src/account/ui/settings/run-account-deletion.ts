import {
  AccountDeletionOutcomeUnknownError,
  AccountLocalWipeError,
  deleteAccount,
} from "@/account/application/delete-account";
import type { DeleteAccountDialogState } from "@/account/ui/settings/delete-account-dialog";
import type { useRouter } from "next/navigation";
import { currentSession } from "@/shared/backend/session";

export type DeletionRouter = Pick<ReturnType<typeof useRouter>, "replace">;

export interface RunAccountDeletionOptions {
  router: DeletionRouter;
  setDeletionState: (state: DeleteAccountDialogState) => void;
}

export async function runAccountDeletion(ownerId: string, { router, setDeletionState }: RunAccountDeletionOptions): Promise<void> {
  // The epoch this flow starts under. Once its own sign-out runs, the
  // deletion confirms the epoch it left behind instead, so an account that
  // took over mid-flight keeps its screen and its navigation.
  let settledAuth = currentSession();
  setDeletionState({ status: "loading" });
  try {
    const result = await deleteAccount(ownerId, (session) => {
      settledAuth = session;
    });
    if (!settledAuth.isCurrent()) {
      // Another epoch owns the screen. The confirmed account's data is
      // already erased locally; a route, toast or dialog state here would
      // speak for the wrong owner, so a real failure is reported, not
      // dropped.
      if (!result.ok) {
        console.error("[settings] account deletion failed after the screen changed owner:", result);
      }
      return;
    }
    if (result.ok) {
      setDeletionState({ status: "success" });
      router.replace("/excluir-conta?excluida=1");
      return;
    }
    if (result.code === "auth_delete_failed") {
      setDeletionState({
        status: "error",
        committed: true,
        message: "Seus dados já foram apagados ou anonimizados. Falta encerrar o acesso. Tente novamente.",
      });
      return;
    }
    if (result.code === "apple_revoke_failed") {
      setDeletionState({
        status: "error",
        committed: true,
        message: "Seus dados já foram apagados ou anonimizados. Falta revogar o acesso na Apple. Tente novamente.",
      });
      return;
    }
    if (result.code === "apple_reauthorization_required") {
      setDeletionState({
        status: "error",
        committed: false,
        message: "Sua conta entra com a Apple. Pra excluir, confirme com a Apple no app do Dividimos no iPhone.",
      });
      return;
    }
    if (result.code === "unauthenticated") {
      setDeletionState({
        status: "error",
        committed: false,
        message: "Sua sessão foi encerrada. Entre de novo para verificar se a exclusão foi concluída.",
      });
      return;
    }
    setDeletionState({
      status: "error",
      committed: false,
      message: "Não deu para excluir sua conta do Dividimos. Tente novamente.",
    });
  } catch (error) {
    if (error instanceof AccountLocalWipeError) {
      if (settledAuth.isCurrent()) {
        router.replace("/excluir-conta?excluida=1&limpeza=parcial");
      } else {
        console.error("[settings] account deletion left local data behind after the screen changed owner:", error.causes);
      }
      return;
    }
    if (error instanceof AccountDeletionOutcomeUnknownError) {
      if (settledAuth.isCurrent()) {
        setDeletionState({ status: "unknown", message: "Não sabemos se sua conta foi excluída. Tente de novo." });
      } else {
        console.error("[settings] account deletion outcome unknown after the screen changed owner:", error);
      }
      return;
    }
    if (settledAuth.isCurrent()) {
      setDeletionState({
        status: "error",
        committed: false,
        message: "Não deu para excluir sua conta do Dividimos. Tente novamente.",
      });
    } else {
      console.error("[settings] account deletion failed after the screen changed owner:", error);
    }
  }
}
