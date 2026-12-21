import type { ExampleSet } from "@/components/design/example";
import { IdentityWatermark } from "@/components/shared/identity-watermark";

export const identityWatermarkExamples: ExampleSet = {
  slug: "identity-watermark",
  name: "IdentityWatermark",
  group: "shared",
  source: "src/components/shared/identity-watermark.tsx",
  useWhen:
    "Use it for the large faded initials or emoji behind a group or person hero, and not as an avatar, which gets GroupAvatar or UserAvatar.",
  examples: [
    {
      id: "initials",
      title: "Initials",
      render: () => (
        <div className="relative h-32 overflow-hidden rounded-panel bg-card pt-16 pl-4">
          <IdentityWatermark>VP</IdentityWatermark>
          <p className="text-lg font-semibold">Viagem para Paraty</p>
        </div>
      ),
    },
    {
      id: "emoji",
      title: "Emoji",
      render: () => (
        <div className="relative h-32 overflow-hidden rounded-panel bg-card pt-16 pl-4">
          <IdentityWatermark>🏖️</IdentityWatermark>
          <p className="text-lg font-semibold">Praia</p>
        </div>
      ),
    },
  ],
};
