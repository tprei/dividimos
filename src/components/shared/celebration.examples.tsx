import type { ExampleSet } from "@/components/design/example";
import { Celebration } from "@/components/shared/celebration";

export const celebrationExamples: ExampleSet = {
  slug: "celebration",
  name: "Celebration",
  group: "shared",
  source: "src/components/shared/celebration.tsx",
  useWhen:
    "Use it as the art above the confirmation when a payment is recorded or a group is fully settled, with still set once the person has already seen it play, and not for a success the person did not cause, which gets AnimatedCheckmark.",
  examples: [
    {
      id: "coin",
      title: "Recorded payment",
      render: () => <Celebration kind="moeda" className="[--size:8rem]" />,
    },
    {
      id: "toast",
      title: "Settled group",
      render: () => <Celebration kind="brinde" className="[--size:8rem]" />,
    },
    {
      id: "still",
      title: "Still, after it has played",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <Celebration kind="moeda" still className="[--size:8rem]" />
          <Celebration kind="brinde" still className="[--size:8rem]" />
        </div>
      ),
    },
  ],
};
