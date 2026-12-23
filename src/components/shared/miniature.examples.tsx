import type { ExampleSet } from "@/components/design/example";
import { Miniature } from "@/components/shared/miniature";

export const miniatureExamples: ExampleSet = {
  slug: "miniature",
  name: "Miniature",
  group: "shared",
  source: "src/components/shared/miniature.tsx",
  useWhen:
    "Use it as the art on a screen that is empty, waiting or offline, through the miniature prop of EmptyState or SyncErrorState where one of them fits, and not to mark a payment or a settled group, which gets Celebration.",
  examples: [
    {
      id: "kombi",
      title: "Empty groups list",
      render: () => <Miniature kind="kombi" />,
    },
    {
      id: "pizza",
      title: "Group without bills",
      render: () => <Miniature kind="pizza" />,
    },
    {
      id: "tucano",
      title: "Empty activity",
      render: () => <Miniature kind="tucano" />,
    },
    {
      id: "papo",
      title: "Empty conversation",
      render: () => <Miniature kind="papo" />,
    },
    {
      id: "caramelo",
      title: "No charges yet",
      render: () => <Miniature kind="caramelo" />,
    },
    {
      id: "capivara",
      title: "Nobody owes anything",
      render: () => <Miniature kind="capivara" />,
    },
    {
      id: "maquininha",
      title: "Receipt being read",
      render: () => <Miniature kind="maquininha" />,
    },
    {
      id: "orelhao",
      title: "No connection",
      render: () => <Miniature kind="orelhao" />,
    },
    {
      id: "cadeado",
      title: "Accounts unlocking",
      render: () => <Miniature kind="cadeado" />,
    },
    {
      id: "notinha",
      title: "Room bill recorded",
      render: () => <Miniature kind="notinha" />,
    },
  ],
};
