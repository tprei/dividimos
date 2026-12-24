import { Check, Copy, RefreshCw, Share2 } from "lucide-react";
import type { InviteLink } from "@/rooms/ui/share/use-invite-link";
import { Button } from "@/shared/ui/button";

type InviteActionsProps = {
  url: string | null;
  link: InviteLink;
  rotating: boolean;
  rotationDisabled: boolean;
  onRotate: () => void;
  onEnter: () => void;
};

export function InviteActions({ url, link, rotating, rotationDisabled, onRotate, onEnter }: InviteActionsProps) {
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        {link.canShare && (
          <Button
            type="button"
            variant="outline"
            className="min-h-12 min-w-0 flex-1 gap-2 motion-reduce:transform-none motion-reduce:transition-none"
            disabled={!url || rotating}
            onClick={link.share}
          >
            {link.shared ? <Check className="size-4" aria-hidden="true" /> : <Share2 className="size-4" aria-hidden="true" />}
            Compartilhar
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          className="min-h-12 min-w-0 flex-1 gap-2 motion-reduce:transform-none motion-reduce:transition-none"
          disabled={!url || rotating}
          onClick={link.copy}
        >
          {link.copied ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
          {link.copied ? "Link copiado" : "Copiar link"}
        </Button>
      </div>
      {url ? (
        <Button
          type="button"
          className="min-h-12 w-full font-semibold motion-reduce:transform-none motion-reduce:transition-none"
          onClick={onEnter}
        >
          Entrar na sala
        </Button>
      ) : (
        <Button
          type="button"
          className="min-h-12 w-full font-semibold motion-reduce:transform-none motion-reduce:transition-none"
          disabled={rotationDisabled}
          pending={rotating}
          pendingLabel="Gerando convite…"
          onClick={onRotate}
        >
          Gerar convite
        </Button>
      )}
      {url && (
        <Button
          type="button"
          variant="ghost"
          className="w-full text-xs text-muted-foreground motion-reduce:transform-none motion-reduce:transition-none"
          disabled={rotationDisabled}
          pending={rotating}
          pendingLabel="Gerando convite…"
          onClick={onRotate}
        >
          <RefreshCw className="size-3.5" aria-hidden="true" />
          Gerar novo link
        </Button>
      )}
    </div>
  );
}
