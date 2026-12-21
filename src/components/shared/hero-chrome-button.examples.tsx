import { ArrowLeft, Camera, ImagePlus } from "lucide-react";
import type { ExampleSet } from "@/components/design/example";
import { HeroChromeButton } from "@/components/shared/hero-chrome-button";

export const heroChromeButtonExamples: ExampleSet = {
  slug: "hero-chrome-button",
  name: "HeroChromeButton",
  group: "shared",
  source: "src/components/shared/hero-chrome-button.tsx",
  useWhen:
    "Use it for the back and photo buttons pinned to the corners of a group hero, and not in a plain screen header, which gets ScreenHeader.",
  examples: [
    {
      id: "plain",
      title: "On the plain hero",
      render: () => (
        <div className="relative h-32 rounded-panel bg-muted">
          <HeroChromeButton label="Voltar" align="left">
            <ArrowLeft className="size-5" />
          </HeroChromeButton>
          <HeroChromeButton label="Foto do grupo" align="right">
            <ImagePlus className="size-5" />
          </HeroChromeButton>
        </div>
      ),
    },
    {
      id: "on-photo",
      title: "On a photo",
      render: () => (
        <div className="relative h-32 rounded-panel bg-gradient-to-br from-photo-gradient-start to-photo-gradient-mid">
          <HeroChromeButton label="Voltar" align="left" onPhoto>
            <ArrowLeft className="size-5" />
          </HeroChromeButton>
          <HeroChromeButton label="Foto do grupo" align="right" onPhoto>
            <Camera className="size-5" />
          </HeroChromeButton>
        </div>
      ),
    },
  ],
};
