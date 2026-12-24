"use client";

import { MessageCircleOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { EmptyState } from "@/shared/ui/empty-state";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { SyncErrorState } from "@/shared/ui/sync-error-state";

interface ConversationFailedProps {
  message: string;
  retrying: boolean;
  onRetry: () => void;
}

export function ConversationFailed({ message, retrying, onRetry }: ConversationFailedProps) {
  return (
    <div className="mx-auto w-full max-w-lg md:max-w-2xl">
      <ScreenHeader back title="Conversa" />
      <SyncErrorState title="Não deu pra abrir a conversa" message={message} retrying={retrying} onRetry={onRetry} />
    </div>
  );
}

/** Trying again would get the same answer, so the way out is the list. */
export function ConversationUnavailable({ name = "Conversa", reason }: { name?: string; reason?: string }) {
  const router = useRouter();
  return (
    <div className="mx-auto w-full max-w-lg md:max-w-2xl">
      <ScreenHeader back title={name} />
      <EmptyState
        icon={MessageCircleOff}
        title="Essa conversa não está disponível"
        description={reason}
        actionLabel="Ver suas conversas"
        onAction={() => router.replace("/app/conversations")}
      />
    </div>
  );
}
