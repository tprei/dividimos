"use client";

import { UsersRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { EmptyState } from "@/components/shared/empty-state";

export function GroupUnavailable() {
  const router = useRouter();
  return (
    <div className="mx-auto max-w-lg px-4 py-6">
      <EmptyState
        icon={UsersRound}
        title="Esse grupo não está mais disponível"
        description="Você não é mais membro deste grupo ou ele foi excluído."
        actionLabel="Voltar para grupos"
        onAction={() => router.replace("/app/groups")}
      />
    </div>
  );
}
