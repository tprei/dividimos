import { AnimatePresence } from "framer-motion";
import { useState } from "react";
import type { ExampleSet } from "@/components/design/example";
import { ViewLayer, viewLayerVariants } from "@/components/shared/view-layer";
import { Button } from "@/components/ui/button";

function StackedViews() {
  const [view, setView] = useState<"main" | "profile">("main");
  return (
    <div className="flex flex-col gap-3">
      <Button variant="outline" onClick={() => setView(view === "main" ? "profile" : "main")}>
        {view === "main" ? "Ver perfil" : "Voltar ao grupo"}
      </Button>
      <div className="relative h-40 overflow-hidden rounded-lg border">
        <AnimatePresence mode="popLayout" initial={false}>
          {view === "main" ? (
            <ViewLayer
              key="main"
              className="px-4 py-3"
              variants={viewLayerVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
            >
              <p className="text-base font-bold">Grupo Praia 2026</p>
              <p className="text-sm text-muted-foreground">6 pessoas · 4 contas abertas</p>
            </ViewLayer>
          ) : (
            <ViewLayer
              key="profile"
              className="px-4 py-3"
              variants={viewLayerVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
            >
              <p className="text-base font-bold">Perfil do grupo</p>
              <p className="text-sm text-muted-foreground">Viagem para Ubatuba em janeiro</p>
            </ViewLayer>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

function OverlayView() {
  const [profileOpen, setProfileOpen] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <Button variant="outline" onClick={() => setProfileOpen((open) => !open)}>
        {profileOpen ? "Fechar perfil" : "Ver perfil"}
      </Button>
      <div className="relative h-40 overflow-hidden rounded-lg border">
        <div className="flex flex-col gap-2 px-4 py-3">
          <p className="text-base font-bold">Ana Souza</p>
          <p className="text-sm text-muted-foreground">Consegue pagar o mercado hoje à noite?</p>
        </div>
        <AnimatePresence initial={false}>
          {profileOpen && (
            <ViewLayer
              key="profile"
              className="absolute inset-x-0 top-0 z-10 min-h-full bg-background px-4 py-3"
              variants={viewLayerVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
            >
              <p className="text-base font-bold">Perfil de Ana Souza</p>
              <p className="text-sm text-muted-foreground">@anasouza</p>
            </ViewLayer>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

export const viewLayerExamples: ExampleSet = {
  slug: "view-layer",
  name: "ViewLayer",
  group: "shared",
  source: "src/components/shared/view-layer.tsx",
  useWhen:
    "Animated layer that swaps one view for another, wrapped in AnimatePresence; use it for in-place views like a group profile, not for dialogs, which need focus trapping.",
  examples: [
    {
      id: "stacked-views",
      title: "Stacked views",
      render: () => <StackedViews />,
    },
    {
      id: "overlay-layer",
      title: "Overlay layer",
      render: () => <OverlayView />,
    },
  ],
};
