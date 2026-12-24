"use client";

import { useState } from "react";
import { deleteAccountOnScreen } from "@/account/application/delete-account-on-screen";
import type { Me } from "@/people/domain/person";
import { Button } from "@/shared/ui/button";
import { useConfirmation } from "@/shared/ui/use-confirmation";

type CurrentAccountProps = { me: Me; onLeft: () => void };

export function CurrentAccount({ me, onLeft }: CurrentAccountProps) {
  const { email, id } = me;
  const [leaving, setLeaving] = useState(false);
  const [leaveFailed, setLeaveFailed] = useState(false);
  const { confirm, confirmation } = useConfirmation();

  // An account that has not finished onboarding has no confirmed handle, Pix
  // key or groups, so leaving discards it instead of only signing out. Otherwise an
  // accidental second account (Apple with Hide My Email, say) would keep that
  // Apple or Google identity tied to an empty profile, and linking it to the
  // person's real account would fail with "identity already in use".
  async function leave() {
    if (leaving) return;
    const confirmed = await confirm({
      title: "Usar outra conta?",
      description: email ? `O cadastro com ${email} é apagado.` : "Este cadastro é apagado.",
      confirmLabel: "Trocar de conta",
    });
    if (!confirmed) return;
    setLeaving(true);
    setLeaveFailed(false);
    const outcome = await deleteAccountOnScreen(id, "onboard");
    if (outcome.kind === "deleted") {
      onLeft();
      return;
    }
    setLeaving(false);
    if (outcome.kind !== "session_changed") setLeaveFailed(true);
  }

  return (
    <div className="mt-8 flex flex-col items-center text-center">
      {email && (
        <p className="max-w-full text-sm text-muted-foreground">
          Entrou com <span className="font-medium text-foreground wrap-anywhere">{email}</span>
        </p>
      )}
      <Button variant="link" onClick={leave} pending={leaving} pendingLabel="Saindo…">
        Usar outra conta
      </Button>
      {leaveFailed && (
        <p role="alert" className="mt-2 text-sm text-destructive-text">
          Não deu pra sair agora. Tente de novo.
        </p>
      )}
      {confirmation}
    </div>
  );
}
