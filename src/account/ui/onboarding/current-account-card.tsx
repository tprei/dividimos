"use client";

import { LogOut } from "lucide-react";
import { useState } from "react";
import { deleteAccountOnScreen } from "@/account/application/delete-account-on-screen";
import type { Me } from "@/people/domain/person";
import { Button } from "@/shared/ui/button";

type CurrentAccountCardProps = { me: Me; busy: boolean; onLeft: () => void };

export function CurrentAccountCard({ me, busy, onLeft }: CurrentAccountCardProps) {
  const { email, id } = me;
  const [leaving, setLeaving] = useState(false);
  const [leaveFailed, setLeaveFailed] = useState(false);

  // An account that has not finished onboarding has no confirmed handle, Pix
  // key or groups, so leaving discards it instead of only signing out. Otherwise an
  // accidental second account (Apple with Hide My Email, say) would keep that
  // Apple or Google identity tied to an empty profile, and linking it to the
  // person's real account would fail with "identity already in use".
  async function leave() {
    if (leaving) return;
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
    <div className="mt-6 flex flex-col gap-3 rounded-2xl border bg-card p-4 text-center shadow-sm">
      {email && (
        <p className="text-sm text-muted-foreground">
          Entrou como
          <span className="block truncate font-medium text-foreground">{email}</span>
        </p>
      )}
      <Button
        variant="outline"
        size="lg"
        onClick={leave}
        disabled={busy}
        pending={leaving}
        pendingLabel="Saindo…"
        className="w-full gap-2"
      >
        <LogOut className="h-4 w-4" />
        Usar outra conta
      </Button>
      <p className="text-xs text-muted-foreground">
        Esta conta ainda não foi concluída. Se você sair agora, ela é descartada.
      </p>
      {leaveFailed && (
        <p role="alert" className="text-sm text-destructive-text">
          Não deu pra sair agora. Tenta de novo.
        </p>
      )}
    </div>
  );
}
