import { Receipt, Users } from "lucide-react";
import type { ExampleSet } from "@/components/design/example";
import { EmptyState } from "@/components/shared/empty-state";

export const emptyStateExamples: ExampleSet = {
  slug: "empty-state",
  name: "EmptyState",
  group: "shared",
  source: "src/components/shared/empty-state.tsx",
  useWhen:
    "Use it when a list or a screen has loaded with nothing to show, or a record is no longer visible, with at most one action, and use SyncErrorState when the read failed.",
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
