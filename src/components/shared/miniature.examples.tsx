import type { ExampleSet } from "@/components/design/example";
import { Miniature } from "@/components/shared/miniature";

export const miniatureExamples: ExampleSet = {
  slug: "miniature",
  name: "Miniature",
  group: "shared",
  source: "src/components/shared/miniature.tsx",
  useWhen:
    "Use it as the art on a screen that has nothing to show yet, normally through the miniature prop of EmptyState, and not to mark a payment or a settled group, which gets Celebration.",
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
  ],
};
