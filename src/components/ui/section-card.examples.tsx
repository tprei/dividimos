import type { ExampleSet } from "@/components/design/example";
import { Money } from "@/components/shared/money";
import { Button } from "@/components/ui/button";
import { SectionCard } from "@/components/ui/section-card";

export const sectionCardExamples: ExampleSet = {
  slug: "section-card",
  name: "Section card",
  group: "primitives",
  source: "src/components/ui/section-card.tsx",
  useWhen:
    "Use SectionCard to frame a bordered block of content such as a summary, an empty state, or a list of ListRow rows, not for page layout or overlays.",
  examples: [
    {
      id: "summary",
      title: "Summary value",
      render: () => (
        <div className="flex flex-col gap-3">
          <SectionCard className="p-4">
            <h2 className="text-sm font-semibold text-muted-foreground">Gastos juntos</h2>
            <Money cents={184500} size="lg" className="mt-2 block leading-8" />
          </SectionCard>
        </div>
      ),
    },
    {
      id: "empty",
      title: "Empty state",
      render: () => (
        <div className="flex flex-col gap-3">
          <SectionCard className="p-4">
            <h2 className="text-sm font-semibold text-muted-foreground">Gastos juntos</h2>
            <p className="mt-1 text-sm text-muted-foreground">Vocês ainda não dividiram nenhuma despesa.</p>
          </SectionCard>
        </div>
      ),
    },
    {
      id: "error",
      title: "Error with retry",
      render: () => (
        <div className="flex flex-col gap-3">
          <SectionCard className="p-4">
            <h2 className="text-sm font-semibold text-muted-foreground">Gastos juntos</h2>
            <div className="mt-2 flex items-center justify-between gap-3">
              <p role="alert" className="min-w-0 text-sm text-muted-foreground">
                Não conseguimos carregar os gastos juntos com a Marina agora. Verifique sua conexão e tente de novo em
                alguns instantes.
              </p>
              <Button type="button" variant="ghost" className="shrink-0">
                Tentar de novo
              </Button>
            </div>
          </SectionCard>
        </div>
      ),
    },
  ],
};
