import type { ExampleSet } from "@/components/design/example";
import { Logo } from "@/components/shared/logo";

export const logoExamples: ExampleSet = {
  slug: "logo",
  name: "Logo",
  group: "shared",
  source: "src/components/shared/logo.tsx",
  useWhen: "Use it as the brand mark in the landing header, the maintenance page and the onboarding form, and reach for BrandMark when something is loading or has just finished.",
  examples: [
    {
      id: "sizes",
      title: "Three sizes",
      render: () => (
        <div className="flex flex-col gap-3">
          <Logo size="sm" />
          <Logo size="md" />
          <Logo size="lg" />
        </div>
      ),
    },
    {
      id: "icon-only",
      title: "Icon without wordmark",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <Logo size="sm" showText={false} />
          <Logo size="md" showText={false} />
          <Logo size="lg" showText={false} />
        </div>
      ),
    },
    {
      id: "animated",
      title: "Animated wordmark",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <Logo size="md" animated />
        </div>
      ),
    },
  ],
};
