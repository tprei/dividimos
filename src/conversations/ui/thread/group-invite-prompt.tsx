import { Button } from "@/shared/ui/button";
import { ScreenHeader } from "@/shared/ui/screen-header";

interface GroupInvitePromptProps {
  groupName: string;
  accepting: boolean;
  onAccept: () => void;
  onBack: () => void;
}

export function GroupInvitePrompt({
  groupName,
  accepting,
  onAccept,
  onBack,
}: GroupInvitePromptProps) {
  return (
    <div className="flex h-full flex-col">
      <ScreenHeader back title={groupName} />
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="text-sm text-muted-foreground">
          Aceite o convite do grupo para participar da conversa.
        </p>
        <div className="flex flex-col gap-2 w-full max-w-xs">
          <Button className="rounded-lg" pending={accepting} pendingLabel="Aceitando…" onClick={onAccept}>
            Aceitar convite
          </Button>
          <Button variant="ghost" className="rounded-lg" onClick={onBack}>
            Voltar ao grupo
          </Button>
        </div>
      </div>
    </div>
  );
}
