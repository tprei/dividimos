import { MessageSquarePlus } from "lucide-react";
import { Button } from "@/shared/ui/button";

interface NewConversationTriggerProps {
  inline: boolean;
  label?: string;
  onOpen: () => void;
}

export function NewConversationTrigger({ inline, label, onOpen }: NewConversationTriggerProps) {
  return (
    <>
      {inline ? (
        <Button
          type="button"
          variant={label ? "default" : "ghost"}
          size={label ? "default" : "icon"}
          className={label ? "gap-2" : undefined}
          onClick={onOpen}
          aria-label={label ?? "Nova conversa"}
        >
          <MessageSquarePlus className="h-5 w-5" />
          {label}
        </Button>
      ) : (
        <button
          type="button"
          onClick={onOpen}
          className="fixed bottom-24 right-4 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition-transform hover:scale-105 active:scale-95"
          aria-label="Nova conversa"
        >
          <MessageSquarePlus className="h-6 w-6" />
        </button>
      )}
    </>
  );
}
