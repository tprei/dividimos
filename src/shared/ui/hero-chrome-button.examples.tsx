import { ArrowLeft, Camera, Ellipsis, ImagePlus } from "lucide-react";
import type { ExampleSet } from "@/shared/ui/example";
import { HeroChromeButton } from "@/shared/ui/hero-chrome-button";
import { FaceScenery } from "@/shared/ui/scenery/face-scenery";

export const heroChromeButtonExamples: ExampleSet = {
  slug: "hero-chrome-button",
  name: "HeroChromeButton",
  group: "shared",
  source: "src/shared/ui/hero-chrome-button.tsx",
  useWhen:
    "Use it for the back, photo and menu buttons pinned to the corners of a group or person hero, and not in a plain screen header, which gets ScreenHeader.",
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
      id: "on-scene",
      title: "On a person's scene, with a menu",
      render: () => (
        <div className="relative h-64 overflow-hidden rounded-panel">
          <FaceScenery className="h-full">
            <span className="block size-22 rounded-full bg-muted ring-4 ring-card" />
          </FaceScenery>
          <HeroChromeButton label="Voltar" align="left">
            <ArrowLeft className="size-5" />
          </HeroChromeButton>
          <HeroChromeButton label="Mais opções" align="right" expanded={false}>
            <Ellipsis className="size-5" />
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
