import { Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { RotationBlocker } from "@/lib/sync/keys";

interface KeyringRotationNoticeProps {
  blocker: RotationBlocker;
  memberName: string | null;
  onRetry: () => void;
}

function blockerMessage(code: RotationBlocker["code"], memberName: string | null): string {
  switch (code) {
    case "identity_changed":
      return `${memberName ?? "Um membro"}: o código de segurança mudou. Não deu pra atualizar as chaves do grupo.`;
    case "recipient_has_no_keys":
      return `Não deu pra atualizar as chaves: ${memberName ?? "um membro"} ainda precisa abrir o Dividimos.`;
    case "rotate_rate_limited":
      return "O grupo atingiu o limite de atualização das chaves hoje. Tente mais tarde.";
  }
}

export function KeyringRotationNotice({ blocker, memberName, onRetry }: KeyringRotationNoticeProps): React.JSX.Element {
  return (
    <div className="my-3 grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center">
      <Info aria-hidden="true" className="mt-0.5 size-4 self-start text-warning-text sm:mt-0 sm:self-center" />
      <p role="status" className="min-w-0 text-sm wrap-anywhere text-foreground">
        {blockerMessage(blocker.code, memberName)}
      </p>
      <Button
        type="button"
        variant="link"
        className="col-start-2 -ml-2 min-h-11 justify-self-start px-2 underline sm:col-start-3 sm:row-start-1 sm:ml-0"
        onClick={onRetry}
      >
        Tentar de novo
      </Button>
    </div>
  );
}
