import type { ExampleSet } from "@/components/design/example";
import { NativeUpdateScreen } from "@/components/shared/native-update-screen";

export const nativeUpdateScreenExamples: ExampleSet = {
  slug: "native-update-screen",
  name: "NativeUpdateScreen",
  group: "shared",
  source: "src/components/shared/native-update-screen.tsx",
  useWhen:
    "The full-screen blocker a native app shows when its version is too old or its version check failed; not for an in-app notice or a dismissable prompt.",
  examples: [
    {
      id: "update-required",
      title: "Update required",
      frame: "screen",
      render: () => (
        <NativeUpdateScreen
          state="update-required"
          canOpenStore
          storeState="idle"
          onOpenStore={() => undefined}
        />
      ),
    },
    {
      id: "store-opening",
      title: "Store opening",
      frame: "screen",
      render: () => (
        <NativeUpdateScreen
          state="update-required"
          canOpenStore
          storeState="opening"
          onOpenStore={() => undefined}
        />
      ),
    },
    {
      id: "store-error",
      title: "Store error",
      frame: "screen",
      render: () => (
        <NativeUpdateScreen
          state="update-required"
          canOpenStore
          storeState="error"
          onOpenStore={() => undefined}
        />
      ),
    },
    {
      id: "check-error",
      title: "Version check failed",
      frame: "screen",
      render: () => <NativeUpdateScreen state="check-error" onReload={() => undefined} />,
    },
  ],
};
