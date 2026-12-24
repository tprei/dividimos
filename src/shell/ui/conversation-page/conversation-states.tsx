import { Button } from "@/shared/ui/button";
import { ScreenHeader } from "@/shared/ui/screen-header";

interface ConversationRefusedProps {
  message: string;
  retrying: boolean;
  onRetry: () => void;
}

export function ConversationRefused({ message, retrying, onRetry }: ConversationRefusedProps) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center">
      <p className="text-sm text-destructive-text">{message}</p>
      <Button variant="link" pending={retrying} pendingLabel="Tentando…" onClick={onRetry}>
        Tentar novamente
      </Button>
    </div>
  );
}

export function ConversationUnavailable({ name }: { name: string }) {
  return (
    <div className="flex h-full flex-col">
      <ScreenHeader back title={name} />
      <div className="flex flex-1 items-center justify-center px-6 text-center">
        <p role="alert" className="text-sm text-muted-foreground">
          Essa conversa não está disponível para sua conta.
        </p>
      </div>
    </div>
  );
}
