import type { ExampleSet } from "@/components/design/example";
import { AnimatedCheckmark } from "@/components/shared/animated-checkmark";

export const animatedCheckmarkExamples: ExampleSet = {
  slug: "animated-checkmark",
  name: "AnimatedCheckmark",
  group: "shared",
  source: "src/components/shared/animated-checkmark.tsx",
  useWhen:
    "Confirms a completed payment inside a success dialog, drawing once on mount; not for a loading state or a reusable status icon.",
  examples: [
    {
      id: "default-size",
      title: "Default size",
      render: () => <AnimatedCheckmark />,
    },
    {
      id: "large-size",
      title: "Large size",
      render: () => <AnimatedCheckmark size={96} />,
    },
  ],
};
