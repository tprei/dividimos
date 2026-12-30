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
      id: "ios",
      title: "iPhone",
      frame: "screen",
      render: () => <InstallGuide browser="ios" open onOpenChange={noop} />,
    },
    {
      id: "android",
      title: "Android browser",
      frame: "screen",
      render: () => <InstallGuide browser="android" open onOpenChange={noop} />,
    },
    {
      id: "ios-in-app",
      title: "Inside another app on iPhone",
      frame: "screen",
      render: () => <InstallGuide browser="ios-in-app" open onOpenChange={noop} />,
    },
    {
      id: "android-in-app",
      title: "Inside another app on Android",
      frame: "screen",
      render: () => <InstallGuide browser="android-in-app" open onOpenChange={noop} />,
    },
  ],
};
