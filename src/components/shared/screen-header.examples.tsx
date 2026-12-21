import { useState } from "react";
import { X } from "lucide-react";
import type { ExampleSet } from "@/components/design/example";
import { ScreenHeader } from "@/components/shared/screen-header";
import { Button } from "@/components/ui/button";

function TappableTitle() {
  const [opened, setOpened] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <ScreenHeader
        back
        title="Ana Souza"
        subtitle="@anasouza"
        onTitleClick={() => setOpened(true)}
        titleClickLabel="Ver perfil de Ana Souza"
      />
      <p className="text-sm text-muted-foreground">
        {opened ? "Perfil aberto." : "Toque no nome para abrir o perfil."}
      </p>
    </div>
  );
}

export const screenHeaderExamples: ExampleSet = {
  slug: "screen-header",
  name: "ScreenHeader",
  group: "shared",
  source: "src/components/shared/screen-header.tsx",
  useWhen:
    "Use it as the top bar of a screen, with a back button, a title, an optional subtitle and one action on the right, while dialogs keep their own header and sections use SectionHeading.",
  examples: [
    {
      id: "back-and-title",
      title: "Back and title",
      render: () => (
        <div className="flex flex-col gap-3">
          <ScreenHeader back title="Contas" />
        </div>
      ),
    },
    {
      id: "with-action",
      title: "With action",
      render: () => (
        <div className="flex flex-col gap-3">
          <ScreenHeader
            title="Nova conta"
            subtitle="Valor único"
            action={
              <Button variant="ghost" size="icon" aria-label="Fechar">
                <X className="size-5" />
              </Button>
            }
          />
        </div>
      ),
    },
    {
      id: "tappable-title",
      title: "Tappable title",
      render: () => <TappableTitle />,
    },
    {
      id: "long-title",
      title: "Long Portuguese title",
      render: () => (
        <div className="flex flex-col gap-3">
          <ScreenHeader
            back
            title="Churrasco de aniversário da família Oliveira na casa da praia em Ubatuba"
            subtitle="Grupo · 6 pessoas"
          />
        </div>
      ),
    },
  ],
};
