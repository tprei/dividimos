import { Info } from "lucide-react";
import { Button } from "@/shared/ui/button";
import type { RotationBlocker } from "@/keys/application/rotate-group-key";

interface KeyringRotationNoticeProps {
  blocker: RotationBlocker;
  memberName: string | null;
  retrying: boolean;
  onRetry: () => void;
}

function blockerMessage(code: RotationBlocker["code"], memberName: string | null): string {
  const member = memberName ?? "alguém do grupo";
  switch (code) {
    case "identity_changed":
      return `Não deu pra atualizar as chaves do grupo: ${member} está com chaves novas na conta.`;
    case "recipient_has_no_keys":
      return `Não deu pra atualizar as chaves do grupo: ${member} ainda precisa abrir o Dividimos.`;
  }
}

export function KeyringRotationNotice({
  blocker,
  memberName,
  retrying,
  onRetry,
}: KeyringRotationNoticeProps): React.JSX.Element {
  return (
    <div className="my-3 grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center">
      <Info aria-hidden="true" className="mt-0.5 size-4 self-start text-warning-text sm:mt-0 sm:self-center" />
      <p role="status" className="min-w-0 text-sm wrap-anywhere text-foreground">
        {blockerMessage(blocker.code, memberName)}
      </p>
      <Button
        type="button"
        variant="link"
        className="col-start-2 -ml-2 justify-self-start px-2 underline sm:col-start-3 sm:row-start-1 sm:ml-0"
        pending={retrying}
        pendingLabel="Tentando…"
        onClick={onRetry}
      >
        Tentar de novo
      </Button>
    </div>
  );
}
