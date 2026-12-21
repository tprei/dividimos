import { Bell, RotateCw, Share2, Trash2, UserPlus, X } from "lucide-react";
import type { ExampleSet } from "@/components/design/example";
import { IconButton } from "@/components/ui/icon-button";

export const iconButtonExamples: ExampleSet = {
  slug: "icon-button",
  name: "Icon button",
  group: "primitives",
  source: "src/components/ui/icon-button.tsx",
  useWhen:
    "Use it for an action shown as a single icon in a header or a row, always with an aria-label, and use Button as soon as the action has visible text.",
  examples: [
    {
      id: "default",
      title: "Ghost icon buttons",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <IconButton aria-label="Atualizar">
            <RotateCw />
          </IconButton>
          <IconButton aria-label="Descartar" className="rounded-full text-muted-foreground">
            <X />
          </IconButton>
        </div>
      ),
    },
    {
      id: "variants",
      title: "Every variant",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <IconButton aria-label="Notificações" variant="default">
            <Bell />
          </IconButton>
          <IconButton aria-label="Compartilhar" variant="outline">
            <Share2 />
          </IconButton>
          <IconButton aria-label="Convidar" variant="secondary">
            <UserPlus />
          </IconButton>
          <IconButton aria-label="Atualizar" variant="ghost">
            <RotateCw />
          </IconButton>
          <IconButton aria-label="Excluir" variant="destructive">
            <Trash2 />
          </IconButton>
        </div>
      ),
    },
    {
      id: "busy",
      title: "Busy and disabled",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <IconButton aria-label="Atualizando" aria-busy="true" disabled>
            <RotateCw className="animate-spin" />
          </IconButton>
          <IconButton aria-label="Excluir" variant="outline" disabled>
            <Trash2 />
          </IconButton>
        </div>
      ),
    },
  ],
};
