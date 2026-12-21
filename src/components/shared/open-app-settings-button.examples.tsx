import type { ExampleSet } from "@/components/design/example";
import { OpenAppSettingsButton } from "@/components/shared/open-app-settings-button";

export const openAppSettingsButtonExamples: ExampleSet = {
  slug: "open-app-settings-button",
  name: "OpenAppSettingsButton",
  group: "shared",
  source: "src/components/shared/open-app-settings-button.tsx",
  useWhen:
    "Use it under a message about denied camera or microphone access on native builds, where it opens the iOS Settings app, and never as a general action.",
  examples: [
    {
      id: "plain-button",
      title: "Plain button",
      render: () => (
        <div className="flex flex-col gap-3">
          <OpenAppSettingsButton />
        </div>
      ),
    },
    {
      id: "after-camera-denied",
      title: "After camera denied",
      render: () => (
        <div className="flex flex-col gap-3">
          <p role="alert" className="text-sm text-destructive-text">
            Permita o acesso à câmera nos Ajustes.
          </p>
          <OpenAppSettingsButton />
        </div>
      ),
    },
  ],
};
