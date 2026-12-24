"use client";

import { Receipt } from "lucide-react";
import { useRouter } from "next/navigation";
import { LockedGroupNotice } from "@/keys/ui/locked-group-notice";
import { useAskForAccess } from "@/keys/ui/use-ask-for-access";
import { EmptyState } from "@/shared/ui/empty-state";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { SyncErrorState } from "@/shared/ui/sync-error-state";

export function ExpenseUnavailableView() {
  const router = useRouter();
  return (
    <div className="mx-auto max-w-lg px-4 py-6">
      <ScreenHeader
        back
        title="Conta"
        onBack={() => router.push("/app")}
      />
      <EmptyState
        icon={Receipt}
        title="Essa conta não está mais disponível"
        description="Ela pode ter sido excluída ou você não tem mais acesso ao grupo."
        actionLabel="Voltar"
        onAction={() => router.push("/app")}
      />
    </div>
  );
}

export function ExpenseAccessPendingView() {
  const askForAccess = useAskForAccess();
  return (
    <div className="mx-auto max-w-lg px-4 py-6">
      <ScreenHeader back title="Conta" />
      <LockedGroupNotice onAsk={askForAccess} />
    </div>
  );
}

export function ExpenseLoadErrorView({
  message,
  retrying,
  onRetry,
}: {
  message: string;
  retrying: boolean;
  onRetry: () => void;
}) {
  return (
    <div className="mx-auto max-w-lg px-4 py-6">
      <ScreenHeader back title="Conta" />
      <SyncErrorState message={message} retrying={retrying} onRetry={onRetry} />
    </div>
  );
}
