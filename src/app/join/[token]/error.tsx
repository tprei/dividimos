"use client";

import { useEffect } from "react";
import { Button } from "@/shared/ui/button";
import { InvitePage } from "@/shared/ui/invite-page";
import { InviteScreen } from "@/shared/ui/invite-screen";
import { useLeaveScreen } from "@/shared/ui/screen-header-actions";

export default function JoinError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const leave = useLeaveScreen("/app");
  useEffect(() => {
    console.error("[JoinError]", error);
  }, [error]);

  return (
    <InvitePage>
      <InviteScreen
        title="Não deu pra abrir o convite"
        from="Pode ser a conexão."
        actions={
          <Button size="lg" onClick={reset}>
            Tentar de novo
          </Button>
        }
        about
        onBack={leave}
      />
    </InvitePage>
  );
}
