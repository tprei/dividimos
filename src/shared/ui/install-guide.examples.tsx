import type { ExampleSet } from "@/shared/ui/example";
import { InstallGuide } from "@/shared/ui/install-guide";

const noop = () => undefined;

export const installGuideExamples: ExampleSet = {
  slug: "install-guide",
  name: "InstallGuide",
  group: "shared",
  source: "src/shared/ui/install-guide.tsx",
  useWhen: "Use it to show how to put the app on the phone's home screen when the browser cannot install it by itself.",
  examples: [
    {
      id: "safari-with-menu",
      title: "Safari from iOS 26 on",
      frame: "screen",
      render: () => <InstallGuide browser="safari-with-menu" open onOpenChange={noop} />,
    },
    {
      id: "safari",
      title: "Older Safari",
      frame: "screen",
      render: () => <InstallGuide browser="safari" open onOpenChange={noop} />,
    },
    {
      id: "android",
      title: "Android browser",
      frame: "screen",
      render: () => <InstallGuide browser="android" open onOpenChange={noop} />,
    },
  ],
};
