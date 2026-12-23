import type { ExampleSet } from "@/components/design/example";
import { MyPart } from "@/components/shared/my-part";

export const myPartExamples: ExampleSet = {
  slug: "my-part",
  name: "MyPart",
  group: "shared",
  source: "src/components/shared/my-part.tsx",
  useWhen:
    "Use it under a bill total in a list to say what the bill did to the person looking, and use the bill page for the full split.",
  examples: [
    {
      id: "states",
      title: "Lent, owes, paid their own part, left out",
      render: () => (
        <div className="flex flex-col gap-2 text-xs text-muted-foreground">
          <p><MyPart shareCents={4200} paidCents={12600} /></p>
          <p><MyPart shareCents={4200} paidCents={0} /></p>
          <p><MyPart shareCents={4200} paidCents={4200} /></p>
          <p><MyPart shareCents={0} paidCents={0} /></p>
        </div>
      ),
    },
  ],
};
