import { Button } from "@/shared/ui/button";
import type { ExampleSet } from "@/shared/ui/example";
import { SyncErrorState } from "@/shared/ui/sync-error-state";

export const syncErrorStateExamples: ExampleSet = {
  slug: "sync-error-state",
  name: "SyncErrorState",
  group: "shared",
  source: "src/shared/ui/sync-error-state.tsx",
  useWhen:
    "Use it when a read fails and the person can retry, showing what failed, and use EmptyState when the list simply has nothing in it.",
  examples: [
    {
      id: "default",
      title: "Default copy",
      render: () => (
        <SyncErrorState
          message="Não foi possível carregar esta página. Tente novamente em instantes."
          onRetry={() => undefined}
        />
      ),
    },
    {
      id: "retrying",
      title: "Retry in flight",
      render: () => (
        <SyncErrorState
          message="Não foi possível carregar esta página. Tente novamente em instantes."
          onRetry={() => undefined}
          retrying
        />
      ),
    },
    {
      id: "offline",
      title: "No connection, with its miniature",
      render: () => (
        <SyncErrorState
          title="Não conseguimos carregar sua conta"
          message="Sem conexão. Você pode tentar de novo quando a internet voltar."
          miniature="orelhao"
          onRetry={() => undefined}
        />
      ),
    },
    {
      id: "custom-title",
      title: "Custom title",
      render: () => (
        <SyncErrorState
          title="Não conseguimos carregar o convite"
          message="Pode ser a conexão."
          onRetry={() => undefined}
        />
      ),
    },
    {
      id: "long-text",
      title: "Long PT-BR text",
      render: () => (
        <SyncErrorState
          title="Não conseguimos carregar sua conta"
          message="Não foi possível carregar esta página porque você parece estar sem conexão, então tente novamente em instantes."
          onRetry={() => undefined}
        />
      ),
    },
    {
      id: "with-exit",
      title: "Whole page, with a way out",
      render: () => (
        <SyncErrorState message="Tente de novo em instantes." onRetry={() => undefined}>
          <Button variant="ghost">Ir pro início</Button>
        </SyncErrorState>
      ),
    },
  ],
};
