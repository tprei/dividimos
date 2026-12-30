import { useState } from "react";
import { Bell, Plus, X } from "lucide-react";
import { InstallContext } from "@/shared/device/install";
import { ScreenHeaderActionsContext } from "@/shared/ui/screen-header-actions";
import { IconButton } from "@/shared/ui/icon-button";
import type { ExampleSet } from "@/shared/ui/example";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { Button } from "@/shared/ui/button";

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
  source: "src/shared/ui/screen-header.tsx",
  useWhen:
    "Use it as the top bar of a screen, with a back button, a title, an optional subtitle and one action on the right, while dialogs keep their own header and sections use SectionHeading.",
  examples: [
    {
      id: "mobile-tab",
      title: "Mobile browser tab",
      frame: "screen",
      render: () => (
        <InstallContext value={{ browser: "android", pending: false, start: async () => undefined }}>
          <ScreenHeaderActionsContext
            value={
              <IconButton aria-label="Notificações">
                <Bell />
              </IconButton>
            }
          >
            <ScreenHeader
              title="Grupos"
              action={
                <IconButton aria-label="Novo grupo">
                  <Plus />
                </IconButton>
              }
            />
          </ScreenHeaderActionsContext>
        </InstallContext>
      ),
    },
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
      id: "back-while-saving",
      title: "Back held while saving",
      render: () => (
        <div className="flex flex-col gap-3">
          <ScreenHeader back backDisabled title="Nova conta" />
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
            subtitle="6 pessoas"
          />
        </div>
      ),
    },
    {
      id: "wrapped-subtitle",
      title: "Subtitle that must be read whole",
      render: () => (
        <div className="flex flex-col gap-3">
          <ScreenHeader
            back
            title="Revisão"
            subtitle="Restaurante e Choperia Boteco da Esquina em Truco de quinta"
            wrapsSubtitle
          />
        </div>
      ),
    },
  ],
};
