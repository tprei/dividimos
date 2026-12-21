import type { ExampleSet } from "@/components/design/example";
import { AnimatedCheckmark } from "@/components/shared/animated-checkmark";

export const animatedCheckmarkExamples: ExampleSet = {
  slug: "animated-checkmark",
  name: "AnimatedCheckmark",
  group: "shared",
  source: "src/components/shared/animated-checkmark.tsx",
  useWhen:
    "Use it in a success dialog to confirm that nothing is left to do, where it draws once as it appears, and not for a payment the person just recorded, which gets Celebration.",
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
