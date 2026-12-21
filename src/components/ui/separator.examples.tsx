import type { ExampleSet } from "@/components/design/example";
import { SectionCard } from "@/components/ui/section-card";
import { Separator } from "@/components/ui/separator";

export const separatorExamples: ExampleSet = {
  slug: "separator",
  name: "Separator",
  group: "primitives",
  source: "src/components/ui/separator.tsx",
  useWhen:
    "Use Separator to divide stacked rows or text blocks in a card or settings list, not to frame a whole section (SectionCard does that).",
  examples: [
    {
      id: "horizontal",
      title: "Horizontal stack",
      render: () => (
        <div className="flex flex-col gap-3">
          <p className="text-sm font-semibold">Marina Oliveira</p>
          <Separator />
          <p className="text-sm text-muted-foreground">Pix cadastrado</p>
          <Separator />
          <p className="text-sm text-muted-foreground">Entrou no grupo em março de 2024</p>
        </div>
      ),
    },
    {
      id: "vertical",
      title: "Vertical in a row",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm font-semibold">3 pendentes</span>
          <Separator orientation="vertical" />
          <span className="text-sm text-muted-foreground">2 pagas</span>
          <Separator orientation="vertical" />
          <span className="text-sm text-muted-foreground">1 arquivada</span>
        </div>
      ),
    },
    {
      id: "in-card",
      title: "Rows in a card",
      render: () => (
        <div className="flex flex-col gap-3">
          <SectionCard>
            <div className="flex min-h-11 items-center justify-between gap-3 px-3 text-sm">
              <span>Notificações por e-mail</span>
              <span className="text-muted-foreground">Ativadas</span>
            </div>
            <Separator />
            <div className="flex min-h-11 items-center justify-between gap-3 px-3 text-sm">
              <span>Idioma</span>
              <span className="text-muted-foreground">Português</span>
            </div>
          </SectionCard>
        </div>
      ),
    },
  ],
};
