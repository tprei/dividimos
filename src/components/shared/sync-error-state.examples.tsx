import type { ExampleSet } from "@/components/design/example";
import { SyncErrorState } from "@/components/shared/sync-error-state";

export const syncErrorStateExamples: ExampleSet = {
  slug: "sync-error-state",
  name: "SyncErrorState",
  group: "shared",
  source: "src/components/shared/sync-error-state.tsx",
  useWhen:
    "Use when a read fails and the user can retry it, showing the failure message; not for an empty list, which is EmptyState.",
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
          message="Não foi possível carregar esta página. Parece que você está sem conexão. Tente novamente em instantes."
          onRetry={() => undefined}
        />
      ),
    },
  ],
};
