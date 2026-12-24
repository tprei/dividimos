"use client";

import { UsersRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { EmptyState } from "@/shared/ui/empty-state";
import { ScreenHeader } from "@/shared/ui/screen-header";

export function GroupUnavailable() {
  const router = useRouter();
  return (
    <div className="mx-auto w-full max-w-lg md:max-w-2xl">
      <ScreenHeader back title="Grupo" />
      <EmptyState
        icon={UsersRound}
        title="Esse grupo não está mais disponível"
        description="Você não faz mais parte dele, ou ele foi excluído."
        actionLabel="Ver seus grupos"
        onAction={() => router.replace("/app/groups")}
      />
    </div>
  );
}
