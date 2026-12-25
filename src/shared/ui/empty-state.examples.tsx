import { Plus } from "lucide-react";
import type { ExampleSet } from "@/shared/ui/example";
import { EmptyState } from "@/shared/ui/empty-state";

export const emptyStateExamples: ExampleSet = {
  slug: "empty-state",
  name: "EmptyState",
  group: "shared",
  source: "src/shared/ui/empty-state.tsx",
  useWhen:
    "Use it when a list or a screen has loaded with nothing to show, or a record is no longer visible, with at most one action, the miniature that fits what is missing, and use SyncErrorState when the read failed.",
  examples: [
    {
      id: "with-action",
      title: "Miniature with action",
      render: () => (
        <EmptyState
          miniature="kombi"
          title="Nenhum grupo ainda"
          description="As contas compartilhadas ficam juntas por aqui."
          actionLabel="Criar grupo"
          actionIcon={Plus}
          onAction={() => undefined}
        />
      ),
    },
    {
      id: "without-action",
      title: "Miniature without action",
      render: () => (
        <EmptyState
          miniature="pizza"
          title="Nenhuma conta ainda"
          description="Os gastos compartilhados ficam aqui."
        />
      ),
    },
    {
      id: "archive",
      title: "Nothing archived",
      render: () => (
        <EmptyState
          miniature="bau"
          title="Nenhum grupo arquivado"
          actionLabel="Voltar aos grupos"
          onAction={() => undefined}
        />
      ),
    },
    {
      id: "no-match",
      title: "A search with no match",
      render: () => (
        <EmptyState
          miniature="lupa"
          title="Nenhum resultado"
          description="Nada com “aniversário da Júlia no restaurante Fogo de Chão”."
          actionLabel="Limpar busca"
          onAction={() => undefined}
        />
      ),
    },
    {
      id: "long-text",
      title: "Long text",
      render: () => (
        <EmptyState
          miniature="chinelo"
          title="Essa conta não está mais disponível"
          description="Ela pode ter sido excluída ou você não tem mais acesso ao grupo."
          actionLabel="Voltar"
          onAction={() => undefined}
        />
      ),
    },
  ],
};
