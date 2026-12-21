import { Receipt, Users } from "lucide-react";
import type { ExampleSet } from "@/components/design/example";
import { EmptyState } from "@/components/shared/empty-state";

export const emptyStateExamples: ExampleSet = {
  slug: "empty-state",
  name: "EmptyState",
  group: "shared",
  source: "src/components/shared/empty-state.tsx",
  useWhen:
    "Use for a loaded list or screen with nothing in it, or a record no longer visible, with at most one action; a failed read needs SyncErrorState.",
  examples: [
    {
      id: "with-action",
      title: "With action",
      render: () => (
        <EmptyState
          icon={Users}
          title="Nenhum grupo ainda"
          description="As contas compartilhadas ficam juntas por aqui."
          actionLabel="Criar grupo"
          onAction={() => undefined}
        />
      ),
    },
    {
      id: "without-action",
      title: "Without action",
      render: () => (
        <EmptyState
          icon={Receipt}
          title="Nenhuma conta ainda"
          description="Os gastos compartilhados ficam aqui."
        />
      ),
    },
    {
      id: "long-text",
      title: "Long text",
      render: () => (
        <EmptyState
          icon={Receipt}
          title="Essa conta não está mais disponível"
          description="Ela pode ter sido excluída ou você não tem mais acesso ao grupo."
          actionLabel="Voltar"
          onAction={() => undefined}
        />
      ),
    },
  ],
};
